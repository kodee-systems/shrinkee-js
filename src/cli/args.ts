import { IMAGE_FORMATS, RESIZE_MODES } from "../options.js";
import type { ImageFormat, ResizeMode } from "../types.js";
import { UsageError } from "./exit.js";

const SWITCHES = {
  "--help": "help",
  "-h": "help",
  "--json": "json",
  "--recursive": "recursive",
  "-r": "recursive",
  "--overwrite": "overwrite",
  "--dry-run": "dryRun",
  "--quiet": "quiet",
} as const;

const VALUES = {
  "--token": "token",
  "--base-url": "baseUrl",
  "--format": "format",
  "--quality": "quality",
  "--max-width": "maxWidth",
  "--max-height": "maxHeight",
  "--width": "width",
  "--height": "height",
  "--mode": "mode",
  "--out": "out",
  "--concurrency": "concurrency",
} as const;

type SwitchFlag = (typeof SWITCHES)[keyof typeof SWITCHES];
type ValueFlag = (typeof VALUES)[keyof typeof VALUES];

export type Flags = Record<SwitchFlag, boolean> & Partial<Record<ValueFlag, string>>;

export type CommandLine = {
  command?: string;
  positionals: string[];
  flags: Flags;
};

function lookup<T extends object>(table: T, name: string): T[keyof T] | undefined {
  return Object.hasOwn(table, name) ? table[name as keyof T] : undefined;
}

export function parseArgs(argv: string[]): CommandLine | { error: string } {
  const flags: Flags = { help: false, json: false, recursive: false, overwrite: false, dryRun: false, quiet: false };
  const words: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    const inline = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const name = inline > 0 ? arg.slice(0, inline) : arg;
    const switchFlag = inline > 0 ? undefined : lookup(SWITCHES, name);
    const valueFlag = lookup(VALUES, name);
    if (switchFlag) {
      flags[switchFlag] = true;
    } else if (valueFlag) {
      const value = inline > 0 ? arg.slice(inline + 1) : argv[++i];
      if (value === undefined || (inline < 0 && (value === "" || value.startsWith("-")))) {
        return { error: `Missing value for ${name}` };
      }
      flags[valueFlag] = value;
    } else if (arg.startsWith("-")) {
      return { error: `Unknown argument: ${name}` };
    } else {
      words.push(arg);
    }
  }
  const [command, ...positionals] = words;
  return { command, positionals, flags };
}

function wholeNumber(raw: string | undefined, max: number, message: string): number | undefined {
  if (raw === undefined) return undefined;
  const value = /^\d+$/.test(raw) ? Number(raw) : 0;
  if (value < 1 || value > max) throw new UsageError(message);
  return value;
}

function oneOf<T extends string>(raw: string | undefined, allowed: readonly T[], message: string): T | undefined {
  if (raw === undefined) return undefined;
  if (!allowed.includes(raw as T)) throw new UsageError(message);
  return raw as T;
}

const pixels = (raw: string | undefined, name: string) =>
  wholeNumber(raw, Number.MAX_SAFE_INTEGER, `${name} must be a positive integer`);

export const readFormat = (flags: Flags): ImageFormat | undefined =>
  oneOf(flags.format, IMAGE_FORMATS, "format must be webp, avif, jpeg, png or jxl");

export const readQuality = (flags: Flags) =>
  wholeNumber(flags.quality, 100, "quality must be an integer from 1 to 100");

export const readConcurrency = (flags: Flags) =>
  wholeNumber(flags.concurrency, 16, "concurrency must be an integer from 1 to 16");

export function readOptimizeParams(flags: Flags) {
  return {
    format: readFormat(flags),
    quality: readQuality(flags),
    maxWidth: pixels(flags.maxWidth, "max-width"),
    maxHeight: pixels(flags.maxHeight, "max-height"),
  };
}

export function readResizeParams(flags: Flags) {
  if (!flags.width && !flags.height) throw new UsageError("resize requires --width or --height.");
  const resizeMode: ResizeMode | undefined = oneOf(
    flags.mode,
    RESIZE_MODES,
    "mode must be fit, cover, contain, inside or outside",
  );
  return {
    resizeMode,
    format: readFormat(flags),
    width: pixels(flags.width, "width"),
    height: pixels(flags.height, "height"),
    quality: readQuality(flags),
  };
}
