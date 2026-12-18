import { describe, expect, it } from "vitest";
import { webhookKick, type DrainRunner } from "../../src/system/jobs/kick.ts";
import type { QueueName } from "../../src/system/jobs/queue.ts";
import type { Runtime } from "../../src/runtime.ts";

describe("webhookKick (B18 fast path, ADR-0020)", () => {
  it("hands one drain of ingest, notify and extract to waitUntil", async () => {
    const handed: Promise<unknown>[] = [];
    const runtime: Runtime = { waitUntil: (p) => void handed.push(p), deadline: () => null };
    const calls: (readonly QueueName[] | undefined)[] = [];
    const run: DrainRunner = async (queues) => {
      calls.push(queues);
      return null;
    };

    webhookKick(runtime, run);
    await Promise.all(handed);

    expect(handed).toHaveLength(1);
    expect(calls).toHaveLength(1);
    // extract is on the fast path, so an upload doesn't wait for the cron tick (Q44 hop 1).
    expect([...(calls[0] ?? [])].sort()).toEqual(["extract", "ingest", "notify"]);
  });
});
