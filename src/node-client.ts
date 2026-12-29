import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { ShrinkeeClient as BrowserShrinkeeClient } from "./client.js";
import { localError, type ShrinkeeApiError } from "./errors.js";
import type { LoadedFile } from "./multipart.js";
import type { ImageInput } from "./types.js";

function unreadableFile(path: string, error: unknown): ShrinkeeApiError {
  const reason = error instanceof Error ? error.message : String(error);
  return localError(`Cannot read ${path}: ${reason}`);
}

/** A client of the Shrinkee image API that also takes filesystem paths. */
export class ShrinkeeClient extends BrowserShrinkeeClient {
  protected override async loadFile(file: ImageInput): Promise<LoadedFile> {
    if (typeof file !== "string") return super.loadFile(file);
    try {
      return { blob: new Blob([await readFile(file)]), filename: basename(file) || "image" };
    } catch (error) {
      throw unreadableFile(file, error);
    }
  }

  /** A path is measured without being read, so a huge file never reaches memory. */
  protected override async fileByteLength(file: ImageInput): Promise<number> {
    if (typeof file !== "string") return super.fileByteLength(file);
    try {
      return (await stat(file)).size;
    } catch (error) {
      throw unreadableFile(file, error);
    }
  }
}
