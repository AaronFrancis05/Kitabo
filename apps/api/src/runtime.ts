/**
 * Platform adapter for work that outlives the response (ADR-0002, ADR-0003).
 * Vercel: `waitUntil` from @vercel/functions. Node/VPS: a tracked promise.
 * Only `src/entry/**` builds a Runtime; app code receives one.
 */
export interface Runtime {
  /** Keeps the process alive until `promise` settles, where the platform allows it. */
  waitUntil(promise: Promise<unknown>): void;
  /** Epoch ms when the platform will cut this invocation off, or null if it never will. */
  deadline(): number | null;
}
