import { isFatalApiError, ShrinkeeApiError } from "./errors.js";
import type { ImageInput, ProcessOptions, ProcessResult, ResizeOptions } from "./types.js";

/** 50 MiB. A larger file is rejected locally and no request is sent. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/**
 * One image, or an image with a caller-chosen id.
 * A bare string path uses that path as the id, anything else its position in the input.
 */
export type ManyInput = ImageInput | { id: string; file: ImageInput };

/** The outcome of one input of a many-files run. */
export type ManyResult =
  { id: string; ok: true; result: ProcessResult } | { id: string; ok: false; error: ShrinkeeApiError };

type SharedParams<T> = Omit<T, "file" | "idempotencyKey" | "signal">;

/** What a many-files run does to each image. */
export type ManyOptions =
  | { operation: "optimize"; params: SharedParams<ProcessOptions> }
  | { operation: "resize"; params: SharedParams<ResizeOptions> };

/** How a many-files run is driven. */
export type ManyControl = {
  /** In-flight images. Default 4. Integer from 1 to 16. */
  concurrency?: number;
  signal?: AbortSignal;
  onResult?: (result: ManyResult) => void | Promise<void>;
};

/** What a client does for one input of a run. */
export type ManyHandlers = {
  byteLength(file: ImageInput): Promise<number>;
  run(file: ImageInput, signal: AbortSignal): Promise<ProcessResult>;
};

function isTagged(input: ManyInput): input is { id: string; file: ImageInput } {
  if (typeof input !== "object" || input === null) return false;
  if (typeof Blob !== "undefined" && input instanceof Blob) return false;
  if (input instanceof ArrayBuffer || ArrayBuffer.isView(input)) return false;
  return typeof (input as { id?: unknown }).id === "string" && "file" in input;
}

function toTagged(input: ManyInput, index: number): { id: string; file: ImageInput } {
  if (isTagged(input)) return input;
  return { id: typeof input === "string" ? input : String(index), file: input };
}

function tooLarge(size: number): ShrinkeeApiError {
  return new ShrinkeeApiError({
    message: "File exceeds 50 MiB",
    code: "HTTP_LIMIT_EXCEEDED",
    status: 413,
    details: { limit_bytes: MAX_FILE_BYTES, size_bytes: size, local: true },
  });
}

function asApiError(error: unknown): ShrinkeeApiError {
  if (error instanceof ShrinkeeApiError) return error;
  const message = error instanceof Error ? error.message : "Image processing failed";
  return new ShrinkeeApiError({ message, code: "PROCESSING_FAILED", status: 0 });
}

function abortedAfterFatal(input: ManyInput, index: number, fatal: ShrinkeeApiError): ManyResult {
  const { code, message, status, details, requestId } = fatal;
  const error = new ShrinkeeApiError({
    message: "Stopped after a fatal error",
    code: "ABORTED_AFTER_FATAL",
    status,
    details: { code, message, status, details, requestId },
  });
  return { id: toTagged(input, index).id, ok: false, error };
}

async function processOne(
  input: ManyInput,
  index: number,
  handlers: ManyHandlers,
  signal: AbortSignal,
): Promise<ManyResult> {
  const { id, file } = toTagged(input, index);
  try {
    const size = await handlers.byteLength(file);
    if (size > MAX_FILE_BYTES) return { id, ok: false, error: tooLarge(size) };
    return { id, ok: true, result: await handlers.run(file, signal) };
  } catch (error) {
    return { id, ok: false, error: asApiError(error) };
  }
}

async function* toAsync<T>(inputs: Iterable<T> | AsyncIterable<T>): AsyncGenerator<T> {
  yield* inputs;
}

/**
 * Runs images with at most `concurrency` requests in flight and yields results as they complete.
 * The input is pulled only to fill free slots, so a large iterable is not buffered.
 */
export async function* executeProcessMany(
  inputs: Iterable<ManyInput> | AsyncIterable<ManyInput>,
  control: ManyControl | undefined,
  handlers: ManyHandlers,
): AsyncGenerator<ManyResult> {
  const concurrency = control?.concurrency ?? 4;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) {
    throw new Error("concurrency must be an integer from 1 to 16");
  }

  const iterator = toAsync(inputs);
  const canceled = () => control?.signal?.aborted ?? false;
  // Ends the requests that run when the caller leaves the loop or cancels.
  const stop = new AbortController();
  const cancel = () => stop.abort();
  if (canceled()) cancel();
  control?.signal?.addEventListener("abort", cancel, { once: true });
  let left = false;
  const completed: ManyResult[] = [];
  const inFlight = new Set<Promise<void>>();
  let index = 0;
  let fatal: ShrinkeeApiError | undefined;
  let callbackError: unknown;
  let inputDone = false;
  let wake: (() => void) | undefined;

  const report = async (result: ManyResult) => {
    completed.push(result);
    await control?.onResult?.(result);
  };

  const start = (input: ManyInput) => {
    const task = processOne(input, index++, handlers, stop.signal)
      .then(async (result) => {
        if (left) return;
        if (!result.ok && isFatalApiError(result.error)) fatal ??= result.error;
        await report(result);
      })
      .catch((error: unknown) => {
        callbackError = error;
      })
      .finally(() => {
        inFlight.delete(task);
        wake?.();
      });
    inFlight.add(task);
  };

  const fillSlots = async () => {
    while (!inputDone && !callbackError && !fatal && !canceled() && inFlight.size < concurrency) {
      const step = await iterator.next();
      if (step.done) {
        inputDone = true;
      } else if (fatal) {
        // The fatal answer arrived while this input was being read.
        await report(abortedAfterFatal(step.value, index++, fatal));
      } else if (!callbackError && !canceled()) {
        start(step.value);
      }
    }
  };

  try {
    while (true) {
      if (!callbackError) await fillSlots();
      const result = completed.shift();
      if (result) {
        yield result;
      } else if (inFlight.size > 0) {
        await new Promise<void>((resolve) => (wake = resolve));
      } else {
        break;
      }
    }
    if (callbackError) throw callbackError;

    if (fatal && !canceled()) {
      for await (const input of iterator) {
        const result = abortedAfterFatal(input, index++, fatal);
        await control?.onResult?.(result);
        yield result;
      }
    }
  } finally {
    left = true;
    stop.abort();
    control?.signal?.removeEventListener("abort", cancel);
    await iterator.return(undefined);
  }
}
