// The only two things run() throws (D8). Neither carries prompt, document or output text.

/** The business or the global daily cap is reached. The handler maps it to B07's Defer (ADR-0013 §3). */
export class CapReached extends Error {
  readonly untilMs: number;
  readonly scope: "business" | "global";
  constructor({ untilMs, scope }: { untilMs: number; scope: "business" | "global" }) {
    super(`AI spend cap reached (${scope})`);
    this.name = "CapReached";
    this.untilMs = untilMs;
    this.scope = scope;
  }
}

/** The provider failed after the SDK's own retries (429, 5xx, timeout, connection). The job backs off. */
export class AiTransportError extends Error {
  readonly provider: string;
  readonly status: number | null;
  readonly errorClass: string;
  constructor({ provider, status, errorClass }: { provider: string; status: number | null; errorClass: string }) {
    super(`${provider} call failed (${errorClass}${status === null ? "" : ` ${status}`})`);
    this.name = "AiTransportError";
    this.provider = provider;
    this.status = status;
    this.errorClass = errorClass;
  }
}
