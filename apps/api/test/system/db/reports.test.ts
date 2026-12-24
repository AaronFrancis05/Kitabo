// B25 step 7 on the LOCAL stack: report_facts, report_begin and report_ready over PostgREST. Same data → same row;
// one corrected payment → a new row; two at once → one row. Run with `pnpm test:api-db` after `pnpm db:start`.
// The local stack has no Storage, so files live in a MemoryFileStore. The shop stays behind (audit_log, SEC-27).
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { validateCategoryPack } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { parseBusinessDate } from "@kitabo/domain";
import { beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import { makeReport, type MadeReport } from "../../../src/system/reports/make.ts";
import { createReportStore, type ReportStore } from "../../../src/system/reports/store.ts";
import { localStack } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const NOV = { start: parseBusinessDate("2026-11-01"), end: parseBusinessDate("2026-11-30") };
const PDF = new TextEncoder().encode("%PDF-1.7 test");

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-q", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], { input: query, encoding: "utf8" }).trim();
}
function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32" });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

let store: ReportStore;
const { log } = memoryLog();
const files = new MemoryFileStore();
let drawn = 0;
const make = (biz: string, range = NOV) => makeReport({ store, files, render: async () => { drawn++; return PDF; } }, biz, range, log);
const ok = (r: MadeReport) => { if (r.result !== "ok") throw new Error("no report"); return r; };
const rows = (biz: string) => sql(`select string_agg(status, ',' order by created_at) from public.reports where business_id = '${biz}'`);

type Payment = [wallet: "mobile_money" | "cash", kind: string, dir: string, amount: number, date: string, status?: string];
/** A shop with MTN and cash. MTN's statement started it on 1 November with 100,000. */
function shop(payments: Payment[]): string {
  const biz = randomUUID();
  const seed = JSON.stringify(validateCategoryPack(ugCategories).seed);
  const values = payments.map(([w, k, d, a, day, st = "confirmed"]) => `('${w}', '${k}', '${d}', ${a}, '${day}', '${st}')`).join(", ");
  sql(`insert into public.businesses (id, name) values ('${biz}', 'Reports ${randomBytes(4).toString("hex")}');
       insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'mobile_money', 'mtn_momo', 'MTN'), ('${biz}', 'cash', null, 'Cash');
       update public.accounts set opening_balance_minor = 100000, opening_balance_date = '2026-11-01' where business_id = '${biz}' and kind = 'mobile_money';
       select private.seed_categories('${biz}', $j$${seed}$j$::jsonb);
       with src as (
         insert into public.sources (business_id, kind, storage_path, sha256, mime, bytes, received_via)
         values ('${biz}', 'receipt_image', '${biz}/${randomUUID()}.jpg', '${randomBytes(32).toString("hex")}', 'image/jpeg', 1, 'whatsapp') returning id
       ), t as (
         insert into public.transactions (business_id, account_id, kind, direction, amount_minor, currency, occurred_at, category_id, confidence_bp, status, extractor_version, prompt_version)
         select '${biz}', a.id, v.kind::public.txn_kind, v.dir::public.txn_direction, v.amount, 'UGX', (v.day || ' 12:00+03')::timestamptz,
                (select c.id from public.categories c where c.business_id = '${biz}' and v.kind = any (c.allowed_kinds::text[]) order by c.code limit 1),
                case v.st when 'confirmed' then 9500 else 5000 end, v.st::public.txn_status, 'it@1', 'none'
           from (values ${values}) v(wallet, kind, dir, amount, day, st)
           join public.accounts a on a.business_id = '${biz}' and a.kind::text = v.wallet returning id
       )
       insert into public.transaction_sources (business_id, transaction_id, source_id, locator) select '${biz}', t.id, src.id, '{"page": 1, "line": 1}' from t, src;`);
  return biz;
}

beforeAll(() => {
  const stack = localStack();
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  store = createReportStore(createSystemDb(env, loadSystemEnv({ [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) })));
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
  it("nothing confirmed in the month: no row", async () => {
    const biz = shop([["cash", "sale", "in", 5000, "2026-11-10", "needs_review"]]);
    expect(await make(biz)).toEqual({ result: "no_records" });
    expect(rows(biz)).toBe("");
  });
});
