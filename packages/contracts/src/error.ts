import { z } from "zod";

/** Every error code apps/api can return. Clients switch on `code`, never on `message`. */
export const ErrorCode = z.enum([
  "invalid_request", // 400
  "unauthorized", // 401: missing or invalid token; one body for every reason
  "reauth_required", // 401: a guarded action needs a sign-in from the last 15 minutes (B23)
  "forbidden", // 403: a member without the role, or a cross-site write
  "not_found", // 404: also for a business the caller is not a member of
  "no_records", // 404: nothing is confirmed in the month, so there is no report (B25)
  "already_set_up", // 409: the person already owns a shop (B23 setup); nothing was written
  "already_connected", // 409: the person already has a WhatsApp number (B23 Connect); disconnect it first
  "payload_too_large", // 413
  "rate_limited", // 429, with Retry-After
  "internal", // 500
  "misconfigured", // 500: the API booted with a bad env (SEC-47)
  "auth_unavailable", // 503: the JWKS could not be fetched
  "rate_limit_unavailable", // 503: the rate-limit store failed (fail-closed)
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

/** Body of every non-2xx response from apps/api. No stack traces or SQL, ever (SEC-16). */
export const ErrorResponse = z.object({
  code: ErrorCode,
  message: z.string(),
  // Equals the X-Request-Id response header, so a user can quote it to support.
  request_id: z.uuid(),
});
export type ErrorResponse = z.infer<typeof ErrorResponse>;
