import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as browserSdk from "../src/browser";
import { ShrinkeeApiError, ShrinkeeClient } from "../src/index";
import { sleep } from "../src/timing";
import { stubFetch } from "./stub-fetch";

vi.mock("../src/timing", () => ({
  sleep: vi.fn(async () => undefined),
}));

type Captured = {
  method: string;
  path: string;
  headers: Record<string, string>;
  hasFile: boolean;
};

type StubResponse = {
  status: number;
  headers?: Record<string, string>;
  body?: Uint8Array | string;
};

function clientWith(responses: StubResponse[], seen: Captured[]) {
  let index = 0;
  return new ShrinkeeClient("test-key", {
    baseUrl: "https://api.shrinkee.test",
    maxRetries: 2,
    fetch: stubFetch(async (method, requestPath, headers, body) => {
      const hasFile =
        body != null &&
        typeof body === "object" &&
        "get" in body &&
        typeof body.get === "function" &&
        body.get("file") != null;
      seen.push({
        method,
        path: requestPath,
        headers: { ...headers },
        hasFile,
      });
      const next = responses[Math.min(index, responses.length - 1)];
      index += 1;
      if (!next) {
        throw new Error("stub transport has no response");
      }
      return {
        status: next.status,
        headers: next.headers ?? {},
        body: next.body,
      };
    }),
  });
}

import { temporaryFolder } from "./helpers";

describe("idempotency key", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends a generated Idempotency-Key of at least 8 characters", async () => {
    const seen: Captured[] = [];
    const client = clientWith(
      [{ status: 200, headers: { "content-type": "image/webp" }, body: new Uint8Array([1, 2, 3]) }],
      seen,
    );
    await client.process({ file: new Uint8Array([9, 9]), format: "webp", quality: 80 });
    const key = seen[0]?.headers["Idempotency-Key"] ?? "";
    expect(seen.length).toBeGreaterThan(0);
    expect(key).toMatch(/^.{8,128}$/);
  });

  it("reuses the same key when a call is retried", async () => {
    const seen: Captured[] = [];
    const client = clientWith(
      [
        { status: 503, headers: { "content-type": "application/json", "retry-after": "0" }, body: "{}" },
        { status: 200, headers: { "content-type": "image/webp" }, body: new Uint8Array([1]) },
      ],
      seen,
    );
    await client.optimize({ file: new Uint8Array([1]), format: "webp" });
    expect(seen).toHaveLength(2);
    expect(seen[0]?.headers["Idempotency-Key"]).toBe(seen[1]?.headers["Idempotency-Key"]);
    expect(seen[0]?.headers["Idempotency-Key"]).toMatch(/^.{8,128}$/);
  });

  it("uses a different key for a new call", async () => {
    const seen: Captured[] = [];
    const client = clientWith(
      [{ status: 200, headers: { "content-type": "image/webp" }, body: new Uint8Array([1]) }],
      seen,
    );
    const file = new Uint8Array([1]);
    await client.process({ file, format: "webp" });
    await client.process({ file, format: "webp" });
    expect(seen[0]?.headers["Idempotency-Key"]).not.toBe(seen[1]?.headers["Idempotency-Key"]);
  });

  it("sends the caller key when it is 8–128 characters", async () => {
    const seen: Captured[] = [];
    const client = clientWith(
      [{ status: 200, headers: { "content-type": "image/webp" }, body: new Uint8Array([1]) }],
      seen,
    );
    await client.resize({
      file: new Uint8Array([1]),
      width: 10,
      idempotencyKey: "caller-key-01",
    });
    expect(seen[0]?.headers["Idempotency-Key"]).toBe("caller-key-01");
    expect(seen[0]?.path).toBe("/v1/resize");
  });

  it("rejects a caller key shorter than 8 characters before sending", async () => {
    const seen: Captured[] = [];
    const client = clientWith([], seen);
    await expect(client.process({ file: new Uint8Array([1]), idempotencyKey: "short" })).rejects.toBeInstanceOf(
      ShrinkeeApiError,
    );
    expect(seen).toHaveLength(0);
  });
});

