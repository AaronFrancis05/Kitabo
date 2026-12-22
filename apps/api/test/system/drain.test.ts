// One test per flows §11 edge, against MemoryQueue (which mirrors the SQL job_* semantics).
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { memoryLog } from "../helpers.ts";
import { drain, DRAIN_MAX_MESSAGES, PARK_S } from "../../src/system/jobs/drain.ts";
import { MemoryQueue } from "../../src/system/jobs/queue.ts";
import { adminAlertJob, createRegistry, Defer, defineJob, type JobDefinition } from "../../src/system/jobs/registry.ts";

const PING_ID = "3f0b7a52-6c1e-4d2b-9a8f-0c1d2e3f4a5b";

function setup(defs: JobDefinition[], start = Date.UTC(2026, 11, 14, 9)) {
  let t = start;
  const clock = { now: () => t, advance: (ms: number) => void (t += ms) };
  const queue = new MemoryQueue(clock.now);
  const { log, parsed } = memoryLog();
  const registry = createRegistry([adminAlertJob, ...defs]);
  const run = (deadline: number | null = null, maxMessages?: number) =>
    drain({ queue, registry, log, now: clock.now, deadline: () => deadline, maxMessages });
  return { clock, queue, parsed, run };
}

const job = (handle: JobDefinition["handle"], type = "test.job") =>
  defineJob({ type, queue: "ingest", payload: z.object({ ping_id: z.uuid() }).strict(), handle });

