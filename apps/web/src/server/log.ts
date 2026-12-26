import "server-only";

/**
 * One line for something that went wrong. The fields are fixed on purpose: there is no place for an
 * address, a token, a code or an error's own text, which may hold one (invariant 12, SEC-14).
 */
export function logProblem(what: string, detail: { status?: number; code?: string; request_id?: string }) {
  console.warn(JSON.stringify({ level: "warn", what, ...detail }));
}

/** An error's kind, such as TimeoutError. Never its message. */
export const kindOf = (error: unknown): string => (error instanceof Error ? error.name : "unknown");
