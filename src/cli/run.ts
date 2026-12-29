import { isFatalApiError, ShrinkeeApiError } from "../errors.js";
import { ShrinkeeClient } from "../node-client.js";
import type { ManyOptions } from "../process-many.js";
import { version } from "../version.js";
import { parseArgs, readConcurrency, readOptimizeParams, readResizeParams } from "./args.js";
import type { CommandLine, Flags } from "./args.js";
import { DEFAULT_BASE_URL, loadConfig, maskApiKey, saveConfig, type StoredConfig } from "./config.js";
import { Exit, UsageError } from "./exit.js";
import { HELP } from "./help.js";
import { hasGlob, needsTreeOutput, pathIsDirectory } from "./inputs.js";
import { executeCliMany } from "./many.js";
import { writeOutput } from "./output.js";

function resolveBaseUrl(flags: Flags, config: StoredConfig): string {
  return (flags.baseUrl ?? process.env.SHRINKEE_API_BASE ?? config.endpoint ?? DEFAULT_BASE_URL).replace(/\/$/, "");
}

function createClient(token: string, baseUrl: string, maxRetries: number): ShrinkeeClient {
  return new ShrinkeeClient(token, { baseUrl, maxRetries, userAgent: `shrinkee-cli/${version}` });
}

function clientFor(flags: Flags, config: StoredConfig, maxRetries = 1): ShrinkeeClient {
  const token = (flags.token ?? process.env.SHRINKEE_API_KEY ?? config.token)?.trim();
  if (!token) {
    const message = "No API key. Pass --token, set SHRINKEE_API_KEY, or run shrinkee login.";
    throw new ShrinkeeApiError({ message, code: "MISSING_API_KEY", status: 401 });
  }
  return createClient(token, resolveBaseUrl(flags, config), maxRetries);
}

async function login({ flags }: CommandLine, config: StoredConfig): Promise<number> {
  const token = flags.token?.trim() || process.env.SHRINKEE_API_KEY?.trim();
  if (!token) throw new UsageError("API token required. Use `shrinkee login --token <key>`.");
  const baseUrl = resolveBaseUrl(flags, config);
  const identity = await createClient(token, baseUrl, 1).whoami();
  const overridden = flags.baseUrl || process.env.SHRINKEE_API_BASE;
  await saveConfig({ token, endpoint: overridden ? baseUrl : config.endpoint });
  const label = identity.workspaceName || identity.organization || "Shrinkee";
  if (flags.json) console.log(JSON.stringify({ ok: true, workspaceName: label, key: maskApiKey(token) }));
  else console.log(`Logged in to ${label} (${maskApiKey(token)}).`);
  return Exit.Success;
}

async function logout(_line: CommandLine, config: StoredConfig): Promise<number> {
  if (config.token) await saveConfig({ endpoint: config.endpoint });
  console.log("Logged out.");
  return Exit.Success;
}

async function whoami({ flags }: CommandLine, config: StoredConfig): Promise<number> {
  const identity = await clientFor(flags, config).whoami();
  if (flags.json) {
    console.log(JSON.stringify(identity));
    return Exit.Success;
  }
  const lines = [
    `Workspace: ${identity.workspaceName}`,
    `User: ${identity.userId}`,
    `API key id: ${identity.apiKeyId}`,
    `Account: ${identity.accountId}`,
    `Organization: ${identity.organization}`,
  ];
  console.log(lines.join("\n"));
  return Exit.Success;
}

/** One named file with none of the flags that belong to a run over many files. */
async function isSingleFileRun({ positionals, flags }: CommandLine): Promise<boolean> {
  const [input, ...others] = positionals;
  if (input === undefined || others.length > 0 || hasGlob(input)) return false;
  const { recursive, overwrite, dryRun, quiet, json, concurrency } = flags;
  if (recursive || overwrite || dryRun || quiet || json || concurrency !== undefined) return false;
  return !(await pathIsDirectory(input));
}

async function processSingle(line: CommandLine, config: StoredConfig, options: ManyOptions): Promise<number> {
  const file = line.positionals[0] ?? "";
  const client = clientFor(line.flags, config);
  const result =
    options.operation === "resize"
      ? await client.resize({ ...options.params, file })
      : await client.optimize({ ...options.params, file });
  const { bytes, contentType } = result;
  const target = await writeOutput(file, line.flags.out, bytes, contentType, options.params.format);
  console.log(`Wrote ${target} (${bytes.byteLength} bytes)`);
  return Exit.Success;
}

async function processRun(line: CommandLine, config: StoredConfig, options: ManyOptions): Promise<number> {
  const { flags, positionals } = line;
  const concurrency = readConcurrency(flags);
  const tree = await needsTreeOutput(positionals);
  if (tree && !flags.out) {
    throw new UsageError("--out <dir> is required when more than one input or a directory is given.");
  }
  return executeCliMany({
    positionals,
    tree,
    concurrency,
    options,
    out: flags.out,
    recursive: flags.recursive,
    overwrite: flags.overwrite,
    dryRun: flags.dryRun,
    quiet: flags.quiet,
    json: flags.json,
    client: flags.dryRun ? undefined : clientFor(flags, config, 5),
  });
}

async function processImages(line: CommandLine, config: StoredConfig, options: ManyOptions): Promise<number> {
  if (line.positionals.length === 0) throw new UsageError(`${line.command} requires an input file.`);
  const single = await isSingleFileRun(line);
  return single ? processSingle(line, config, options) : processRun(line, config, options);
}

type Command = (line: CommandLine, config: StoredConfig) => Promise<number>;

const COMMANDS: Record<string, Command> = {
  login,
  logout,
  whoami,
  optimize: (line, config) =>
    processImages(line, config, { operation: "optimize", params: readOptimizeParams(line.flags) }),
  resize: (line, config) => processImages(line, config, { operation: "resize", params: readResizeParams(line.flags) }),
};

/** `login` and `whoami` answer a question about the key; the other commands process files. */
function exitCodeFor(error: ShrinkeeApiError, command: string): number {
  if (command !== "login" && command !== "whoami") return isFatalApiError(error) ? Exit.Fatal : Exit.Failed;
  if (error.status === 401 || error.status === 403) return Exit.UsageOrAuth;
  return error.status === 0 ? Exit.Fatal : Exit.Failed;
}

function report(error: unknown, command: string): number {
  if (error instanceof UsageError) {
    console.error(error.message);
    return Exit.UsageOrAuth;
  }
  if (error instanceof ShrinkeeApiError) {
    const isPlain = error.status === 0 || error.status === 401 || error.status === 403;
    console.error(isPlain ? error.message : `${error.code}: ${error.message}`);
    return exitCodeFor(error, command);
  }
  console.error(error instanceof Error ? error.message : "Unexpected error.");
  return Exit.Failed;
}

function usageWithHelp(message?: string): number {
  if (message) console.error(message);
  console.error(HELP);
  return Exit.UsageOrAuth;
}

/** Runs one command line and returns its exit code. */
export async function run(argv: string[]): Promise<number> {
  const line = parseArgs(argv);
  if ("error" in line) return usageWithHelp(line.error);
  if (line.flags.help) {
    console.log(HELP);
    return Exit.Success;
  }
  if (!line.command) return usageWithHelp();
  const command = Object.hasOwn(COMMANDS, line.command) ? COMMANDS[line.command] : undefined;
  if (!command) return usageWithHelp(`Unknown command: ${line.command}`);
  try {
    return await command(line, await loadConfig());
  } catch (error) {
    return report(error, line.command);
  }
}
