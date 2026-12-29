import { existsSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { PlannedInput } from "./inputs.js";

function extensionFor(format: string | undefined, contentType: string): string {
  if (format === "jpeg") return "jpg";
  if (format) return format;
  const type = contentType.toLowerCase();
  const known = ["jpeg", "webp", "avif", "png", "jxl"].find((name) => type.includes(name));
  if (!known) return "bin";
  return known === "jpeg" ? "jpg" : known;
}

const BECOMES_JPEG = ["jpg", "jpeg", "heic", "heif", "tif", "tiff", "gif"];

/** The type the API is expected to answer with, used to find an output of an earlier run. */
export function predictedContentType(inputPath: string, format: string | undefined): string {
  if (format) return `image/${format}`;
  const extension = inputPath.slice(inputPath.lastIndexOf(".") + 1).toLowerCase();
  if (BECOMES_JPEG.includes(extension)) return "image/jpeg";
  if (["png", "webp", "avif", "jxl"].includes(extension)) return `image/${extension}`;
  return "application/octet-stream";
}

function stemOf(filePath: string): string {
  return basename(filePath).replace(/\.[^.]+$/, "");
}

/** Where `writeOutput` will put the file, without writing it. */
function outputTarget(inputPath: string, out: string | undefined, contentType: string, format?: string): string {
  const name = `${stemOf(inputPath)}.${extensionFor(format, contentType)}`;
  if (!out) return join(dirname(inputPath), name);
  if (out.endsWith("/") || out.endsWith("\\") || (existsSync(out) && statSync(out).isDirectory())) {
    return join(out, name);
  }
  return out;
}

type TargetRule = {
  tree: boolean;
  out?: string;
  options: { params: { format?: string } };
};

/** The output of one file of a run: mirrored under `out`, or placed by the single-file rule. */
export function plannedTarget(planned: PlannedInput, run: TargetRule, contentType: string): string {
  const { format } = run.options.params;
  if (!run.tree) return outputTarget(planned.inputPath, run.out, contentType, format);
  const name = `${stemOf(planned.relativePath)}.${extensionFor(format, contentType)}`;
  return join(run.out ?? "", dirname(planned.relativePath), name);
}

/**
 * Writes next to the target under a temporary name and renames it into place, so a run that is
 * stopped or killed never leaves a half-written file under the real name (a later run with the
 * same output folder would take it for a finished one and skip it). The temporary name ends in
 * `.shrinkee-part`; a killed run may leave one behind, and it is safe to delete.
 */
export async function writeFileAtomic(target: string, bytes: Uint8Array): Promise<void> {
  const temp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.shrinkee-part`;
  try {
    await writeFile(temp, bytes, { flag: "wx" });
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function writeOutput(
  inputPath: string,
  out: string | undefined,
  bytes: Uint8Array,
  contentType: string,
  format?: string,
): Promise<string> {
  const target = outputTarget(inputPath, out, contentType, format);
  await mkdir(dirname(target), { recursive: true });
  await writeFileAtomic(target, bytes);
  return target;
}
