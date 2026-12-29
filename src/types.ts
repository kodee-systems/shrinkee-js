/** A format the API can write. */
export type ImageFormat = "webp" | "avif" | "jpeg" | "png" | "jxl";

/** How a resized image fills the box of `width` and `height`. */
export type ResizeMode = "fit" | "cover" | "contain" | "inside" | "outside";

/** Bytes, a Blob, or (Node entry only) a filesystem path. */
export type ImageInput = Blob | Uint8Array | ArrayBuffer | string;

/** How a client is set up. */
export type ShrinkeeClientOptions = {
  apiKey?: string;
  /** Defaults to `https://api.shrinkee.com`. */
  baseUrl?: string;
  /** The `User-Agent` a tool built on the SDK sends instead of `shrinkee-js/<version>`. Ignored in a browser. */
  userAgent?: string;
  /** Extra attempts after the first, for 429, 503 and network errors. Default 2. */
  maxRetries?: number;
  /** Time limit of one attempt in milliseconds, the answer body included. Default 60000. A timeout is retried. */
  timeoutMs?: number;
  /** Replaces the global `fetch`, for example to go through a proxy. */
  fetch?: typeof fetch;
};

type CallOptions = {
  file: ImageInput;
  format?: ImageFormat;
  /** 1–100. */
  quality?: number;
  /** 8–128 characters. Generated (UUID v4) when omitted. Reused for retries of this call. */
  idempotencyKey?: string;
  /** Cancels the call. A canceled call is not retried and fails with code `ABORTED`. */
  signal?: AbortSignal;
};

/** One image to optimize or convert. */
export type ProcessOptions = CallOptions & {
  maxWidth?: number;
  maxHeight?: number;
};

/** One image to resize. At least one of `width` and `height` is required. */
export type ResizeOptions = CallOptions & {
  width?: number;
  height?: number;
  resizeMode?: ResizeMode;
};

/** The image the API answered with. */
export type ProcessResult = {
  /** The image. */
  bytes: Uint8Array;
  /** The media type of the image, for example `image/webp`. */
  contentType: string;
  /** True when the bytes are the original file, which was not billed. */
  originalKept: boolean;
  /** Include it when you contact support. */
  requestId?: string;
  /** The version of the API that answered. */
  apiVersion?: string;
  /** Warnings of the API about this image, as it sent them. */
  warnings?: string;
  /** The encoder that wrote the image. */
  encoder?: string;
  /** Set when the API wrote the image in another way than the one asked for. */
  fallback?: string;
};

/** Who an API key belongs to. */
export type WhoamiIdentity = {
  userId: string;
  apiKeyId: string;
  accountId: string;
  organization: string;
  workspaceId: string;
  workspaceName: string;
};
