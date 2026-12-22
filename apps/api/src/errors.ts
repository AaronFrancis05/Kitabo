import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ErrorCode, ErrorResponse } from "@kitabo/contracts";
import type { AppEnv } from "./context.ts";

const STATUS = {
  invalid_request: 400,
  unauthorized: 401,
  reauth_required: 401,
  forbidden: 403,
  not_found: 404,
  link_other_device: 409,
  link_invalid: 410,
  payload_too_large: 413,
  rate_limited: 429,
  internal: 500,
  misconfigured: 500,
  signin_unavailable: 502,
  auth_unavailable: 503,
  rate_limit_unavailable: 503,
} as const satisfies Record<ErrorCode, ContentfulStatusCode>;

const MESSAGE: Record<ErrorCode, string> = {
  invalid_request: "Invalid request",
  unauthorized: "Unauthorized",
  reauth_required: "Sign in again to continue",
  forbidden: "Forbidden",
  not_found: "Not found",
  link_other_device: "Open the link on the device where you started",
  link_invalid: "This sign-in link has expired or was already used",
  payload_too_large: "Payload too large",
  rate_limited: "Too many requests",
  internal: "Internal error",
  misconfigured: "Service unavailable",
  signin_unavailable: "Sign-in failed, please start again",
  auth_unavailable: "Service unavailable",
  rate_limit_unavailable: "Service unavailable",
};

/**
 * An error the API means to return. `message` is always the fixed public text for its code;
 * `detail` goes to the log only, never to the client (SEC-16).
 */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: ContentfulStatusCode;
  readonly detail: string | undefined;
  readonly retryAfterS: number | undefined;

  constructor(code: ErrorCode, opts: { detail?: string; retryAfterS?: number; cause?: unknown } = {}) {
    super(MESSAGE[code], { cause: opts.cause });
    this.name = "ApiError";
    this.code = code;
    this.status = STATUS[code];
    this.detail = opts.detail;
    this.retryAfterS = opts.retryAfterS;
  }
}

/** Writes the standard error body. `request_id` always equals the X-Request-Id header. */
export function errorResponse(c: Context<AppEnv>, code: ErrorCode): Response {
  const body: ErrorResponse = { code, message: MESSAGE[code], request_id: c.get("requestId") };
  c.header("Cache-Control", "no-store");
  return c.json(body, STATUS[code]);
}
