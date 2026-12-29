import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { ShrinkeeApiError, ShrinkeeClient, type ManyOptions } from "../src/index";
import { stubFetch } from "./stub-fetch";

const folder = mkdtempSync(join(tmpdir(), "shrinkee-behaviour-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const image = { status: 200, headers: { "content-type": "image/webp" }, body: new Uint8Array([1]) };
const busy = (retryAfter: string) => ({ status: 503, headers: { "retry-after": retryAfter }, body: "{}" });

function countingClient() {
  const sent = { requests: 0 };
  const fetch = stubFetch(async () => {
    sent.requests += 1;
    return image;
  });
  return { client: new ShrinkeeClient("test-key", { fetch }), sent };
}

async function failure(promise: Promise<unknown>): Promise<ShrinkeeApiError> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ShrinkeeApiError);
  return error as ShrinkeeApiError;
}

describe("the API key", () => {
  it("is not shown by console.log or JSON.stringify", () => {
    const client = new ShrinkeeClient("secret-key-value");
    expect(inspect(client, { depth: 5, showHidden: true })).not.toContain("secret-key-value");
    expect(JSON.stringify(client)).not.toContain("secret-key-value");
  });
});

describe("an input that cannot be sent", () => {
  const missing = join(folder, "missing.png");
  const empty = join(folder, "empty.png");
  writeFileSync(empty, "");

  it("names a missing file, without a request or a retry", async () => {
    const { client, sent } = countingClient();
    const error = await failure(client.process({ file: missing }));
    expect(error.code).toBe("INVALID_REQUEST");
    expect(error.message).toContain(missing);
    expect(sent.requests).toBe(0);
  });

  it("reports a missing file of a run the same way", async () => {
    const { client, sent } = countingClient();
    for await (const outcome of client.processMany([missing], { operation: "optimize", params: {} })) {
      expect(outcome.ok ? "ok" : outcome.error.code).toBe("INVALID_REQUEST");
    }
    expect(sent.requests).toBe(0);
  });

  it.each([new Uint8Array(), new Blob([]), empty])("refuses an empty input before any request (%#)", async (file) => {
    const { client, sent } = countingClient();
    expect((await failure(client.resize({ file, width: 10 }))).code).toBe("INVALID_REQUEST");
    expect(sent.requests).toBe(0);
  });
});

describe("a many-files run with a wrong option", () => {
  const { client } = countingClient();

  it.each([
    { operation: "resiz", params: { width: 10 } },
    { operation: "optimize", params: { idempotencyKey: "one-key-for-all" } },
  ])("is refused before any request: %o", (options) => {
    expect(() => client.processMany([new Uint8Array([1])], options as unknown as ManyOptions)).toThrow(
      ShrinkeeApiError,
    );
  });
});

describe("retries", () => {
  it("sends the bytes it read first, even if the file changes meanwhile", async () => {
    const path = join(folder, "changing.png");
    writeFileSync(path, "first");
    const bodies: string[] = [];
    const fetch = stubFetch(async (_method, _path, _headers, body) => {
      bodies.push(await (body?.get("file") as Blob).text());
      writeFileSync(path, "second");
      return bodies.length === 1 ? busy("0") : image;
    });
    await new ShrinkeeClient("test-key", { fetch }).optimize({ file: path });
    expect(bodies).toEqual(["first", "first"]);
  });

  it("stops waiting for Retry-After as soon as the call is canceled", async () => {
    const controller = new AbortController();
    const fetch = stubFetch(async () => {
      setTimeout(() => controller.abort(), 20);
      return busy("30");
    });
    const client = new ShrinkeeClient("test-key", { fetch });
    const started = Date.now();
    const error = await failure(client.optimize({ file: new Uint8Array([1]), signal: controller.signal }));
    expect(error.code).toBe("ABORTED");
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("whoami", () => {
  it("reports no network as NETWORK_ERROR", async () => {
    const client = new ShrinkeeClient("test-key", { fetch: () => Promise.reject(new TypeError("fetch failed")) });
    expect((await failure(client.whoami())).code).toBe("NETWORK_ERROR");
  });

  it("reports a silent server as TIMEOUT", async () => {
    const server = createServer(() => undefined);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const client = new ShrinkeeClient("test-key", { baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 50 });
    expect((await failure(client.whoami())).code).toBe("TIMEOUT");
    server.closeAllConnections();
    server.close();
  });
});

describe("leaving a run early", () => {
  it("cancels the requests that are still running", async () => {
    const canceled: boolean[] = [];
    let started = 0;
    const fetch: typeof globalThis.fetch = (_url, init) => {
      started += 1;
      if (started === 1) return Promise.resolve(new Response(new Uint8Array([1])));
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          canceled.push(true);
          reject(new Error("aborted"));
        });
      });
    };
    const client = new ShrinkeeClient("test-key", { fetch });
    const reported: string[] = [];
    const files = [1, 2, 3].map((byte) => new Uint8Array([byte]));
    const control = { concurrency: 3, onResult: (result: { id: string }) => void reported.push(result.id) };
    for await (const outcome of client.processMany(files, { operation: "optimize", params: {} }, control)) {
      expect(outcome.ok).toBe(true);
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(canceled).toHaveLength(2);
    expect(reported).toEqual(["0"]);
  });
});

describe("a value the API does not take", () => {
  it("fails the run once, before an input is read", () => {
    const { client, sent } = countingClient();
    let pulled = 0;
    function* files() {
      pulled += 1;
      yield new Uint8Array([1]);
    }
    const wrong: ManyOptions[] = [
      { operation: "optimize", params: { quality: 500 } },
      { operation: "resize", params: {} },
    ];
    for (const options of wrong) {
      expect(() => client.processMany(files(), options)).toThrow(ShrinkeeApiError);
    }
    expect(pulled).toBe(0);
    expect(sent.requests).toBe(0);
  });
});
