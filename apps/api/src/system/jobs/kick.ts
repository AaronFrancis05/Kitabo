// Runs drains and hands them to the platform (D16). The fast path: B18's webhook calls
// kickDrain() after its 200, so a photo is read in seconds rather than at the next cron minute.
import type { Logger } from "../../log.ts";
import type { AiRunner } from "../ai.ts";
import type { Runtime } from "../../runtime.ts";
import { drain, type DrainResult } from "./drain.ts";
import type { Queue, QueueName } from "./queue.ts";
import type { Registry } from "./registry.ts";

export type DrainRunner = (queues?: readonly QueueName[]) => Promise<DrainResult | null>;

/** A drain that logs its counts (never payloads) and never rejects. */
export function createDrainRunner(deps: { queue: Queue; registry: Registry; log: Logger; runtime: Runtime; now: () => number; ai?: AiRunner }): DrainRunner {
  return async (queues) => {
    try {
      const result = await drain({ ...deps, deadline: () => deps.runtime.deadline(), queues });
      deps.log.info("drain_done", { ...result });
      return result;
    } catch (err) {
      // Class only: a message can carry SQL or data (SEC-14). Unfinished jobs reappear after their vt.
      deps.log.error("drain_failed", { error_class: err instanceof Error ? err.name : "unknown" });
      return null;
    }
  };
}

/** Starts a drain that outlives the response, where the platform allows it. */
export function kickDrain(runtime: Runtime, run: DrainRunner, queues?: readonly QueueName[]): void {
  runtime.waitUntil(run(queues));
}
