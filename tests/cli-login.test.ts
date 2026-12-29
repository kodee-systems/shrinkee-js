import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../src/cli/run";
import { captureConsole, listen, temporaryFolder } from "./helpers";

const TOKEN = "test-key-1234";

describe("shrinkee help", () => {
  it("documents exit codes", async () => {
    const { logs } = captureConsole();
    expect(await run(["--help"])).toBe(0);
    expect(await run(["optimize", "--help"])).toBe(0);
    const text = logs.join("\n");
    expect(text).toMatch(/Exit codes/);
    expect(text).toMatch(/optimize/);
    expect(text).toMatch(/resize/);
  });
});

describe("shrinkee login", () => {
  const previousKey = process.env.SHRINKEE_API_KEY;
  const previousBase = process.env.SHRINKEE_API_BASE;
  const previousXdg = process.env.XDG_CONFIG_HOME;

  afterEach(() => {
    if (previousKey === undefined) delete process.env.SHRINKEE_API_KEY;
    else process.env.SHRINKEE_API_KEY = previousKey;
    if (previousBase === undefined) delete process.env.SHRINKEE_API_BASE;
    else process.env.SHRINKEE_API_BASE = previousBase;
    if (previousXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previousXdg;
  });

  function isolateConfig(): string {
    process.env.XDG_CONFIG_HOME = join(temporaryFolder("shrinkee-cli-"), ".config");
    delete process.env.SHRINKEE_API_KEY;
    delete process.env.SHRINKEE_API_BASE;
    return join(process.env.XDG_CONFIG_HOME, "shrinkee", "config.json");
  }

  it("exits non-zero and stores nothing when whoami returns 401", async () => {
    const configPath = isolateConfig();
    const url = await listen((_req, res) => {
      res.writeHead(401, { "content-type": "application/json", "x-request-id": "req_login" });
      res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Invalid API key", details: {} } }));
    });
    const code = await run(["login", "--token", TOKEN, "--base-url", url]);
    expect(code).not.toBe(0);
    expect(existsSync(configPath)).toBe(false);
  });

  it("stores the token only after whoami returns 200 and does not print it", async () => {
    const configPath = isolateConfig();
    const url = await listen((req, res) => {
      if (req.url === "/v1/whoami") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            userId: "user_1",
            apiKeyId: "key_1",
            accountId: "acct_1",
            organization: "Org",
            workspaceId: "ws_1",
            workspaceName: "Workspace",
          }),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "no", details: {} } }));
    });
    const { logs, errors } = captureConsole();
    const code = await run(["login", "--token", TOKEN, "--base-url", url]);
    expect(code).toBe(0);
    const stored = readFileSync(configPath, "utf8");
    expect(stored).toContain(TOKEN);
    const output = `${logs.join("\n")}\n${errors.join("\n")}`;
    expect(output).not.toContain(TOKEN);
    expect(output).toContain("sk_…1234");
  });
});
