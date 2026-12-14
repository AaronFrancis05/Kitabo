// Retry policy (ADR-0003 §7, D9). Pure.

/** The read on which a failing job is dead-lettered instead of retried. */
export const MAX_READS = 3;

/** Seconds to hide a job after its failed read n (1 or 2): 30 s, then 120 s. */
export function backoffSeconds(failedRead: number): number {
  if (!Number.isInteger(failedRead) || failedRead < 1 || failedRead >= MAX_READS) {
    throw new RangeError(`backoffSeconds: failedRead must be 1..${MAX_READS - 1}`);
  }
  return 30 * 4 ** (failedRead - 1);
}

/** What to do after a failed read: retry with a delay, or dead-letter. */
export function onFailure(readCt: number): { kind: "retry"; delayS: number } | { kind: "dead" } {
  return readCt >= MAX_READS ? { kind: "dead" } : { kind: "retry", delayS: backoffSeconds(Math.max(1, readCt)) };
}
