import { abortedError, localError, ShrinkeeApiError } from "./errors.js";
import { buildForm, fileToBlob, pathUnsupportedError, type LoadedFile } from "./multipart.js";
import { assertCall, assertMany, resolveIdempotencyKey, type Operation } from "./options.js";
import {
  executeProcessMany,
  type ManyControl,
  type ManyInput,
  type ManyOptions,
  type ManyResult,
} from "./process-many.js";
import { toError, toIdentity, toResult, type Answer } from "./response.js";
import { isRetryable, retryDelayMs } from "./retry.js";
import { sleep } from "./timing.js";
import type {
  ImageInput,
  ProcessOptions,
  ProcessResult,
  ResizeOptions,
  ShrinkeeClientOptions,
  WhoamiIdentity,
} from "./types.js";
import { version } from "./version.js";

const DEFAULT_BASE_URL = "https://api.shrinkee.com";

type Endpoint = "process" | "optimize" | "resize";

type Request = {
  body?: FormData;
  idempotencyKey?: string;
  signal?: AbortSignal;
};

/** A client of the Shrinkee image API. */
export class ShrinkeeClient {
  /** Private, so that logging or serializing a client never shows the key. */
  readonly #apiKey: string;
  readonly baseUrl: string;
  readonly maxRetries: number;
  /** Time limit of one request attempt in milliseconds, the answer body included. */
  readonly timeoutMs: number;
  /** `processMany` retries longer than a single call unless `maxRetries` is set. */
  readonly #manyMaxRetries: number;
  readonly #fetch: typeof fetch | undefined;
  readonly #userAgent: string;

  constructor(apiKeyOrOptions?: string | ShrinkeeClientOptions, options?: ShrinkeeClientOptions) {
    const resolved: ShrinkeeClientOptions =
      typeof apiKeyOrOptions === "string" ? { ...options, apiKey: apiKeyOrOptions } : { ...apiKeyOrOptions };
    this.#apiKey = resolved.apiKey?.trim() ?? "";
    this.baseUrl = (resolved.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.maxRetries = resolved.maxRetries ?? 2;
    if (!Number.isInteger(this.maxRetries) || this.maxRetries < 0) {
      throw new Error("maxRetries must be an integer >= 0");
    }
    this.#manyMaxRetries = resolved.maxRetries ?? 5;
    this.timeoutMs = resolved.timeoutMs ?? 60_000;
    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0) {
      throw new Error("timeoutMs must be a number above 0");
    }
    this.#fetch = resolved.fetch;
    this.#userAgent = resolved.userAgent?.trim() || `shrinkee-js/${version}`;
  }

  /** Optimizes or converts one image. `POST /v1/process`. */
  process(options: ProcessOptions): Promise<ProcessResult> {
    return this.#postImage("process", options, this.maxRetries);
  }

  /** The same as {@link process}. `POST /v1/optimize`. */
  optimize(options: ProcessOptions): Promise<ProcessResult> {
    return this.#postImage("optimize", options, this.maxRetries);
  }

  /** Resizes one image. `POST /v1/resize`. */
  resize(options: ResizeOptions): Promise<ProcessResult> {
    return this.#postImage("resize", options, this.maxRetries);
  }

  /**
   * Optimizes or resizes many images, one request each.
   * At most `concurrency` inputs are in flight. Results arrive in completion order.
   * 401, 402, 403 and `DAILY_CAP_REACHED` stop scheduling; later inputs are
   * `ABORTED_AFTER_FATAL`. Other errors are per file.
   */
  processMany(
    inputs: Iterable<ManyInput> | AsyncIterable<ManyInput>,
    options: ManyOptions,
    control?: ManyControl,
  ): AsyncIterable<ManyResult> {
    const operation: Operation = options.operation;
    assertMany(operation, options.params ?? {});
    return executeProcessMany(inputs, control, {
      byteLength: (file) => this.fileByteLength(file),
      run: (file, signal) => {
        const call = { ...options.params, file, signal };
        return this.#postImage(operation, call, this.#manyMaxRetries);
      },
    });
  }

  /** Tells which workspace the key belongs to. `GET /v1/whoami`, never retried. */
  async whoami(): Promise<WhoamiIdentity> {
    return toIdentity(await this.#request("GET", "/v1/whoami", {}));
  }

  /** Reads one input. The browser entry has no filesystem; the Node entry overrides this. */
  protected async loadFile(file: ImageInput): Promise<LoadedFile> {
    return fileToBlob(file);
  }

  /** The size of one input, known before it is read. */
  protected async fileByteLength(file: ImageInput): Promise<number> {
    if (typeof file === "string") throw pathUnsupportedError();
    if (typeof Blob !== "undefined" && file instanceof Blob) return file.size;
    if (file instanceof ArrayBuffer || ArrayBuffer.isView(file)) return file.byteLength;
    throw localError("file must be a Blob, Uint8Array, ArrayBuffer or file path");
  }

  async #postImage(
    endpoint: Endpoint,
    options: ProcessOptions | ResizeOptions,
    maxRetries: number,
  ): Promise<ProcessResult> {
    assertCall(endpoint === "resize" ? "resize" : "optimize", options);
    const idempotencyKey = resolveIdempotencyKey(options.idempotencyKey);
    const { signal } = options;
    // Read once: every retry shares the Idempotency-Key and so must send the same bytes.
    const file = await this.loadFile(options.file);
    if (file.blob.size === 0) throw localError("file is empty");
    const body = buildForm(file, options);
    for (let attempt = 0; ; attempt += 1) {
      try {
        return toResult(await this.#request("POST", `/v1/${endpoint}`, { body, idempotencyKey, signal }));
      } catch (error) {
        if (!(error instanceof ShrinkeeApiError) || attempt >= maxRetries || !isRetryable(error)) throw error;
        await sleep(retryDelayMs(error, attempt), signal);
      }
    }
  }

  /** One attempt. It returns a 200 answer and throws a {@link ShrinkeeApiError} for anything else. */
  async #request(method: string, path: string, { body, idempotencyKey, signal }: Request): Promise<Answer> {
    if (!this.#apiKey) {
      throw new ShrinkeeApiError({ message: "API key is required", code: "MISSING_API_KEY", status: 401 });
    }
    if (signal?.aborted) throw abortedError();
    const headers: Record<string, string> = { Authorization: `Bearer ${this.#apiKey}` };
    // A browser sets its own and does not let a page change it.
    if (!("window" in globalThis) && !("importScripts" in globalThis)) headers["User-Agent"] = this.#userAgent;
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    const answer = await this.#exchange(`${this.baseUrl}${path}`, { method, headers, body }, signal);
    if (answer.status !== 200) throw toError(answer);
    return answer;
  }

  /** Sends and reads the whole answer within the time limit, unless the caller cancels first. */
  async #exchange(url: string, init: RequestInit, signal?: AbortSignal): Promise<Answer> {
    const fetchImpl = this.#fetch ?? fetch;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      const response = await fetchImpl(url, { ...init, signal: controller.signal });
      const body = new Uint8Array(await response.arrayBuffer());
      return { status: response.status, headers: response.headers, body };
    } catch (error) {
      if (signal?.aborted) throw abortedError();
      if (timedOut) {
        const message = `The request took longer than ${this.timeoutMs} ms`;
        throw new ShrinkeeApiError({ message, code: "TIMEOUT", status: 0 });
      }
      const message = error instanceof Error ? error.message : "Network request failed";
      throw new ShrinkeeApiError({ message, code: "NETWORK_ERROR", status: 0 });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  }
}
