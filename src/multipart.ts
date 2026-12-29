import { localError } from "./errors.js";
import type { ImageInput, ProcessOptions, ResizeOptions } from "./types.js";

/** One file, read into memory, as it goes into the request. */
export type LoadedFile = { blob: Blob; filename: string };

export function pathUnsupportedError() {
  return localError(
    "File paths are supported by the Node.js entry (@shrinkee/sdk). Pass a Blob or Uint8Array in the browser.",
    "FILE_PATH_UNSUPPORTED",
  );
}

export function fileToBlob(file: ImageInput): LoadedFile {
  if (typeof file === "string") throw pathUnsupportedError();
  if (typeof Blob !== "undefined" && file instanceof Blob) {
    const named = typeof File !== "undefined" && file instanceof File && file.name;
    return { blob: file, filename: named ? file.name : "image" };
  }
  if (file instanceof ArrayBuffer) return { blob: new Blob([file]), filename: "image" };
  if (ArrayBuffer.isView(file)) {
    const copy = new Uint8Array(file.byteLength);
    copy.set(new Uint8Array(file.buffer, file.byteOffset, file.byteLength));
    return { blob: new Blob([copy]), filename: "image" };
  }
  throw localError("file must be a Blob, Uint8Array, ArrayBuffer or file path");
}

/** The multipart body of one request. The API names its fields in snake_case. */
export function buildForm({ blob, filename }: LoadedFile, options: ProcessOptions & ResizeOptions): FormData {
  const form = new FormData();
  form.append("file", blob, filename);
  const fields = {
    width: options.width,
    height: options.height,
    resize_mode: options.resizeMode,
    format: options.format,
    quality: options.quality,
    max_width: options.maxWidth,
    max_height: options.maxHeight,
  };
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) form.append(name, String(value));
  }
  return form;
}