describe("drain (flows §11)", () => {
  it("ok → the message is deleted", async () => {
    const seen: string[] = [];
    const { queue, run } = setup([job(async (p) => void seen.push((p as { ping_id: string }).ping_id))]);
    await queue.send("ingest", "test.job", { ping_id: PING_ID });
    expect(await run()).toEqual({ processed: 1, deferred: 0, retried: 0, dead: 0, parked: 0, stopped_by: "empty" });
    expect(seen).toEqual([PING_ID]);
    expect(queue.messages).toHaveLength(0);
  });

  it("error on read 1 → retry after 30 s; read 2 → 120 s; read 3 → dead with one failure and one alert", async () => {
    const { clock, queue, run, parsed } = setup([job(async () => { throw new Error("boom for +256 772 123 456"); })]);
    const id = await queue.send("ingest", "test.job", { ping_id: PING_ID });

    expect((await run()).retried).toBe(1);
    expect(queue.find("ingest", id)?.vtMs).toBe(clock.now() + 30_000);
    clock.advance(30_000);
    expect((await run()).retried).toBe(1);
    expect(queue.find("ingest", id)?.vtMs).toBe(clock.now() + 120_000);
    clock.advance(120_000);
    const third = await run();
    expect(third.dead).toBe(1);

    expect(queue.failures).toHaveLength(1);
    expect(queue.failures[0]).toMatchObject({ errorCode: "handler_failed", readCt: 3 });
    // The error detail passes through the redactor (invariant 12).
    expect(queue.failures[0]?.errorDetail).toContain("2567XXXXX456");
    expect(queue.failures[0]?.errorDetail).not.toContain("772 123");
    expect(queue.messages.filter((m) => m.type === "admin_alert")).toHaveLength(1);
    expect(queue.find("ingest", id)).toBeUndefined();
    expect(parsed().some((l) => l.event === "job_dead" && l.level === "error")).toBe(true);
  });

  it("Defer (returned or thrown) → re-sent with the delay at read_ct 0; never counts as a failure", async () => {
    for (const mode of ["return", "throw"] as const) {
      const { clock, queue, run } = setup([
        job(async () => {
          const d = new Defer({ untilMs: clock.now() + 3_600_500 });
          if (mode === "throw") throw d;
          return d;
        }),
      ]);
      const id = queue.put("ingest", "test.job", { ping_id: PING_ID }, { readCt: 2 });
      const r = await run();
      expect(r).toMatchObject({ deferred: 1, retried: 0, dead: 0 });
      expect(queue.find("ingest", id)).toBeUndefined();
      expect(queue.messages).toHaveLength(1);
      expect(queue.messages[0]).toMatchObject({ readCt: 0, vtMs: clock.now() + 3_601_000 });
      expect(queue.failures).toHaveLength(0);
    }
  });

  it("an invalid payload is dead at once (retrying won't fix it)", async () => {
    const { queue, run } = setup([job(async () => {})]);
    await queue.send("ingest", "test.job", { ping_id: "not-a-uuid", body: "hello" });
    expect((await run()).dead).toBe(1);
    expect(queue.failures[0]).toMatchObject({ errorCode: "invalid_payload", readCt: 1 });
  });

  it("an unknown job type is a handler failure: retried, not lost", async () => {
    const { queue, run } = setup([]);
    const id = await queue.send("ingest", "future.job", {});
    expect((await run()).retried).toBe(1);
    expect(queue.find("ingest", id)).toBeDefined();
  });

  it("admin_alert without a handler is parked at read_ct 0, never dead-lettered", async () => {
    const { clock, queue, run } = setup([]);
    queue.put("notify", "admin_alert", { failure_id: "f-1" }, { readCt: 5 });
    expect((await run()).parked).toBe(1);
    expect(queue.messages).toHaveLength(1);
    expect(queue.messages[0]).toMatchObject({ type: "admin_alert", readCt: 0, vtMs: clock.now() + PARK_S * 1000 });
    expect(queue.failures).toHaveLength(0);
  });

  it("stops taking work when less than 5 s remains before the deadline", async () => {
    const { clock, queue, run } = setup([job(async () => {})]);
    await queue.send("ingest", "test.job", { ping_id: PING_ID });
    expect(await run(clock.now() + 4_999)).toMatchObject({ processed: 0, stopped_by: "deadline" });
    expect(queue.messages[0]?.readCt).toBe(0);
    expect(await run(clock.now() + 60_000)).toMatchObject({ processed: 1, stopped_by: "empty" });
  });

  it(`stops after ${DRAIN_MAX_MESSAGES} messages even with no deadline`, async () => {
    const { queue, run } = setup([job(async () => {})]);
    for (let i = 0; i < DRAIN_MAX_MESSAGES + 50; i++) await queue.send("ingest", "test.job", { ping_id: PING_ID });
    expect(await run()).toMatchObject({ processed: DRAIN_MAX_MESSAGES, stopped_by: "max_messages" });
    expect(queue.messages).toHaveLength(50);
  });

  it("delivered twice (crash before delete) → one effect, through the natural key", async () => {
    const effects = new Set<string>();
    let runs = 0;
    const { clock, queue, run } = setup([
      job(async (p) => {
        runs += 1;
        effects.add((p as { ping_id: string }).ping_id); // natural key: a second run is a no-op
      }),
    ]);
    await queue.send("ingest", "test.job", { ping_id: PING_ID });
    const realDelete = queue.delete.bind(queue);
    queue.delete = async () => { throw new Error("process died before delete"); };
    await expect(run()).rejects.toThrow("process died");
    queue.delete = realDelete;
    clock.advance(120_000); // the visibility timeout expires
    expect((await run()).processed).toBe(1);
    expect(runs).toBe(2);
    expect(effects.size).toBe(1);
    expect(queue.messages).toHaveLength(0);
  });

  it("reads queues round-robin with notify first", async () => {
    const order: string[] = [];
    const { queue, run } = setup([
      defineJob({ type: "a", queue: "ingest", payload: z.object({}).strict(), handle: async () => void order.push("ingest") }),
      defineJob({ type: "b", queue: "notify", payload: z.object({}).strict(), handle: async () => void order.push("notify") }),
    ]);
    await queue.send("ingest", "a", {});
    await queue.send("notify", "b", {});
    await run();
    expect(order).toEqual(["notify", "ingest"]);
  });

  it("reads extract jobs one at a time, so a slow batch can't outlast its lease and run twice (B22)", async () => {
    const seen: string[] = [];
    let alsoLeased = -1;
    const t = setup([
      defineJob({
        type: "slow.read", queue: "extract", payload: z.object({ n: z.string() }).strict(),
        handle: async (p) => {
          seen.push((p as { n: string }).n);
          alsoLeased = Math.max(alsoLeased, t.queue.messages.filter((m) => m.readCt > 0).length - 1);
          t.clock.advance(40_000); // five of these are 200 s, past the 120 s lease
        },
      }),
    ]);
    for (const n of ["1", "2", "3", "4", "5"]) await t.queue.send("extract", "slow.read", { n });
    expect(await t.run()).toMatchObject({ processed: 5, stopped_by: "empty" });
    expect(seen).toEqual(["1", "2", "3", "4", "5"]);
    expect(alsoLeased).toBe(0);
  });

  it("logs counts and ids only, never payloads", async () => {
    const { queue, run, parsed } = setup([job(async () => { throw new Error("x"); })]);
    await queue.send("ingest", "test.job", { ping_id: PING_ID });
    await run();
    expect(JSON.stringify(parsed())).not.toContain(PING_ID);
  });
});
