import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { run } from "../src/cli/run";
import { MAX_FILE_BYTES } from "../src/process-many";
import { captureConsole, listen, temporaryFolder } from "./helpers";

const TOKEN = "test-key-1234";

async function drain(req: IncomingMessage): Promise<void> {
  for await (const chunk of req) void chunk;
}

function image(res: ServerResponse, bytes: number[] = [1, 2, 3, 4]) {
  res.writeHead(200, { "content-type": "image/webp" });
  res.end(Buffer.from(bytes));
}

function error(res: ServerResponse, status: number, code: string) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { code, message: code, details: {} } }));
}

describe("shrinkee many files", () => {
  it.each([[[]], [["--dry-run"]]])(
    "does not send a file whose output another file of the run has %j",
    async (extra) => {
      const output = captureConsole();
      const dir = temporaryFolder("shrinkee-clisame-");
      const root = join(dir, "photos");
      mkdirSync(root);
      for (const name of ["a.jpg", "a.png", "b.png"]) writeFileSync(join(root, name), Buffer.from([1]));
      const out = join(dir, "out");
      let requests = 0;
      const url = await listen(async (req, res) => {
        await drain(req);
        requests += 1;
        image(res);
      });
      const flags = ["--format", "webp", "--out", out, "--token", TOKEN, "--base-url", url, "--json"];

      const code = await run(["optimize", root, ...flags, ...extra]);

      const summary = JSON.parse(output.logs.at(-1) ?? "");
      const sends = extra.length === 0;
      expect(code).toBe(1);
      expect(requests).toBe(sends ? 2 : 0);
      expect(sends ? summary.ok : summary.wouldSend).toBe(2);
      expect(summary.failures).toEqual([
        { code: "OUTPUT_NAME_CONFLICT", count: 1, paths: [expect.stringMatching(/a\.(jpg|png)$/)] },
      ]);
    },
  );

  it("sends a file named twice only once", async () => {
    captureConsole();
    const dir = temporaryFolder("shrinkee-clitwice-");
    const file = join(dir, "a.jpg");
    writeFileSync(file, Buffer.from([1]));
    let requests = 0;
    const url = await listen(async (req, res) => {
      await drain(req);
      requests += 1;
      image(res);
    });

    const code = await run(["optimize", file, file, "--out", join(dir, "out"), "--token", TOKEN, "--base-url", url]);

    expect(code).toBe(0);
    expect(requests).toBe(1);
  });

  it("processes three files instead of only the first", async () => {
    captureConsole();
    const dir = temporaryFolder("shrinkee-cli3-");
    const files = ["a.jpg", "b.png", "c.webp"].map((name) => {
      const path = join(dir, name);
      writeFileSync(path, Buffer.from([9, 9, 9]));
      return path;
    });
    const out = join(dir, "out");
    let requests = 0;
    const url = await listen(async (req, res) => {
      await drain(req);
      requests += 1;
      image(res);
    });
    const code = await run([
      "optimize",
      ...files,
      "--format",
      "webp",
      "--out",
      out,
      "--token",
      TOKEN,
      "--base-url",
      url,
      "--concurrency",
      "1",
    ]);
    expect(code).toBe(0);
    expect(requests).toBe(3);
    expect(readFileSync(join(out, "a.webp"))).toEqual(Buffer.from([1, 2, 3, 4]));
    expect(readFileSync(join(out, "b.webp"))).toEqual(Buffer.from([1, 2, 3, 4]));
    expect(readFileSync(join(out, "c.webp"))).toEqual(Buffer.from([1, 2, 3, 4]));
  });

  it("mirrors a directory tree and ignores unsupported files", async () => {
    captureConsole();
    const dir = temporaryFolder("shrinkee-clitree-");
    const root = join(dir, "photos");
    mkdirSync(join(root, "sub", "deep"), { recursive: true });
    writeFileSync(join(root, "a.png"), Buffer.from([1]));
    writeFileSync(join(root, "sub", "b.jpg"), Buffer.from([1]));
    writeFileSync(join(root, "sub", "note.txt"), Buffer.from("nope"));
    writeFileSync(join(root, "sub", "deep", "c.webp"), Buffer.from([1]));
    const out = join(dir, "out");
    let requests = 0;
    const url = await listen(async (req, res) => {
      await drain(req);
      requests += 1;
      image(res);
    });
    const code = await run([
      "optimize",
      root,
      "-r",
      "--format",
      "webp",
      "--out",
      out,
      "--token",
      TOKEN,
      "--base-url",
      url,
    ]);
    expect(code).toBe(0);
    expect(requests).toBe(3);
    expect(readFileSync(join(out, "a.webp")).length).toBe(4);
    expect(readFileSync(join(out, "sub", "b.webp")).length).toBe(4);
    expect(readFileSync(join(out, "sub", "deep", "c.webp")).length).toBe(4);
    expect(() => readFileSync(join(out, "sub", "note.webp"))).toThrow();
  });

  it("expands a **/*.png glob itself", async () => {
    captureConsole();
    const dir = temporaryFolder("shrinkee-cliglob-");
    mkdirSync(join(dir, "nested"));
    writeFileSync(join(dir, "one.png"), Buffer.from([1]));
    writeFileSync(join(dir, "nested", "two.png"), Buffer.from([1]));
    writeFileSync(join(dir, "nested", "skip.txt"), Buffer.from("x"));
    writeFileSync(join(dir, "three.jpg"), Buffer.from([1]));
    const out = join(dir, "out");
    let requests = 0;
    const url = await listen(async (req, res) => {
      await drain(req);
      requests += 1;
      image(res);
    });
    const pattern = join(dir, "**", "*.png").replace(/\\/g, "/");
    const code = await run([
      "optimize",
      pattern,
      "--format",
      "webp",
      "--out",
      out,
      "--token",
      TOKEN,
      "--base-url",
      url,
    ]);
    expect(code).toBe(0);
    expect(requests).toBe(2);
    expect(readFileSync(join(out, "one.webp")).length).toBe(4);
    expect(readFileSync(join(out, "nested", "two.webp")).length).toBe(4);
  });

  it("skips existing outputs and sends them again with --overwrite", async () => {
    const { logs } = captureConsole();
    const dir = temporaryFolder("shrinkee-cliresume-");
    const files = ["a.png", "b.png"].map((name) => {
      const path = join(dir, name);
      writeFileSync(path, Buffer.from([1]));
      return path;
    });
    const out = join(dir, "out");
    let requests = 0;
    const url = await listen(async (req, res) => {
      await drain(req);
      requests += 1;
      image(res);
    });
    const args = ["optimize", ...files, "--format", "webp", "--out", out, "--token", TOKEN, "--base-url", url];
    expect(await run(args)).toBe(0);
    expect(requests).toBe(2);
    const text = logs.join("\n");
    expect(text).toMatch(/Skipped existing: 0/);
    logs.length = 0;
    expect(await run(args)).toBe(0);
    expect(requests).toBe(2);
    expect(logs.join("\n")).toMatch(/Skipped existing: 2/);
    expect(logs.join("\n")).toMatch(/Sent: 0/);
    expect(await run([...args, "--overwrite"])).toBe(0);
    expect(requests).toBe(4);
  });

  it("never exceeds --concurrency in flight", async () => {
    captureConsole();
    const dir = temporaryFolder("shrinkee-clicc-");
    const files = ["a.png", "b.png", "c.png", "d.png", "e.png", "f.png"].map((name) => {
      const path = join(dir, name);
      writeFileSync(path, Buffer.from([1]));
      return path;
    });
    const out = join(dir, "out");
    let current = 0;
    let max = 0;
    let requests = 0;
    const url = await listen(async (req, res) => {
      await drain(req);
      current += 1;
      requests += 1;
      max = Math.max(max, current);
      await new Promise((resolve) => setTimeout(resolve, 40));
      current -= 1;
      image(res);
    });
    const code = await run([
      "optimize",
      ...files,
      "--out",
      out,
      "--concurrency",
      "2",
      "--format",
      "webp",
      "--token",
      TOKEN,
      "--base-url",
      url,
    ]);
    expect(code).toBe(0);
    expect(requests).toBe(6);
    expect(max).toBeLessThanOrEqual(2);
    expect(max).toBeGreaterThanOrEqual(2);
  });

  it("returns 3 when file 3 of 10 is 402 and aborts the rest", async () => {
    const { logs } = captureConsole();
    const dir = temporaryFolder("shrinkee-clifatal-");
    const files = Array.from({ length: 10 }, (_, index) => {
      const path = join(dir, `f${index}.png`);
      writeFileSync(path, Buffer.from([1]));
      return path;
    });
    const out = join(dir, "out");
    let requests = 0;
    const url = await listen(async (req, res) => {
      await drain(req);
      requests += 1;
      if (requests === 3) error(res, 402, "API_SUBSCRIPTION_REQUIRED");
      else image(res);
    });
    const code = await run([
      "optimize",
      ...files,
      "--out",
      out,
      "--concurrency",
      "1",
      "--format",
      "webp",
      "--token",
      TOKEN,
      "--base-url",
      url,
    ]);
    expect(code).toBe(3);
    expect(requests).toBe(3);
    const text = logs.join("\n");
    expect(text).toMatch(/ABORTED_AFTER_FATAL: 7/);
  });

  it("returns 1 when one file is 413 and another is 422", async () => {
    captureConsole();
    const dir = temporaryFolder("shrinkee-clipartial-");
    const files = ["a.png", "b.png", "c.png", "d.png"].map((name) => {
      const path = join(dir, name);
      writeFileSync(path, Buffer.from([1]));
      return path;
    });
    const out = join(dir, "out");
    let requests = 0;
    const url = await listen(async (req, res) => {
      await drain(req);
      requests += 1;
      if (requests === 2) error(res, 413, "HTTP_LIMIT_EXCEEDED");
      else if (requests === 3) error(res, 422, "INVALID_IMAGE");
      else image(res);
    });
    const code = await run([
      "optimize",
      ...files,
      "--out",
      out,
      "--concurrency",
      "1",
      "--format",
      "webp",
      "--token",
      TOKEN,
      "--base-url",
      url,
    ]);
    expect(code).toBe(1);
    expect(requests).toBe(4);
    expect(readFileSync(join(out, "a.webp")).length).toBe(4);
    expect(readFileSync(join(out, "d.webp")).length).toBe(4);
    expect(() => readFileSync(join(out, "b.webp"))).toThrow();
  });

  it("does not send a file over 50 MiB", async () => {
    const { logs } = captureConsole();
    const dir = temporaryFolder("shrinkee-clibig-");
    const small = join(dir, "small.png");
    const big = join(dir, "big.png");
    writeFileSync(small, Buffer.from([1]));
    const handle = await open(big, "w");
    await handle.truncate(MAX_FILE_BYTES + 1);
    await handle.close();
    const out = join(dir, "out");
    let requests = 0;
    const url = await listen(async (req, res) => {
      await drain(req);
      requests += 1;
      image(res);
    });
    const code = await run([
      "optimize",
      small,
      big,
      "--out",
      out,
      "--format",
      "webp",
      "--token",
      TOKEN,
      "--base-url",
      url,
      "--concurrency",
      "2",
    ]);
    expect(code).toBe(1);
    expect(requests).toBe(1);
    expect(logs.join("\n")).toMatch(/HTTP_LIMIT_EXCEEDED/);
  });

  it("keeps the single-file line and output path", async () => {
    const { logs } = captureConsole();
    const dir = temporaryFolder("shrinkee-clione-");
    const input = join(dir, "photo.png");
    writeFileSync(input, Buffer.from([8, 8, 8, 8]));
    const url = await listen(async (req, res) => {
      await drain(req);
      image(res, [4, 5, 6]);
    });
    const code = await run(["optimize", input, "--format", "webp", "--token", TOKEN, "--base-url", url]);
    const expected = join(dir, "photo.webp");
    expect(code).toBe(0);
    expect(logs).toEqual([`Wrote ${expected} (3 bytes)`]);
    expect(readFileSync(expected)).toEqual(Buffer.from([4, 5, 6]));
  });

  it("sends nothing on --dry-run", async () => {
    const { logs } = captureConsole();
    const dir = temporaryFolder("shrinkee-clidry-");
    const files = ["a.png", "b.png", "c.png"].map((name) => {
      const path = join(dir, name);
      writeFileSync(path, Buffer.from([1]));
      return path;
    });
    const out = join(dir, "out");
    let requests = 0;
    const url = await listen(async (req, res) => {
      await drain(req);
      requests += 1;
      image(res);
    });
    const code = await run(["optimize", ...files, "--out", out, "--dry-run", "--token", TOKEN, "--base-url", url]);
    expect(code).toBe(0);
    expect(requests).toBe(0);
    expect(logs.join("\n")).toMatch(/Dry run: 3 file\(s\) would be sent/);
    expect(logs.join("\n")).toMatch(/Sent: 0/);
  });

  it("cancels the request in flight on SIGINT and exits 130", async () => {
    captureConsole();
    const dir = temporaryFolder("shrinkee-cliint-");
    const files = ["a.png", "b.png", "c.png", "d.png"].map((name) => {
      const path = join(dir, name);
      writeFileSync(path, Buffer.from([1]));
      return path;
    });
    const out = join(dir, "out");
    let requests = 0;
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    onTestFinished(() => release?.());
    const url = await listen(async (req, res) => {
      await drain(req);
      requests += 1;
      if (requests === 1) await gate;
      image(res);
    });
    const pending = run([
      "optimize",
      ...files,
      "--out",
      out,
      "--concurrency",
      "1",
      "--format",
      "webp",
      "--token",
      TOKEN,
      "--base-url",
      url,
    ]);
    const started = Date.now();
    while (requests < 1) {
      if (Date.now() - started > 5000) throw new Error("request did not start");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    process.emit("SIGINT");
    // The server has not answered, so the run can only end because the request was canceled.
    expect(await pending).toBe(130);
    expect(requests).toBe(1);
    expect(existsSync(join(out, "a.webp"))).toBe(false);
  });
});
