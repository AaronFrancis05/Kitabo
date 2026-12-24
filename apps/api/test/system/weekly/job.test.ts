// B24 steps 5–6 · the figures, the words and the weekly.summary job with a fake store that follows the SQL's
// rules (the SQL itself is pgTAP 120, the whole path is the api-db test).
import { describe, expect, it } from "vitest";
import { defaultRegistry, PARKABLE, WEEKLY_SUMMARY, type JobContext } from "../../../src/system/jobs/registry.ts";
import { isQuiet, weekLabel, weeklyFigures, weeklyMessage } from "../../../src/system/weekly/compose.ts";
import { makeWeeklySummaryJob, NO_RETRY_CODES, runWeekly } from "../../../src/system/weekly/job.ts";
import type { WeeklyBegin, WeeklyFacts, WeeklyFigures } from "../../../src/system/weekly/store.ts";
import { MemoryMessenger, MessengerError } from "../../../src/system/whatsapp/messenger.ts";
import { memoryLog } from "../../helpers.ts";

const BIZ = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WEEK = "2026-12-14";
const facts = (sums: [WeeklyFacts["sums"][number]["kind"], "in" | "out", string][], waiting = 0, waiting_total = "0"): WeeklyFacts =>
  ({ currency: "UGX", sums: sums.map(([kind, direction, total]) => ({ kind, direction, total })), waiting, waiting_total });
const NORMAL = facts([["sale", "in", "1120500"], ["stock_purchase", "out", "468500"], ["loan_in", "in", "5000000"], ["transfer", "out", "9"], ["transfer", "in", "9"]], 3, "143000");
const values = (f: WeeklyFacts, week = WEEK) => Object.fromEntries(weeklyMessage(week, weeklyFigures(f)).params.map((p) => [p.name, p.text]));

describe("the words (D4, D15)", () => {
  it("a normal week; loans and transfers are left out", () => {
    expect(values(NORMAL)).toEqual({
      week: "14 Dec to 20 Dec", result: "You earned UGX 652,000", in: "UGX 1,120,500", out: "UGX 468,500",
      waiting: "3 items still need your answer (UGX 143,000)",
    });
  });
  it("a loss week, with one item waiting", () => {
    expect(values(facts([["sale", "in", "19000"], ["expense", "out", "100000"]], 1, "80000"))).toMatchObject({
      result: "Your costs were more than your sales: UGX 81,000", waiting: "1 item still needs your answer (UGX 80,000)",
    });
  });
  it("nothing waiting, only waiting, break-even, and more refunds than sales", () => {
    expect(values(facts([["sale", "in", "5"]])).waiting).toBe("Nothing needs your answer");
    expect(values(facts([], 2, "10"))).toMatchObject({ result: "No sales or costs confirmed", in: "UGX 0", out: "UGX 0" });
    expect(values(facts([["loan_in", "in", "10"]])).result).toBe("No sales or costs confirmed");
    expect(values(facts([["sale", "in", "5"], ["fee", "out", "5"]])).result).toBe("The same amount came in and went out");
    expect(values(facts([["sale", "out", "20000"]]))).toMatchObject({ in: "-UGX 20,000", result: "Your costs were more than your sales: UGX 20,000" });
  });
  it("amounts above 2^53 stay exact", () => expect(values(facts([["sale", "in", "9007199254740993"]])).in).toBe("UGX 9,007,199,254,740,993"));
  it("weeks across a month and a year", () => {
    expect(weekLabel("2026-12-28")).toBe("28 Dec to 3 Jan");
    expect(weekLabel("2026-08-31")).toBe("31 Aug to 6 Sep");
    expect(() => weekLabel("2026-13-01")).toThrow();
  });
  it("quiet means no row at all, confirmed or waiting (D2)", () => {
    expect(isQuiet(facts([]))).toBe(true);
    expect(isQuiet(facts([], 1, "5"))).toBe(false);
    expect(isQuiet(facts([["transfer", "in", "5"]]))).toBe(false);
  });
});

/** One summary row, moved as weekly_begin / finish / close move it. */
function fake(f: WeeklyFacts | null, gate: string | null = null) {
  const row = { status: "queued", detail: null as string | null, figures: null as WeeklyFigures | null };
  let current = f;
  const store = {
    async facts() { return current; },
    async begin(_b: string, _w: string, figures: WeeklyFigures): Promise<WeeklyBegin> {
      if (row.status === "sent") return { action: "already_sent" };
      if (row.status !== "queued") return { action: "skip", reason: row.detail ?? row.status };
      if (gate !== null) { row.status = "skipped"; row.detail = gate; return { action: "skip", reason: gate }; }
      row.figures ??= figures;
      return { action: "send", wa_user_id: "UG.owner", figures: row.figures };
    },
    async finish() { if (row.status !== "queued") return false; row.status = "sent"; return true; },
    async closeQuiet() { row.status = "skipped"; row.detail = "quiet"; return true; },
    async closeFailed(_b: string, _w: string, code: string) { row.status = "failed"; row.detail = code; return true; },
  };
  return { store, row, setFacts: (x: WeeklyFacts) => { current = x; } };
}
const failing = (err: Error) => { let calls = 0; return { get calls() { return calls; }, async sendTemplate(): Promise<never> { calls++; throw err; } }; };