describe("error mapping", () => {
  it("maps status, code, message, details, docsUrl, requestId and retryAfter", async () => {
    const seen: Captured[] = [];
    const client = clientWith(
      [
        {
          status: 402,
          headers: {
            "content-type": "application/json",
            "x-request-id": "req_fixture_1",
            "retry-after": "12",
          },
          body: JSON.stringify({
            error: {
              code: "NO_ACTIVE_SUBSCRIPTION",
              message: "No active API subscription",
              details: { docs_url: "https://shrinkee.com/docs/errors/billing" },
            },
          }),
        },
      ],
      seen,
    );
    try {
      await client.process({ file: new Uint8Array([1]), format: "png" });
      expect.fail("expected ShrinkeeApiError");
    } catch (error) {
      expect(error).toBeInstanceOf(ShrinkeeApiError);
      const apiError = error as ShrinkeeApiError;
      expect(apiError.status).toBe(402);
      expect(apiError.code).toBe("NO_ACTIVE_SUBSCRIPTION");
      expect(apiError.message).toBe("No active API subscription");
      expect(apiError.details).toEqual({ docs_url: "https://shrinkee.com/docs/errors/billing" });
      expect(apiError.docsUrl).toBe("https://shrinkee.com/docs/errors/billing");
      expect(apiError.requestId).toBe("req_fixture_1");
      expect(apiError.retryAfter).toBe(12);
    }
  });
});

describe("published surface", () => {
  it("exports the client and its error from the browser entry", () => {
    const names = Object.keys(browserSdk);
    expect(names).toContain("ShrinkeeClient");
    expect(names).toContain("ShrinkeeApiError");
  });

  it("posts a single file field to /v1/process and /v1/optimize", async () => {
    const seen: Captured[] = [];
    const client = clientWith(
      [{ status: 200, headers: { "content-type": "image/avif" }, body: new Uint8Array([7]) }],
      seen,
    );
    const result = await client.process({
      file: new Uint8Array([4, 5]),
      format: "avif",
      quality: 60,
      maxWidth: 800,
      maxHeight: 600,
    });
    expect(seen[0]?.method).toBe("POST");
    expect(seen[0]?.path).toBe("/v1/process");
    expect(seen[0]?.headers.Authorization).toBe("Bearer test-key");
    expect(seen[0]?.hasFile).toBe(true);
    expect(result.bytes).toEqual(new Uint8Array([7]));
    expect(result.contentType).toBe("image/avif");
    expect(result.originalKept).toBe(false);

    const keptSeen: Captured[] = [];
    const keptClient = clientWith(
      [
        {
          status: 200,
          headers: { "content-type": "image/png", "x-shrinkee-result": "original-kept" },
          body: new Uint8Array([9, 9]),
        },
      ],
      keptSeen,
    );
    const kept = await keptClient.process({ file: new Uint8Array([9, 9]) });
    expect(kept.originalKept).toBe(true);
    expect(kept.contentType).toBe("image/png");
    expect(kept.bytes).toEqual(new Uint8Array([9, 9]));

    const optimizeSeen: Captured[] = [];
    const optimizeClient = clientWith(
      [{ status: 200, headers: { "content-type": "image/webp" }, body: new Uint8Array([8]) }],
      optimizeSeen,
    );
    await optimizeClient.optimize({ file: new Uint8Array([1]), format: "webp" });
    expect(optimizeSeen[0]?.path).toBe("/v1/optimize");
  });

  it("reads a file path from the Node entry", async () => {
    const dir = temporaryFolder("shrinkee-sdk-file-");
    const filePath = join(dir, "tiny.bin");
    writeFileSync(filePath, new Uint8Array([3, 1, 4]));
    const seen: Captured[] = [];
    const client = clientWith(
      [{ status: 200, headers: { "content-type": "image/png" }, body: new Uint8Array([9]) }],
      seen,
    );
    const result = await client.process({ file: filePath, format: "png" });
    expect(result.contentType).toBe("image/png");
    expect(seen).toHaveLength(1);
    expect(readFileSync(filePath)[0]).toBe(3);
  });

  it("rejects a file path on the browser entry", async () => {
    const client = new browserSdk.ShrinkeeClient({
      apiKey: "test-key",
      fetch: stubFetch(async () => {
        throw new Error("browser path must not send");
      }),
    });
    await expect(client.process({ file: "C:/not-used.png" })).rejects.toBeInstanceOf(ShrinkeeApiError);
  });

  it("calls whoami without an idempotency key", async () => {
    const seen: Captured[] = [];
    const client = clientWith(
      [
        {
          status: 200,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            userId: "user_1",
            apiKeyId: "key_1",
            accountId: "acct_1",
            organization: "Org",
            workspaceId: "ws_1",
            workspaceName: "Workspace",
          }),
        },
      ],
      seen,
    );
    const identity = await client.whoami();
    expect(seen[0]?.method).toBe("GET");
    expect(seen[0]?.path).toBe("/v1/whoami");
    expect(seen[0]?.headers["Idempotency-Key"]).toBeUndefined();
    expect(identity.workspaceName).toBe("Workspace");
  });

  it("retries 429 after Retry-After seconds and keeps the same key", async () => {
    const seen: Captured[] = [];
    const client = clientWith(
      [
        {
          status: 429,
          headers: {
            "content-type": "application/json",
            "retry-after": "12",
          },
          body: JSON.stringify({ error: { code: "RATE_LIMIT", message: "slow", details: {} } }),
        },
        { status: 200, headers: { "content-type": "image/webp" }, body: new Uint8Array([1]) },
      ],
      seen,
    );
    await client.process({ file: new Uint8Array([1]), format: "webp" });
    expect(sleep).toHaveBeenCalledWith(12_000, undefined);
    expect(seen[0]?.headers["Idempotency-Key"]).toBe(seen[1]?.headers["Idempotency-Key"]);
  });

  it("retries a network error with the same key", async () => {
    const seen: Captured[] = [];
    let calls = 0;
    const client = new ShrinkeeClient("test-key", {
      baseUrl: "https://api.shrinkee.test",
      maxRetries: 1,
      fetch: stubFetch(async (method, requestPath, headers) => {
        seen.push({
          method,
          path: requestPath,
          headers: { ...headers },
          hasFile: false,
        });
        calls += 1;
        if (calls === 1) throw new Error("socket hang up");
        return {
          status: 200,
          headers: { "content-type": "image/webp" },
          body: new Uint8Array([1]),
        };
      }),
    });
    await client.process({ file: new Uint8Array([1]), format: "webp" });
    expect(seen).toHaveLength(2);
    expect(seen[0]?.headers["Idempotency-Key"]).toBe(seen[1]?.headers["Idempotency-Key"]);
  });
});

