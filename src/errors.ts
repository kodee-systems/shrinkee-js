/** Every failure the SDK reports. `status` is 0 when no response arrived. */
export class ShrinkeeApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;
  readonly docsUrl?: string;
  readonly requestId?: string;
  /** Seconds from the `Retry-After` header, when the API sent one. */
  readonly retryAfter?: number;

  constructor(init: {
    message: string;
    code: string;
    status: number;
    details?: Record<string, unknown>;
    docsUrl?: string;
    requestId?: string;
    retryAfter?: number;
  }) {
    super(init.message);
    this.name = "ShrinkeeApiError";
    this.status = init.status;
    this.code = init.code;
    this.details = init.details ?? {};
    this.docsUrl = init.docsUrl;
    this.requestId = init.requestId;
    this.retryAfter = init.retryAfter;
  }
}

/** An input the SDK refuses itself: nothing was sent, which `details.local` records. */
export function localError(message: string, code = "INVALID_REQUEST"): ShrinkeeApiError {
  return new ShrinkeeApiError({ message, code, status: 400, details: { local: true } });
}

export function abortedError(): ShrinkeeApiError {
  return new ShrinkeeApiError({ message: "The request was canceled", code: "ABORTED", status: 0 });
}

/** 401, 402, 403 and the daily cap fail every further request too. */
export function isFatalApiError(error: ShrinkeeApiError): boolean {
  if (error.code === "ABORTED_AFTER_FATAL") return false;
  if (error.status === 401 || error.status === 402 || error.status === 403) return true;
  return error.code === "DAILY_CAP_REACHED";
}
