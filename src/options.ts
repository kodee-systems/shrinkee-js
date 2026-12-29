import { localError } from "./errors.js";
import type { ImageFormat, ProcessOptions, ResizeMode, ResizeOptions } from "./types.js";

export const IMAGE_FORMATS: readonly ImageFormat[] = ["webp", "avif", "jpeg", "png", "jxl"];
export const RESIZE_MODES: readonly ResizeMode[] = ["fit", "cover", "contain", "inside", "outside"];

export type Operation = "optimize" | "resize";

const SHARED_PARAMS = ["format", "quality"];
/** The options that describe the output, the same ones for one image and for many. */
const PARAMS: Record<Operation, string[]> = {
  optimize: [...SHARED_PARAMS, "maxWidth", "maxHeight"],
  resize: [...SHARED_PARAMS, "width", "height", "resizeMode"],
};
const CALL_OPTIONS = ["file", "idempotencyKey", "signal"];

/** A misspelled option would otherwise be dropped without a word, and the image billed without it. */
function assertKnownNames(known: string[], options: object): void {
  for (const name of Object.keys(options)) {
    if (known.includes(name)) continue;
    const meant = known.find((option) => option.toLowerCase() === name.replace(/_/g, "").toLowerCase());
    const hint = meant ? ` Did you mean ${meant}?` : ` The options are ${known.join(", ")}.`;
    throw localError(`Unknown option ${name}.${hint}`);
  }
}

function assertPositive(value: number | undefined, name: string): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 1)) {
    throw localError(`${name} must be a positive integer`);
  }
}

function assertOutput({ format, quality }: { format?: ImageFormat; quality?: number }): void {
  if (format !== undefined && !IMAGE_FORMATS.includes(format)) {
    throw localError("format must be webp, avif, jpeg, png or jxl");
  }
  if (quality !== undefined && (!Number.isInteger(quality) || quality < 1 || quality > 100)) {
    throw localError("quality must be an integer from 1 to 100");
  }
}

function assertProcess(options: Omit<ProcessOptions, "file">): void {
  assertOutput(options);
  assertPositive(options.maxWidth, "maxWidth");
  assertPositive(options.maxHeight, "maxHeight");
}

function assertResize(options: Omit<ResizeOptions, "file">): void {
  if (options.width === undefined && options.height === undefined) {
    throw localError("resize requires width or height");
  }
  assertPositive(options.width, "width");
  assertPositive(options.height, "height");
  assertOutput(options);
  if (options.resizeMode !== undefined && !RESIZE_MODES.includes(options.resizeMode)) {
    throw localError("resizeMode must be fit, cover, contain, inside or outside");
  }
}

/** Checks the options of one call before anything is read or sent. */
export function assertCall(operation: Operation, options: ProcessOptions | ResizeOptions): void {
  assertKnownNames([...CALL_OPTIONS, ...PARAMS[operation]], options);
  if (options.file == null) throw localError("file is required");
  assertValues(operation, options);
}

function assertValues(operation: Operation, options: object): void {
  if (operation === "resize") assertResize(options);
  else assertProcess(options);
}

/** Checks what a many-files run shares between its files. */
export function assertMany(operation: Operation, params: object): void {
  if (!(operation in PARAMS)) throw localError("operation must be optimize or resize");
  assertKnownNames(PARAMS[operation], params);
  assertValues(operation, params);
}

export function resolveIdempotencyKey(explicit: string | undefined): string {
  if (explicit === undefined) return crypto.randomUUID();
  if (typeof explicit !== "string" || explicit.length < 8 || explicit.length > 128) {
    throw localError("Idempotency-Key must be 8–128 characters", "INVALID_IDEMPOTENCY_KEY");
  }
  return explicit;
}
