import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { getConfigPath, loadConfig, saveConfig } from "../src/cli/config";
import { plannedTarget, predictedContentType, writeOutput } from "../src/cli/output";
import { ShrinkeeApiError } from "../src/errors";
import { assertCall, resolveIdempotencyKey } from "../src/options";
import { toError, toIdentity } from "../src/response";
import { retryAfterSeconds, retryDelayMs } from "../src/retry";
import { sleep } from "../src/timing";
import { version } from "../src/version";

const folder = mkdtempSync(join(tmpdir(), "shrinkee-units-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

describe("Retry-After", () => {
  it.each([
    ["3", 3],
    [" 0 ", 0],
    ["Thu, 01 Jan 1970 00:00:00 GMT", 0],
  ])("reads %j", (raw, seconds) => {
    expect(retryAfterSeconds(raw)).toBe(seconds);
  });

  it("reads an HTTP date ahead of now", () => {
    const seconds = retryAfterSeconds(new Date(Date.now() + 90_000).toUTCString());
    expect(seconds).toBeGreaterThan(80);
    expect(seconds).toBeLessThanOrEqual(90);
  });

  it.each(["", "inf", "-1", "1.5", "1e3", "soon", "Someday, maybe", null])("ignores %j", (raw) => {
    expect(retryAfterSeconds(raw)).toBeUndefined();
  });

  it("backs off on its own without the header", () => {
    const error = new ShrinkeeApiError({ message: "busy", code: "SERVER_BUSY", status: 429 });
    expect([0, 1, 2].map((attempt) => retryDelayMs(error, attempt))).toEqual([200, 400, 800]);
  });
});

describe("sleep", () => {
  it("rejects at once when the signal has already fired", async () => {
    await expect(sleep(10_000, AbortSignal.abort())).rejects.toMatchObject({ code: "ABORTED" });
  });
});

describe("options", () => {
  const file = new Uint8Array([1]);

  it.each([
    { file, width: 0 },
    { file, width: 1.5 },
    { file, width: 10, format: "gif" },
    { file, width: 10, resizeMode: "stretch" },
    { file: undefined, width: 10 },
    { file, width: 10, shape: "round" },
  ])("refuses %o", (options) => {
    expect(() => assertCall("resize", options as never)).toThrow(ShrinkeeApiError);
  });

  it.each(["short", "x".repeat(129)])("refuses the idempotency key %j", (key) => {
    expect(() => resolveIdempotencyKey(key)).toThrow("8–128");
  });
});

describe("an answer that is not the API's own", () => {
  const headers = new Headers();
  const body = (text: string) => new TextEncoder().encode(text);

  it("quotes the first words of a proxy page", () => {
    const error = toError({ status: 502, headers, body: body("<h1>Bad   gateway</h1>") });
    expect(error.message).toBe("HTTP 502: Bad gateway");
    expect(error.code).toBe("HTTP_ERROR");
    expect(toError({ status: 502, headers, body: body("") }).message).toBe("HTTP 502");
  });

  it("is not an identity", () => {
    expect(() => toIdentity({ status: 200, headers, body: body("[]") })).toThrow("not JSON");
    expect(toIdentity({ status: 200, headers, body: body('{"workspaceId":"w"}') }).workspaceName).toBe("w");
  });
});

describe("output names", () => {
  it.each([
    ["a.HEIC", undefined, "image/jpeg"],
    ["a.png", undefined, "image/png"],
    ["a.bmp", undefined, "application/octet-stream"],
    ["a.png", "avif", "image/avif"],
  ])("expects %s with format %s to come back as %s", (path, format, type) => {
    expect(predictedContentType(path, format)).toBe(type);
  });

  it.each([
    ["image/jpeg", "a.jpg"],
    ["image/webp", "a.webp"],
    ["text/plain", "a.bin"],
  ])("names an answer of %s %s", (contentType, name) => {
    const planned = { inputPath: join(folder, "a.png"), relativePath: "a.png" };
    const run = { tree: false, options: { params: {} } };
    expect(plannedTarget(planned, run, contentType)).toBe(join(folder, name));
  });

  it("writes into a folder that exists, or under the given name", async () => {
    const input = join(folder, "photo.png");
    mkdirSync(join(folder, "out"));
    const bytes = new Uint8Array([1]);
    expect(await writeOutput(input, join(folder, "out"), bytes, "image/webp")).toBe(join(folder, "out", "photo.webp"));
    expect(await writeOutput(input, join(folder, "named.img"), bytes, "image/webp")).toBe(join(folder, "named.img"));
  });
});

describe("the stored configuration", () => {
  it("round-trips the key and ignores a file that is not JSON", async () => {
    vi.stubEnv("XDG_CONFIG_HOME", folder);
    expect(await loadConfig()).toEqual({});
    await saveConfig({ token: "test-key", endpoint: "https://api.shrinkee.test" });
    expect(await loadConfig()).toEqual({ token: "test-key", endpoint: "https://api.shrinkee.test" });
    writeFileSync(getConfigPath(), "not json");
    expect(await loadConfig()).toEqual({});
  });

  it("lives under the home folder without XDG_CONFIG_HOME", () => {
    vi.stubEnv("XDG_CONFIG_HOME", "");
    vi.stubEnv("APPDATA", "");
    expect(getConfigPath()).toMatch(/shrinkee.config\.json$/);
  });
});

describe("version", () => {
  it("is the one in package.json", () => {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
    };
    expect(version).toBe(manifest.version);
  });
});