describe("output format", () => {
  it("sends format=jxl and omits format when the caller does not set it", async () => {
    const bodies: FormData[] = [];
    const client = new ShrinkeeClient("test-key", {
      baseUrl: "https://api.shrinkee.test",
      maxRetries: 0,
      fetch: stubFetch(async (_method, _path, _headers, body) => {
        if (!(body instanceof FormData)) throw new Error("expected multipart body");
        bodies.push(body);
        return {
          status: 200,
          headers: { "content-type": "image/jxl" },
          body: new Uint8Array([1]),
        };
      }),
    });
    await client.process({
      file: new Uint8Array([1, 2]),
      format: "jxl",
      quality: 70,
      idempotencyKey: "idem-jxl-0001",
    });
    expect(bodies[0]?.get("format")).toBe("jxl");
    expect(bodies[0]?.get("quality")).toBe("70");
    await client.process({
      file: new Uint8Array([1, 2]),
      idempotencyKey: "idem-keep-001",
    });
    expect(bodies[1]?.get("format")).toBeNull();
    expect(bodies[1]?.has("format")).toBe(false);
  });
});

describe("options the SDK does not know", () => {
  const client = new ShrinkeeClient("test-key", { fetch: () => Promise.reject(new Error("no request may be sent")) });
  const file = new Uint8Array([1]);

  it("names the camelCase option for a snake_case one", async () => {
    await expect(client.optimize({ file, max_width: 800 } as never)).rejects.toThrow("Did you mean maxWidth?");
    await expect(client.resize({ file, width: 10, resize_mode: "cover" } as never)).rejects.toThrow(
      "Did you mean resizeMode?",
    );
  });

  it("refuses a whole run before any request", () => {
    expect(() => client.processMany([file], { operation: "optimize", params: { max_height: 5 } as never })).toThrow(
      "Did you mean maxHeight?",
    );
  });
});
