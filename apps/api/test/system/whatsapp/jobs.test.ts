// D7, D9: wa.ingest parks without WhatsApp settings (B19 handles it otherwise); admin_alert sends
// when it can and always completes.
import { describe, expect, it } from "vitest";
import { memoryLog } from "../../helpers.ts";
import { drain, PARK_S } from "../../../src/system/jobs/drain.ts";
import { defaultRegistry, makeAdminAlertJob, PARKABLE, pingJob, WA_INGEST, type AdminAlertDeps } from "../../../src/system/jobs/registry.ts";
import { type IngestDeps, makeWaIngestJob } from "../../../src/system/whatsapp/onboarding/handler.ts";
import { MessengerError } from "../../../src/system/whatsapp/messenger.ts";
import { MemoryQueue } from "../../../src/system/jobs/queue.ts";

const ctx = () => {
  const { log, parsed } = memoryLog();
  return { ctx: { log, queue: "notify" as const, msgId: 1, readCt: 1, now: () => 0 }, parsed };
};
const FAILURE = "6b1f0f5e-1f7a-4d43-9c55-0a6f3c1b2d11";

describe("registry (B18)", () => {
  it("gives wa.ingest its handler only when the B19 ingest job is passed, and refuses any other job there", () => {
    const ingest = makeWaIngestJob({} as IngestDeps);
    const def = defaultRegistry({ ingest }).get(WA_INGEST);
    expect(def?.handle).toBeTypeOf("function");
    expect(def?.payload.safeParse({ inbound_id: FAILURE, business_id: FAILURE }).success).toBe(false);
    expect(() => defaultRegistry({ ingest: pingJob })).toThrow("wa.ingest");
  });
  it("defines wa.ingest on the ingest queue with an id-only payload and, without WhatsApp settings, no handler", () => {
    const def = defaultRegistry().get(WA_INGEST);
    expect(def).toMatchObject({ queue: "ingest" });
    expect(def?.handle).toBeUndefined();
    expect(def?.payload.safeParse({ inbound_id: FAILURE }).success).toBe(true);
    expect(def?.payload.safeParse({ inbound_id: FAILURE, body: "hi" }).success).toBe(false);
    expect(PARKABLE.has(WA_INGEST)).toBe(true);
  });
  it("gives admin_alert a handler only when WhatsApp deps are passed", () => {
    expect(defaultRegistry().get("admin_alert")?.handle).toBeUndefined();
    const alert: AdminAlertDeps = { adminWaUserId: undefined, send: async () => ({ result: "sent" }) };
    expect(defaultRegistry({ alert }).get("admin_alert")?.handle).toBeTypeOf("function");
  });
});

describe("drain parks wa.ingest (D7)", () => {
  it("parks at read_ct 0 and never dead-letters", async () => {
    const now = () => 1_000_000;
    const queue = new MemoryQueue(now);
    queue.put("ingest", WA_INGEST, { inbound_id: FAILURE }, { readCt: 4 });
    const result = await drain({ queue, registry: defaultRegistry(), log: memoryLog().log, now, deadline: () => null });
    expect(result.parked).toBe(1);
    expect(queue.failures).toHaveLength(0);
    expect(queue.messages[0]).toMatchObject({ type: WA_INGEST, readCt: 0, vtMs: now() + PARK_S * 1000 });
  });
});

describe("admin_alert handler (D9)", () => {
  const run = async (deps: AdminAlertDeps) => {
    const { ctx: c, parsed } = ctx();
    await makeAdminAlertJob(deps).handle!({ failure_id: FAILURE }, c);
    return parsed();
  };

  it("sends a short alert keyed by the failure id", async () => {
    const calls: [string, string, string][] = [];
    const lines = await run({ adminWaUserId: "UG.Admin1", send: async (...a) => (calls.push(a), { result: "sent" }) });
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe("UG.Admin1");
    expect(calls[0]![1].length).toBeLessThanOrEqual(600);
    expect(calls[0]![2]).toBe(`admin_alert:${FAILURE}`);
    expect(lines.at(-1)).toMatchObject({ event: "admin_alert_sent" });
  });
  it.each([
    ["no admin address", { adminWaUserId: undefined, send: async () => ({ result: "sent" as const }) }, "no_admin_address"],
    ["a closed window", { adminWaUserId: "UG.Admin1", send: async () => ({ result: "outside_window" as const }) }, "outside_window"],
    ["a Graph failure", { adminWaUserId: "UG.Admin1", send: async () => Promise.reject(new MessengerError(500, null)) }, "send_failed"],
  ])("completes with an error log on %s", async (_n, deps, reason) => {
    const lines = await run(deps);
    expect(lines.at(-1)).toMatchObject({ level: "error", event: "admin_alert_undelivered", reason });
  });
});
