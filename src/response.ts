import { ShrinkeeApiError } from "./errors.js";
import { retryAfterSeconds } from "./retry.js";
import type { ProcessResult, WhoamiIdentity } from "./types.js";

export type Answer = {
  status: number;
  headers: Headers;
  body: Uint8Array;
};

function decodeJson(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

export function toResult({ headers, body }: Answer): ProcessResult {
  const header = (name: string) => headers.get(name) ?? undefined;
  return {
    bytes: body,
    contentType: header("content-type")?.split(";")[0]?.trim() || "application/octet-stream",
    originalKept: header("x-shrinkee-result")?.trim().toLowerCase() === "original-kept",
    requestId: header("x-request-id"),
    apiVersion: header("x-api-version"),
    warnings: header("x-shrinkee-warnings"),
    encoder: header("x-shrinkee-encoder"),
    fallback: header("x-shrinkee-fallback"),
  };
}

export function toIdentity({ status, headers, body }: Answer): WhoamiIdentity {
  const parsed = asObject(decodeJson(body));
  if (!parsed) {
    throw new ShrinkeeApiError({
      message: "whoami response was not JSON",
      code: "INVALID_RESPONSE",
      status,
      requestId: headers.get("x-request-id") ?? undefined,
    });
  }
  const text = (key: string) => (typeof parsed[key] === "string" ? parsed[key] : "");
  return {
    userId: text("userId"),
    apiKeyId: text("apiKeyId"),
    accountId: text("accountId"),
    organization: text("organization"),
    workspaceId: text("workspaceId"),
    workspaceName: text("workspaceName") || text("workspaceId"),
  };
}

/** The message for an answer that is not the API's own JSON (a proxy or firewall page): its first words. */
function unreadableAnswer(status: number, body: Uint8Array): string {
  const text = new TextDecoder().decode(body).slice(0, 2000);
  const words = text
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return words ? `HTTP ${status}: ${words}` : `HTTP ${status}`;
}

export function toError({ status, headers, body }: Answer): ShrinkeeApiError {
  const error = asObject(asObject(decodeJson(body))?.error);
  const details = asObject(error?.details) ?? {};
  return new ShrinkeeApiError({
    message: typeof error?.message === "string" ? error.message : unreadableAnswer(status, body),
    code: typeof error?.code === "string" ? error.code : "HTTP_ERROR",
    status,
    details,
    docsUrl: typeof details.docs_url === "string" ? details.docs_url : undefined,
    requestId: headers.get("x-request-id") ?? undefined,
    retryAfter: retryAfterSeconds(headers.get("retry-after")),
  });
}
