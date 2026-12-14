import { describe, expect, it } from "vitest";
import { MemoryQueue, PgmqQueue, QueueError } from "../../src/system/jobs/queue.ts";
import { createRegistry, defaultRegistry, pingJob } from "../../src/system/jobs/registry.ts";
import type { SupabaseClient } from "@supabase/supabase-js";

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => void (t += ms) };
}

describe("MemoryQueue (mirrors the SQL job_* semantics)", () => {
  it("hides a read message for vt and counts reads", async () => {
    const c = clock();
    const q = new MemoryQueue(c.now);
    const id = await q.send("ingest", "system.ping", { ping_id: "x" });
    expect((await q.read("ingest", 30, 5)).map((m) => [m.msgId, m.readCt])).toEqual([[id, 1]]);
    expect(await q.read("ingest", 30, 5)).toEqual([]);
    c.advance(30_000);
    expect((await q.read("ingest", 30, 5))[0]?.readCt).toBe(2);
  });

  it("honours a send delay and qty", async () => {
    const c = clock();
    const q = new MemoryQueue(c.now);
    await q.send("ingest", "a", {}, 10);
    await q.send("ingest", "b", {});
    await q.send("ingest", "c", {});
    expect((await q.read("ingest", 30, 1)).map((m) => m.type)).toEqual(["b"]);
  });

  it("dead-letters once: one failure, one admin alert, archived", async () => {
    const q = new MemoryQueue(clock().now);
    const id = await q.send("ingest", "system.ping", {});
    const f1 = await q.deadLetter("ingest", id, "handler_failed", "x".repeat(600));
    const f2 = await q.deadLetter("ingest", id, "handler_failed", "again");
    expect(f2).toBe(f1);
    expect(q.failures).toHaveLength(1);
    expect(q.failures[0]?.errorDetail).toHaveLength(500);
    expect(q.messages.filter((m) => m.type === "admin_alert")).toHaveLength(1);
    expect(q.find("ingest", id)).toBeUndefined();
  });

  it("raises no alert for a dead admin_alert", async () => {
    const q = new MemoryQueue(clock().now);
    const id = await q.send("notify", "admin_alert", { failure_id: "f" });
    await q.deadLetter("notify", id, "handler_failed", null);
    expect(q.messages).toHaveLength(0);
  });

  it("defer re-sends with read_ct 0 and the delay, and deletes the original", async () => {
    const c = clock();
    const q = new MemoryQueue(c.now);
    const id = q.put("ingest", "system.ping", { n: 1 }, { readCt: 2 });
    const next = await q.defer("ingest", id, 600);
    expect(next).not.toBe(id);
    expect(q.find("ingest", id)).toBeUndefined();
    expect(q.find("ingest", next as number)).toMatchObject({ readCt: 0, vtMs: c.now() + 600_000, payload: { n: 1 } });
    expect(await q.defer("ingest", id, 600)).toBeNull();
  });
});

describe("PgmqQueue", () => {
  function fakeDb(result: { data: unknown; error: { code?: string; message: string } | null }) {
    const calls: [string, unknown][] = [];
    const db = { rpc: async (fn: string, args: unknown) => (calls.push([fn, args]), result) } as unknown as SupabaseClient;
    return { db, calls };
  }

  it("calls the public job_* wrappers with p_ arguments", async () => {
    const { db, calls } = fakeDb({ data: [{ msg_id: 7, read_ct: 1, job_type: "system.ping", payload: { a: 1 } }], error: null });
    const msgs = await new PgmqQueue(db).read("extract", 120, 5);
    expect(calls).toEqual([["job_read", { p_queue: "extract", p_vt: 120, p_qty: 5 }]]);
    expect(msgs).toEqual([{ queue: "extract", msgId: 7, readCt: 1, type: "system.ping", payload: { a: 1 } }]);
  });

  it("throws QueueError with the SQL code only, never the message", async () => {
    const { db } = fakeDb({ data: null, error: { code: "42501", message: "permission denied for 2567XXXXX123" } });
    const err = await new PgmqQueue(db).delete("ingest", 1).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QueueError);
    expect((err as QueueError).pgCode).toBe("42501");
    expect(String(err)).not.toContain("permission denied");
  });
});

describe("registry", () => {
  it("has the ping and admin_alert types; admin_alert has no handler yet (B18)", () => {
    const r = defaultRegistry();
    expect(r.get("system.ping")?.handle).toBeTypeOf("function");
    expect(r.get("admin_alert")?.handle).toBeUndefined();
  });

  it("refuses duplicate types", () => {
    expect(() => createRegistry([pingJob, pingJob])).toThrow(/duplicate/);
  });

  it("payload schemas are strict: ids only, no extra fields", () => {
    const ok = { ping_id: "3f0b7a52-6c1e-4d2b-9a8f-0c1d2e3f4a5b" };
    expect(pingJob.payload.safeParse(ok).success).toBe(true);
    expect(pingJob.payload.safeParse({ ...ok, body: "hello" }).success).toBe(false);
    expect(pingJob.payload.safeParse({ ping_id: "nope" }).success).toBe(false);
  });
});
