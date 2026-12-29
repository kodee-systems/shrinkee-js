import { open } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ShrinkeeApiError, ShrinkeeClient } from "../src/index";
import { MAX_FILE_BYTES } from "../src/process-many";
import { stubFetch } from "./stub-fetch";

const KEY = "test-key";

function jsonError(status: number, code: string, retryAfter?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (retryAfter !== undefined) headers["retry-after"] = retryAfter;
  return {
    status,
    headers,
    body: JSON.stringify({ error: { code, message: code, details: {} } }),
  };
}

function okImage() {
  return { status: 200, headers: { "content-type": "image/webp" }, body: new Uint8Array([7, 7]) };
}

import { temporaryFolder } from "./helpers";

describe("processMany", () => {
  it("starts no new file once onResult has thrown, also while the next input is still being read", async () => {
    let calls = 0;
    const client = new ShrinkeeClient(KEY, {
      fetch: stubFetch(async () => {
        calls += 1;
        return okImage();
      }),
    });
    async function* slowInput() {
      for (const id of ["a", "b", "c"]) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        yield { id, file: new Uint8Array([1]) };
      }
    }
    const run = async () => {
      for await (const result of client.processMany(
        slowInput(),
        { operation: "optimize", params: { format: "webp" } },
        {
          concurrency: 2,
          onResult: () => {
            throw new Error("callback broke");
          },
        },
      )) {
        void result; // the callback ends the run
      }
    };
    await expect(run()).rejects.toThrow("callback broke");
    expect(calls).toBe(1);
  });

  it("retries 429 after Retry-After of 1 second and then succeeds", async () => {
    const seen: number[] = [];
    const started = Date.now();
    let calls = 0;
    const clientDefault = new ShrinkeeClient(KEY, {
      fetch: stubFetch(async () => {
        calls += 1;
        seen.push(Date.now());
        if (calls === 1) return jsonError(429, "SERVER_BUSY", "1");
        return okImage();
      }),
    });
    const results = [];
    for await (const result of clientDefault.processMany([{ id: "a", file: new Uint8Array([1]) }], {
      operation: "optimize",
      params: { format: "webp" },
    })) {
      results.push(result);
    }
    expect(results[0]?.ok).toBe(true);
    expect(calls).toBe(2);
    expect(seen[1]! - seen[0]!).toBeGreaterThanOrEqual(1000);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000);
  });

  it("retries 503 TIME_LIMIT after Retry-After of 1 second", async () => {
    let calls = 0;
    const stamps: number[] = [];
    const client = new ShrinkeeClient(KEY, {
      fetch: stubFetch(async () => {
        calls += 1;
        stamps.push(Date.now());
        if (calls === 1) return jsonError(503, "TIME_LIMIT", "1");
        return okImage();
      }),
    });
    const results = [];
    for await (const result of client.processMany([new Uint8Array([1])], {
      operation: "optimize",
      params: {},
    })) {
      results.push(result);
    }
    expect(results[0]?.ok).toBe(true);
    expect(calls).toBe(2);
    expect(stamps[1]! - stamps[0]!).toBeGreaterThanOrEqual(1000);
  });

  it("uses five extra attempts when maxRetries is omitted", async () => {
    let calls = 0;
    const client = new ShrinkeeClient(KEY, {
      fetch: stubFetch(async () => {
        calls += 1;
        return jsonError(429, "SERVER_BUSY", "0");
      }),
    });
    const results = [];
    for await (const result of client.processMany([new Uint8Array([1])], {
      operation: "optimize",
      params: { format: "webp" },
    })) {
      results.push(result);
    }
    expect(calls).toBe(6);
    expect(results[0]?.ok).toBe(false);
    if (!results[0]?.ok) expect(results[0]?.error.code).toBe("SERVER_BUSY");
  });

  it("stops scheduling after 402 and marks the rest ABORTED_AFTER_FATAL", async () => {
    let calls = 0;
    const client = new ShrinkeeClient(KEY, {
      maxRetries: 0,
      fetch: stubFetch(async () => {
        calls += 1;
        if (calls === 3) return jsonError(402, "API_SUBSCRIPTION_REQUIRED");
        return okImage();
      }),
    });
    const inputs = Array.from({ length: 10 }, (_, index) => ({
      id: `f${index + 1}`,
      file: new Uint8Array([index]),
    }));
    const results = [];
    for await (const result of client.processMany(inputs, { operation: "optimize", params: {} }, { concurrency: 1 })) {
      results.push(result);
    }
    expect(calls).toBe(3);
    expect(results).toHaveLength(10);
    expect(results.filter((result) => result.ok)).toHaveLength(2);
    expect(results[2]?.ok).toBe(false);
    if (!results[2]?.ok) expect(results[2]?.error.status).toBe(402);
    const aborted = results.slice(3);
    expect(aborted.every((result) => !result.ok && result.error.code === "ABORTED_AFTER_FATAL")).toBe(true);
    const details = aborted[0] && !aborted[0].ok ? aborted[0].error.details : {};
    expect(details).toMatchObject({ code: "API_SUBSCRIPTION_REQUIRED", status: 402 });
  });

  it.each(["PAYMENT_METHOD_REQUIRED", "SOME_FUTURE_BILLING_CODE"])(
    "treats a 402 with the code %s as fatal and aborts the rest",
    async (code) => {
      let calls = 0;
      const client = new ShrinkeeClient(KEY, {
        maxRetries: 0,
        fetch: stubFetch(async () => {
          calls += 1;
          if (calls === 2) return jsonError(402, code);
          return okImage();
        }),
      });
      const inputs = Array.from({ length: 5 }, (_, index) => ({
        id: `f${index + 1}`,
        file: new Uint8Array([index]),
      }));
      const results = [];
      for await (const result of client.processMany(
        inputs,
        { operation: "optimize", params: {} },
        { concurrency: 1 },
      )) {
        results.push(result);
      }
      expect(calls).toBe(2);
      expect(results.slice(2).every((result) => !result.ok && result.error.code === "ABORTED_AFTER_FATAL")).toBe(true);
    },
  );

  it("keeps going after 413 and 422", async () => {
    let calls = 0;
    const client = new ShrinkeeClient(KEY, {
      maxRetries: 0,
      fetch: stubFetch(async () => {
        calls += 1;
        if (calls === 2) return jsonError(413, "HTTP_LIMIT_EXCEEDED");
        if (calls === 4) return jsonError(422, "UNPROCESSABLE");
        return okImage();
      }),
    });
    let ok = 0;
    const codes: string[] = [];
    for await (const result of client.processMany(
      [1, 2, 3, 4, 5].map((n) => new Uint8Array([n])),
      { operation: "resize", params: { width: 8 } },
      { concurrency: 1 },
    )) {
      if (result.ok) ok += 1;
      else codes.push(result.error.code);
    }
    expect(calls).toBe(5);
    expect(ok).toBe(3);
    expect(codes).toEqual(["HTTP_LIMIT_EXCEEDED", "UNPROCESSABLE"]);
  });

  it("rejects a file over 50 MiB before any request", async () => {
    let calls = 0;
    const dir = temporaryFolder("shrinkee-many-big-");
    const big = join(dir, "big.jpg");
    const handle = await open(big, "w");
    await handle.truncate(MAX_FILE_BYTES + 1);
    await handle.close();
    const client = new ShrinkeeClient(KEY, {
      maxRetries: 0,
      fetch: stubFetch(async () => {
        calls += 1;
        return okImage();
      }),
    });
    const results = [];
    for await (const result of client.processMany(
      [
        { id: "small", file: new Uint8Array([1, 2, 3]) },
        { id: "big", file: big },
      ],
      { operation: "optimize", params: {} },
      { concurrency: 1 },
    )) {
      results.push(result);
    }
    expect(calls).toBe(1);
    const failed = results.find((result) => !result.ok);
    expect(failed?.ok).toBe(false);
    if (failed && !failed.ok) {
      expect(failed.error).toBeInstanceOf(ShrinkeeApiError);
      expect(failed.error.code).toBe("HTTP_LIMIT_EXCEEDED");
      expect(failed.error.details.local).toBe(true);
    }
  });

  it("streams 5000 inputs with bounded memory and in-flight work", async () => {
    let calls = 0;
    let pulled = 0;
    let finished = 0;
    let maxGap = 0;
    const client = new ShrinkeeClient(KEY, {
      maxRetries: 0,
      fetch: stubFetch(async () => {
        calls += 1;
        return okImage();
      }),
    });
    async function* inputs() {
      for (let index = 0; index < 5000; index += 1) {
        pulled += 1;
        maxGap = Math.max(maxGap, pulled - finished);
        yield new Uint8Array([index & 255]);
      }
    }
    const before = process.memoryUsage().heapUsed;
    let ok = 0;
    for await (const result of client.processMany(
      inputs(),
      { operation: "optimize", params: { format: "webp" } },
      { concurrency: 4 },
    )) {
      finished += 1;
      maxGap = Math.max(maxGap, pulled - finished);
      if (result.ok) ok += 1;
    }
    const after = process.memoryUsage().heapUsed;
    expect(ok).toBe(5000);
    expect(calls).toBe(5000);
    expect(maxGap).toBeLessThanOrEqual(16);
    expect(after - before).toBeLessThan(32 * 1024 * 1024);
  });
});
