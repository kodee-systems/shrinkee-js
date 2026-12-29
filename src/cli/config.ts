import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const DEFAULT_BASE_URL = "https://api.shrinkee.com";

export type StoredConfig = {
  token?: string;
  endpoint?: string;
};

/** Config path. `XDG_CONFIG_HOME/shrinkee/config.json` when that variable is set. */
export function getConfigPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  if (xdg) return join(xdg, "shrinkee", "config.json");
  if (process.platform === "win32") {
    const appData = process.env.APPDATA?.trim() || join(homedir(), "AppData", "Roaming");
    return join(appData, "shrinkee", "config.json");
  }
  return join(homedir(), ".config", "shrinkee", "config.json");
}

export async function loadConfig(): Promise<StoredConfig> {
  try {
    const raw = await readFile(getConfigPath(), "utf8");
    const parsed = JSON.parse(raw) as StoredConfig;
    const config: StoredConfig = {};
    if (typeof parsed.token === "string" && parsed.token.length > 0) config.token = parsed.token;
    if (typeof parsed.endpoint === "string" && parsed.endpoint.length > 0) config.endpoint = parsed.endpoint;
    return config;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return {};
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}

export async function saveConfig(config: StoredConfig): Promise<void> {
  const path = getConfigPath();
  await mkdir(dirname(path), { recursive: true });
  const payload: StoredConfig = {};
  if (config.token) payload.token = config.token;
  if (config.endpoint) payload.endpoint = config.endpoint;
  await writeFile(path, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

/** Never print a raw key: only `sk_…` and its last 4 characters. */
export function maskApiKey(token: string): string {
  return `sk_…${token.slice(-4)}`;
}
