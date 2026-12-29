import { opendir, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";

const SUPPORTED = new Set(["jpg", "jpeg", "png", "webp", "avif", "heic", "heif", "jxl", "tif", "tiff", "gif"]);

export type PlannedInput = {
  inputPath: string;
  /** Path under the input root, including the original extension. */
  relativePath: string;
};

export function hasGlob(value: string): boolean {
  return /[*?]/.test(value);
}

export async function pathIsDirectory(value: string): Promise<boolean> {
  try {
    return (await stat(value)).isDirectory();
  } catch {
    return false;
  }
}

export async function needsTreeOutput(positionals: string[]): Promise<boolean> {
  if (positionals.length > 1) return true;
  if (positionals.some(hasGlob)) return true;
  for (const positional of positionals) {
    if (!hasGlob(positional) && (await pathIsDirectory(positional))) return true;
  }
  return false;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  return name.slice(dot + 1).toLowerCase();
}

function commonDirectory(files: string[]): string {
  const parts = files.map((file) => dirname(resolve(file)).split(sep));
  const first = parts[0] ?? [];
  let length = 0;
  while (length < first.length && parts.every((part) => part[length] === first[length])) length += 1;
  if (length === 0) return dirname(resolve(files[0] ?? "."));
  const root = first.slice(0, length).join(sep);
  return root || sep;
}

async function* walkDirectory(root: string, recursive: boolean, prefix: string): AsyncGenerator<PlannedInput> {
  const dir = await opendir(root);
  for await (const entry of dir) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      if (recursive) yield* walkDirectory(full, true, join(prefix, entry.name));
      continue;
    }
    if (!entry.isFile()) continue;
    if (!SUPPORTED.has(extensionOf(entry.name))) continue;
    yield { inputPath: full, relativePath: join(prefix, entry.name) };
  }
}

/**
 * Matches a pattern against a sequence, where the `isWildcard` element stands for any number of items
 * and `matchesItem` compares one pattern element with one item.
 */
function matchesSequence(
  pattern: ArrayLike<string>,
  items: ArrayLike<string>,
  isWildcard: (element: string) => boolean,
  matchesItem: (element: string, item: string) => boolean,
): boolean {
  const memo = new Map<string, boolean>();
  const matches = (p: number, i: number): boolean => {
    const key = `${p}:${i}`;
    let found = memo.get(key);
    if (found === undefined) {
      const element = pattern[p];
      const item = items[i];
      if (element === undefined) found = item === undefined;
      else if (isWildcard(element)) found = matches(p + 1, i) || (item !== undefined && matches(p, i + 1));
      else found = item !== undefined && matchesItem(element, item) && matches(p + 1, i + 1);
      memo.set(key, found);
    }
    return found;
  };
  return matches(0, 0);
}

function matchesName(pattern: string, name: string): boolean {
  return matchesSequence(
    pattern,
    name,
    (element) => element === "*",
    (element, char) => element === "?" || element === char,
  );
}

function matchesPath(pattern: string[], parts: string[]): boolean {
  return matchesSequence(pattern, parts, (element) => element === "**", matchesName);
}

function globBase(pattern: string): { base: string; rest: string[] } {
  const normalized = pattern.replace(/\\/g, "/");
  const absolute = normalized.startsWith("/");
  const parts = normalized.split("/");
  const body = absolute && parts[0] === "" ? parts.slice(1) : parts;
  const baseParts: string[] = [];
  let index = 0;
  for (; index < body.length; index += 1) {
    const part = body[index] ?? "";
    if (/[*?]/.test(part)) break;
    baseParts.push(part);
  }
  const rest = body.slice(index).filter((part) => part.length > 0);
  let base: string;
  if (/^[A-Za-z]:/.test(normalized)) base = baseParts.join("/");
  else if (absolute) base = `/${baseParts.join("/")}`;
  else base = baseParts.length > 0 ? baseParts.join("/") : ".";
  return { base, rest };
}

async function* walkGlob(
  root: string,
  directory: string,
  rest: string[],
  depth: number,
  maxDepth: number,
): AsyncGenerator<string> {
  let dir;
  try {
    dir = await opendir(directory);
  } catch {
    return;
  }
  for await (const entry of dir) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (depth < maxDepth) yield* walkGlob(root, full, rest, depth + 1, maxDepth);
      continue;
    }
    if (!entry.isFile()) continue;
    const rel = relative(root, full).replace(/\\/g, "/");
    const candidate = rel.split("/").filter((part) => part.length > 0);
    if (matchesPath(rest, candidate)) yield full;
  }
}

async function* expandGlob(pattern: string): AsyncGenerator<string> {
  const { base, rest } = globBase(pattern);
  if (rest.length === 0) return;
  const root = resolve(base);
  const maxDepth = rest.some((part) => part === "**") ? Number.POSITIVE_INFINITY : Math.max(0, rest.length - 1);
  yield* walkGlob(root, root, rest, 0, maxDepth);
}

/**
 * Streams files from explicit paths, directories and glob patterns.
 * Directory walking uses `opendir` and never builds the full list.
 * Explicit paths are yielded even when the extension is not an image type.
 */
export async function* planInputs(positionals: string[], recursive: boolean): AsyncGenerator<PlannedInput> {
  const explicit: string[] = [];
  const directories: string[] = [];
  const globs: string[] = [];
  for (const positional of positionals) {
    if (hasGlob(positional)) {
      globs.push(positional);
      continue;
    }
    if (await pathIsDirectory(positional)) directories.push(resolve(positional));
    else explicit.push(positional);
  }

  if (explicit.length > 0) {
    const root = commonDirectory(explicit);
    for (const file of explicit) {
      const resolved = resolve(file);
      yield { inputPath: resolved, relativePath: relative(root, resolved) };
    }
  }

  const prefixDirectories = positionals.length > 1;
  for (const directory of directories) {
    const prefix = prefixDirectories ? directory.slice(directory.lastIndexOf(sep) + 1) : "";
    yield* walkDirectory(directory, recursive, prefix);
  }

  for (const pattern of globs) {
    const { base } = globBase(pattern);
    const root = resolve(base);
    for await (const file of expandGlob(pattern)) {
      yield { inputPath: file, relativePath: relative(root, file) };
    }
  }
}