describe("weekly.summary", () => {
  it("sends one template to the owner; a rerun sends nothing", async () => {
    const { store, row } = fake(NORMAL);
    const messenger = new MemoryMessenger();
    const mem = memoryLog();
    expect(await runWeekly({ store, messenger }, BIZ, WEEK, mem.log)).toBe("sent");
    expect(await runWeekly({ store, messenger }, BIZ, WEEK, mem.log)).toBe("already_sent");
    expect(messenger.sent.map((s) => [s.to, s.template?.name])).toEqual([["UG.owner", "weekly_summary_v1"]]);
    expect(row.status).toBe("sent");
    expect(mem.lines.join("\n")).not.toMatch(/652|1,?120,?500|143,?000/); // SEC-14: no figure in a log
  });

  it("a quiet week, and no row at all, send nothing", async () => {
    const messenger = new MemoryMessenger();
    const quiet = fake(facts([]));
    expect(await runWeekly({ store: quiet.store, messenger }, BIZ, WEEK, memoryLog().log)).toBe("quiet");
    expect(quiet.row).toMatchObject({ status: "skipped", detail: "quiet" });
    expect(await runWeekly({ store: fake(null).store, messenger }, BIZ, WEEK, memoryLog().log)).toBe("missing");
    expect(messenger.sent).toHaveLength(0);
  });

  it.each(["off", "late", "no_opt_in", "no_link"])("the database says %s: nothing is sent", async (reason) => {
    const messenger = new MemoryMessenger();
    const { store, row } = fake(NORMAL, reason);
    expect(await runWeekly({ store, messenger }, BIZ, WEEK, memoryLog().log)).toBe("skipped");
    expect(row).toMatchObject({ status: "skipped", detail: reason });
    expect(messenger.sent).toHaveLength(0);
  });

  it.each([...NO_RETRY_CODES])("Meta code %s: failed with the code, one error log, no throw, no second try (D10)", async (code) => {
    const { store, row } = fake(NORMAL);
    const messenger = failing(new MessengerError(400, code, "why"));
    const mem = memoryLog();
    expect(await runWeekly({ store, messenger }, BIZ, WEEK, mem.log)).toBe("failed");
    expect(row).toMatchObject({ status: "failed", detail: code });
    expect(mem.parsed().filter((l) => (l as { level?: string }).level === "error")).toHaveLength(1);
    expect(await runWeekly({ store, messenger }, BIZ, WEEK, mem.log)).toBe("skipped");
    expect(messenger.calls).toBe(1);
  });

  it.each([["a network failure", new MessengerError(0, null)], ["a 5xx", new MessengerError(503, "2")], ["a rate limit", new MessengerError(429, "130429")], ["our own bug", new Error("x")]])(
    "%s throws, so the job retries with the stored figures", async (_name, err) => {
      const { store, row, setFacts } = fake(NORMAL);
      await expect(runWeekly({ store, messenger: failing(err) }, BIZ, WEEK, memoryLog().log)).rejects.toBe(err);
      expect(row.status).toBe("queued");
      setFacts(facts([["sale", "in", "1"]])); // an answer arrived between the two tries
      const messenger = new MemoryMessenger();
      expect(await runWeekly({ store, messenger }, BIZ, WEEK, memoryLog().log)).toBe("sent");
      expect(messenger.sent[0]?.template?.params.find((p) => p.name === "result")?.text).toBe("You earned UGX 652,000");
    });
});

describe("the registry", () => {
  it("parks weekly.summary without WhatsApp settings, and takes the handler with them", () => {
    expect(PARKABLE.has(WEEKLY_SUMMARY)).toBe(true);
    const parked = defaultRegistry().get(WEEKLY_SUMMARY);
    expect(parked?.queue).toBe("scheduled");
    expect(parked?.handle).toBeUndefined();
    const job = makeWeeklySummaryJob({ store: fake(NORMAL).store, messenger: new MemoryMessenger() });
    expect(defaultRegistry({ weekly: job }).get(WEEKLY_SUMMARY)).toBe(job);
    expect(() => defaultRegistry({ weekly: { ...job, queue: "notify" } })).toThrow("weekly.summary");
  });
  it("the payload is a shop id and a date, nothing else, and the handler runs it", async () => {
    const messenger = new MemoryMessenger();
    const job = makeWeeklySummaryJob({ store: fake(NORMAL).store, messenger });
    const ok = { business_id: BIZ, week_start: WEEK };
    expect(job.payload.safeParse(ok).success).toBe(true);
    for (const bad of [{ ...ok, wa_user_id: "UG.x" }, { ...ok, week_start: "2026-02-30" }, { week_start: WEEK }]) expect(job.payload.safeParse(bad).success).toBe(false);
    await job.handle!(ok, { log: memoryLog().log } as JobContext);
    expect(messenger.sent).toHaveLength(1);
  });
});
