/**
 * The CLI as a real process: killing it never leaves a half-written output under its real name, a
 * second run finishes the work, odd file names and Windows-style paths work, and the exit codes hold.
 */
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeFileAtomic } from "../src/cli/output";
import { temporaryFolder } from "./helpers";

const TSX = createRequire(import.meta.url).resolve("tsx/cli");
const MAIN = resolve(__dirname, "../src/cli/main.ts");
const PNG = resolve(__dirname, "../fixtures/sample-400x300.png");
const RESULT = Buffer.alloc(3 * 1024 * 1024, 7);

let server: Server;
let base = "";
let requests = 0;
let slowFrom = Infinity;

async function drain(req: IncomingMessage) {
  for await (const chunk of req) void chunk;
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    await drain(req);
    requests += 1;
    if (req.headers.authorization !== "Bearer test-key") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: "HTTP_INVALID_API_KEY", message: "bad key", details: {} } }));
      return;
    }
    res.writeHead(200, { "content-type": "image/webp", "content-length": String(RESULT.length) });
    // After the first answers, the body arrives in slow pieces, so a kill lands in the middle of a response.
    if (requests >= slowFrom) {
      res.write(RESULT.subarray(0, 1024));
      await new Promise((r) => setTimeout(r, 4000));
    }
    res.end(requests >= slowFrom ? RESULT.subarray(1024) : RESULT);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

type Outcome = { code: number | null; stdout: string; stderr: string };

function cli(
  args: string[],
  cwd: string,
  opts: { key?: string; killAfterMs?: number; signal?: NodeJS.Signals } = {},
): Promise<Outcome> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [TSX, MAIN, ...args, "--base-url", base], {
      cwd,
      env: { ...process.env, SHRINKEE_API_KEY: opts.key ?? "test-key" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    if (opts.killAfterMs) setTimeout(() => child.kill(opts.signal ?? "SIGKILL"), opts.killAfterMs);
    child.on("close", (code) => done({ code, stdout, stderr }));
  });
}

function folder(names: string[]): string {
  const dir = temporaryFolder("shrinkee-cli-");
  for (const name of names) {
    mkdirSync(join(dir, "in"), { recursive: true });
    copyFileSync(PNG, join(dir, "in", name));
  }
  return dir;
}

describe("writeFileAtomic", () => {
  it("leaves only the finished file and no temporary file", async () => {
    const dir = temporaryFolder("shrinkee-atomic-");
    const target = join(dir, "out.webp");
    await writeFileAtomic(target, Buffer.from([1, 2, 3]));
    expect(readdirSync(dir)).toEqual(["out.webp"]);
    await writeFileAtomic(target, Buffer.from([4, 5]));
    expect([...readFileSync(target)]).toEqual([4, 5]);
  });

  it("removes its temporary file when the target cannot be written", async () => {
    const dir = temporaryFolder("shrinkee-atomic-");
    mkdirSync(join(dir, "taken"));
    await expect(writeFileAtomic(join(dir, "taken"), Buffer.from([1]))).rejects.toThrow();
    expect(readdirSync(dir)).toEqual(["taken"]);
  });
});

describe("shrinkee as a process", () => {
  it("a killed run leaves no half-written output and the next run finishes the folder", async () => {
    const names = Array.from({ length: 6 }, (_, i) => `photo ${i + 1} čšž.png`);
    const dir = folder(names);
    const out = join(dir, "out");
    requests = 0;
    slowFrom = 3; // the first two answers are quick, the next ones stall mid-body
    const killed = await cli(
      ["optimize", join(dir, "in"), "--out", out, "--format", "webp", "--concurrency", "2"],
      dir,
      { killAfterMs: 6000 },
    );
    expect(killed.code).not.toBe(0);
    const names1 = existsSync(out) ? readdirSync(out) : [];
    for (const name of names1.filter((n) => !n.endsWith(".shrinkee-part"))) {
      // Every file under its real name is complete.
      expect(readFileSync(join(out, name)).equals(RESULT), name).toBe(true);
    }
    slowFrom = Infinity;
    const resumed = await cli(["optimize", join(dir, "in"), "--out", out, "--format", "webp"], dir);
    expect(resumed.code, resumed.stderr).toBe(0);
    const finished = readdirSync(out)
      .filter((n) => !n.endsWith(".shrinkee-part"))
      .sort();
    expect(finished).toEqual(names.map((n) => n.replace(".png", ".webp")).sort());
    for (const name of finished) expect(readFileSync(join(out, name)).equals(RESULT)).toBe(true);
  }, 60_000);

  it("a name with spaces and diacritics, and an output folder given with a trailing separator", async () => {
    const dir = folder(["Čerešňa v záhrade 1.png"]);
    slowFrom = Infinity;
    const sep = process.platform === "win32" ? "\\" : "/";
    const result = await cli(
      [
        "optimize",
        join(dir, "in", "Čerešňa v záhrade 1.png"),
        "--out",
        `${join(dir, "výstup")}${sep}`,
        "--format",
        "webp",
      ],
      dir,
    );
    expect(result.code, result.stderr).toBe(0);
    expect(readdirSync(join(dir, "výstup"))).toEqual(["Čerešňa v záhrade 1.webp"]);
  }, 30_000);

  it.skipIf(process.platform !== "win32")(
    "a Windows-style relative path with backslashes works",
    async () => {
      const dir = folder(["a.png"]);
      slowFrom = Infinity;
      const result = await cli(["optimize", "in\\a.png", "--out", "out\\sub\\", "--format", "webp"], dir);
      expect(result.code, result.stderr).toBe(0);
      expect(existsSync(join(dir, "out", "sub", "a.webp"))).toBe(true);
    },
    30_000,
  );

  it("exit codes: 0 done, 3 bad key, 2 usage, 1 one file failed", async () => {
    const dir = folder(["a.png"]);
    slowFrom = Infinity;
    expect(
      (await cli(["optimize", join(dir, "in", "a.png"), "--out", join(dir, "o1"), "--format", "webp"], dir)).code,
    ).toBe(0);
    expect(
      (
        await cli(["optimize", join(dir, "in", "a.png"), "--out", join(dir, "o2"), "--format", "webp"], dir, {
          key: "sk_wrong",
        })
      ).code,
    ).toBe(3);
    expect((await cli(["optimize"], dir)).code).toBe(2);
    const missing = join(dir, "in", "nothing-here.png");
    expect((await cli(["optimize", missing, "--out", join(dir, "o3")], dir)).code).toBe(1);
  }, 60_000);

  it("--dry-run sends nothing and writes nothing; --overwrite replaces; a second run skips", async () => {
    const dir = folder(["a.png", "b.png"]);
    slowFrom = Infinity;
    requests = 0;
    const out = join(dir, "out");
    const dry = await cli(["optimize", join(dir, "in"), "--out", out, "--dry-run", "--json"], dir);
    expect(dry.code).toBe(0);
    expect(requests).toBe(0);
    expect(existsSync(out)).toBe(false);
    await cli(["optimize", join(dir, "in"), "--out", out, "--format", "webp"], dir);
    expect(requests).toBe(2);
    const second = await cli(["optimize", join(dir, "in"), "--out", out, "--format", "webp", "--json"], dir);
    expect(requests).toBe(2);
    expect(JSON.parse(second.stdout.trim().split("\n").pop()!).skippedExisting).toBe(2);
    await cli(["optimize", join(dir, "in"), "--out", out, "--format", "webp", "--overwrite"], dir);
    expect(requests).toBe(4);
  }, 90_000);
});
