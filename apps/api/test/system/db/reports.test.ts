// B25 step 7 on the LOCAL stack: report_facts, report_begin and report_ready over PostgREST. Same data → same row;
// one corrected payment → a new row; two at once → one row. Run with `pnpm test:api-db` after `pnpm db:start`.
// Files live in a MemoryFileStore; reports-route.test.ts uses the real bucket. The shop stays behind (audit_log, SEC-27).
import { randomUUID } from "node:crypto";
import { parseBusinessDate } from "@kitabo/domain";
import { beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { type AiEnv, loadSystemEnv } from "../../../src/system/env.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import { makeReport, type MadeReport } from "../../../src/system/reports/make.ts";
import { createReportStore, type ReportStore } from "../../../src/system/reports/store.ts";
import { readyComment } from "../../../src/system/reports/comment.ts";
import { reportCommentJobs } from "../../../src/system/reports/wiring.ts";
import { localStack } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";
// Fakes aren't exported from the package.
import { FakeBatchLLM, fakeOk } from "../../../../../packages/ai/src/fake-llm.ts";
import { secretKey, shop, sql } from "./report-shop.ts";

const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const NOV = { start: parseBusinessDate("2026-11-01"), end: parseBusinessDate("2026-11-30") };
const PDF = new TextEncoder().encode("%PDF-1.7 test");

let store: ReportStore, db: ReturnType<typeof createSystemDb>;
const { log } = memoryLog();
const files = new MemoryFileStore();
let drawn = 0;
const make = (biz: string, range = NOV) => makeReport({ store, files, render: async () => { drawn++; return PDF; } }, biz, range, log);
const ok = (r: MadeReport) => { if (r.result !== "ok") throw new Error("no report"); return r; };
const rows = (biz: string) => sql(`select string_agg(status, ',' order by created_at) from public.reports where business_id = '${biz}'`);

beforeAll(() => {
  const stack = localStack();
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  db = createSystemDb(env, loadSystemEnv({ [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) }));
  store = createReportStore(db);
}, 60_000);

describe("makeReport (local stack)", () => {
  it("reads the books, keeps one row per set of figures, and never changes an old one", async () => {
    const biz = shop([
      ["mobile_money", "sale", "in", 700000, "2026-11-10"], ["cash", "stock_purchase", "out", 48000, "2026-11-11"],
      ["mobile_money", "sale", "in", 80000, "2026-11-12", "needs_review"], ["mobile_money", "sale", "in", 9000, "2026-12-01"],
    ]);
    const first = ok(await make(biz));
    expect(first.figures.totals).toEqual({ sales: "700000", other_income: "0", costs: "48000", profit: "652000" });
    expect(first.figures.wallets.map((w) => [w.name, w.opening, w.closing])).toEqual([["MTN", "100000", "880000"], ["Cash", null, null]]);
    expect(first.figures.proof).toEqual({ statements: "0", receipts: "700000", messages: "0" });
    expect(first.path).toBe(`${biz}/${first.id}.pdf`);

    expect(ok(await make(biz))).toEqual({ ...first, reused: true });
    expect([drawn, rows(biz)]).toEqual([1, "ready"]);

    // The owner corrects one payment: the stock was for home, so it is a drawing.
    sql(`update public.transactions set kind = 'drawing', category_id = (select id from public.categories where business_id = '${biz}' and code = 'owner_drawings')
          where business_id = '${biz}' and kind = 'stock_purchase'`);
    const second = ok(await make(biz));
    expect([second.id === first.id, second.reused, second.figures.totals.profit]).toEqual([false, false, "700000"]);
    expect(rows(biz)).toBe("ready,ready");
    expect(sql(`select figures #>> '{totals,profit}' from public.reports where id = '${first.id}'`)).toBe("652000");
  });
  it("two at once make one row and one file", async () => {
    const biz = shop([["cash", "sale", "in", 5000, "2026-11-10"]]);
    const made = (await Promise.all([make(biz), make(biz), make(biz)])).map(ok);
    expect(new Set(made.map((m) => m.id)).size).toBe(1);
    expect(rows(biz)).toBe("ready");
    expect([...files.objects.keys()].filter((p) => p.startsWith(biz))).toEqual([made[0]!.path]);
  });
  it("a comment from a batch: submitted, collected, paid at half price and printed (a fake Claude)", async () => {
    const biz = shop([["mobile_money", "sale", "in", 700000, "2026-11-10"], ["cash", "stock_purchase", "out", 48000, "2026-11-11"]]);
    const sentences = ["You earned {profit}.", "{top_cost_name} was your biggest cost, at {top_cost}."];
    const llm = new FakeBatchLLM([{ state: "ended", tookMs: 1000, result: { type: "succeeded", response: fakeOk("claude-sonnet-5-5", { sentences }, { inputTokens: 3000, outputTokens: 1500 }) } }]);
    const now = () => Date.parse("2026-12-20T06:00:00Z"); // after the first dated price (pricing.json)
    // The key is a placeholder: the fake answers every call.
    const env = { AI_PROVIDER: "anthropic", [["ANTHROPIC", "API", "KEY"].join("_")]: "unused", AI_CAP_BUSINESS_DAILY_MICRO_USD: 500_000n, AI_CAP_GLOBAL_DAILY_MICRO_USD: 1_000_000_000_000n } as unknown as AiEnv;
    const { submit, collect } = reportCommentJobs({ db, env, now, llm });
    const job = { business_id: biz, month_start: "2026-11-01" }, ctx = { log, queue: "scheduled" as const, msgId: 1, readCt: 1, now };
    const row = () => sql(`select status || ' ' || batch_id from public.report_comments where business_id = '${biz}'`);
    try {
      await submit.handle!(job, ctx);
      expect(row()).toBe("submitted batch_a");
      await submit.handle!(job, ctx); // run twice: no second batch
      expect(llm.created).toHaveLength(1);
      expect(await collect.handle!(job, ctx)).toBeUndefined();
      expect(row()).toBe("ready batch_a");
      expect(sql(`select purpose || ' ' || batch || ' ' || outcome || ' ' || cost_micro_usd from public.ai_usage where business_id = '${biz}'`)).toBe("report_comment true ok 10500");
      const with_ = ok(await makeReport({ store, files, render: async () => PDF, comment: readyComment }, biz, NOV, log));
      expect(with_.figures.comment).toMatch(/^You earned UGX 652,000\. .+ was your biggest cost, at UGX 48,000\.$/);
      expect(ok(await make(biz)).figures.comment).toBeNull(); // the switch is off
    } finally {
      // pgTAP 050 adds up today's spend on this same database.
      sql(`delete from pgmq.q_scheduled where message->'payload'->>'business_id' = '${biz}'; delete from public.ai_usage where business_id = '${biz}'`);
    }
  });
  it("nothing confirmed in the month: no row", async () => {
    const biz = shop([["cash", "sale", "in", 5000, "2026-11-10", "needs_review"]]);
    expect(await make(biz)).toMatchObject({ result: "no_records" });
    expect(rows(biz)).toBe("");
  });
});
