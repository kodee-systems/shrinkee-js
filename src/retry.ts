import type { ShrinkeeApiError } from "./errors.js";

/** `Retry-After` as seconds: a number of seconds, or an HTTP date turned into seconds from now. */
export function retryAfterSeconds(raw: string | null): number | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (/^[0-9]+$/.test(value)) return Number(value);
  // `Date.parse` also accepts bare numbers, so only a value that starts with a day name is a date.
  if (!/^[A-Za-z]{3,9},? /.test(value)) return undefined;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : undefined;
}

/** Busy and unreachable are worth another attempt; the daily cap only lifts the next UTC day. */
export function isRetryable(error: ShrinkeeApiError): boolean {
  if (error.status === 429 || error.status === 503) return error.code !== "DAILY_CAP_REACHED";
  return error.status === 0 && (error.code === "NETWORK_ERROR" || error.code === "TIMEOUT");
}

export function retryDelayMs(error: ShrinkeeApiError, attempt: number): number {
  return error.retryAfter === undefined ? 200 * 2 ** attempt : error.retryAfter * 1000;
}
