import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { run } from "../src/cli/run";

/** The key names the answer the test server gives. */
const ANSWERS: Record<string, [number, string]> = {
  "key-401": [401, "HTTP_INVALID_API_KEY"],
  "key-402": [402, "API_SUBSCRIPTION_REQUIRED"],
  "key-403": [403, "FORBIDDEN"],
  "key-cap": [429, "DAILY_CAP_REACHED"],
  "key-500": [500, "HTTP_INTERNAL"],
};

const folder = mkdtempSync(join(tmpdir(), "shrinkee-exit-"));
const file = join(folder, "photo.png");
let server: Server;
let base = "";

beforeAll(async () => {
  writeFileSync(file, "bytes");
  server = createServer((request, response) => {
    const key = request.headers.authorization?.replace("Bearer ", "") ?? "";
    const [status, code] = ANSWERS[key] ?? [500, "HTTP_INTERNAL"];
    request.resume();
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { code, message: code } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  vi.stubEnv("XDG_CONFIG_HOME", folder);
  vi.stubEnv("SHRINKEE_API_KEY", "");
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true, force: true });
});

const cli = (...args: string[]) => run([...args, "--base-url", base]);

describe("a command line that cannot be run", () => {
  it.each([
    [["optimize", "photo.png", "--colour"]],
    [["shrink", "photo.png"]],
    [["login"]],
    [[]],
    [["optimize"]],
    [["optimize", "photo.png", "--quality", "101"]],
    [["resize", "photo.png"]],
  ])("exits 2: %j", async (args) => {
    expect(await run(args)).toBe(2);
  });
});

describe("one file", () => {
  it.each(["key-401", "key-402", "key-403", "key-cap"])("exits 3 on a fatal answer (%s)", async (key) => {
    expect(await cli("optimize", file, "--token", key)).toBe(3);
    expect(await cli("resize", file, "--width", "10", "--token", key)).toBe(3);
  });

  it("exits 1 when only that file failed", async () => {
    expect(await cli("optimize", file, "--token", "key-500")).toBe(1);
    expect(await cli("optimize", join(folder, "missing.png"), "--token", "key-500")).toBe(1);
  });
});

describe("whoami", () => {
  it("exits 2 on a rejected key", async () => {
    expect(await cli("whoami", "--token", "key-401")).toBe(2);
  });

  it("exits 3 without a network", async () => {
    expect(await run(["whoami", "--token", "test-key", "--base-url", "http://127.0.0.1:1"])).toBe(3);
  });
});
