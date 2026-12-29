import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { ShrinkeeApiError, ShrinkeeClient } from "../src/index";

let server: Server | undefined;
let hits = 0;
let closedEarly = 0;

async function slowServer(delayMs: number): Promise<string> {
  hits = 0;
  closedEarly = 0;
  server = createServer((req, res) => {
    hits += 1;
    req.resume();
    const timer = setTimeout(() => {
      res.writeHead(200, { "content-type": "image/webp" });
      res.end("RIFF....WEBPslow");
    }, delayMs);
    res.on("close", () => {
      if (!res.writableEnded) closedEarly += 1;
      clearTimeout(timer);
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

afterEach(async () => {
  const open = server;
  server = undefined;
  if (!open) return;
  open.closeAllConnections();
  await new Promise((resolve) => open.close(resolve));
});

const bytes = new Uint8Array([1, 2, 3, 4]);

describe("timeout and cancellation", () => {
  it("an attempt longer than timeoutMs fails as TIMEOUT with status 0 and is retried like a network error", async () => {
    const baseUrl = await slowServer(3000);
    const client = new ShrinkeeClient({ apiKey: "test-key", baseUrl, timeoutMs: 150, maxRetries: 1 });
    const started = Date.now();
    const error = await client.process({ file: bytes }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ShrinkeeApiError);
    expect((error as ShrinkeeApiError).code).toBe("TIMEOUT");
    expect((error as ShrinkeeApiError).status).toBe(0);
    expect(Date.now() - started).toBeLessThan(2500);
    expect(hits).toBe(2);
  });

  it("the default time limit is 60 seconds and a bad value is refused", () => {
    expect(new ShrinkeeClient({ apiKey: "test-key" }).timeoutMs).toBe(60_000);
    expect(() => new ShrinkeeClient({ apiKey: "test-key", timeoutMs: 0 })).toThrow(/timeoutMs/);
  });

  it("a canceled call ends at once as ABORTED, closes the connection and is not tried again", async () => {
    const baseUrl = await slowServer(3000);
    const client = new ShrinkeeClient({ apiKey: "test-key", baseUrl, maxRetries: 3 });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 120);
    const started = Date.now();
    const error = await client.process({ file: bytes, signal: controller.signal }).catch((e: unknown) => e);
    expect((error as ShrinkeeApiError).code).toBe("ABORTED");
    expect((error as ShrinkeeApiError).status).toBe(0);
    expect(Date.now() - started).toBeLessThan(1500);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(hits).toBe(1);
    expect(closedEarly).toBeGreaterThanOrEqual(1);
  });

  it("a signal that is already canceled sends no request", async () => {
    const baseUrl = await slowServer(10);
    const client = new ShrinkeeClient({ apiKey: "test-key", baseUrl });
    const controller = new AbortController();
    controller.abort();
    const error = await client.resize({ file: bytes, width: 10, signal: controller.signal }).catch((e: unknown) => e);
    expect((error as ShrinkeeApiError).code).toBe("ABORTED");
    expect(hits).toBe(0);
  });

  it("the signal of processMany stops the requests that are in flight", async () => {
    const baseUrl = await slowServer(3000);
    const client = new ShrinkeeClient({ apiKey: "test-key", baseUrl });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 150);
    const started = Date.now();
    const seen: string[] = [];
    for await (const item of client.processMany(
      [bytes, bytes, bytes],
      { operation: "optimize", params: {} },
      { concurrency: 2, signal: controller.signal },
    )) {
      seen.push(item.ok ? "ok" : item.error.code);
    }
    expect(Date.now() - started).toBeLessThan(2500);
    expect(seen.every((code) => code !== "ok")).toBe(true);
    expect(hits).toBeLessThanOrEqual(2);
  });

  it("an answer with DAILY_CAP_REACHED is not retried, whatever Retry-After says", async () => {
    hits = 0;
    server = createServer((req, res) => {
      hits += 1;
      req.resume();
      res.writeHead(429, { "content-type": "application/json", "retry-after": "40000" });
      res.end(JSON.stringify({ error: { code: "DAILY_CAP_REACHED", message: "cap", details: {} } }));
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const client = new ShrinkeeClient({ apiKey: "test-key", baseUrl, maxRetries: 3 });
    const started = Date.now();
    const error = await client.process({ file: bytes }).catch((e: unknown) => e);
    expect((error as ShrinkeeApiError).code).toBe("DAILY_CAP_REACHED");
    expect(hits).toBe(1);
    expect(Date.now() - started).toBeLessThan(1500);
  });
});
