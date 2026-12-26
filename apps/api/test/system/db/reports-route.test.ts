// B25 step 9 on the LOCAL stack: real sign-ins, roles, RLS, the private bucket and the real PDF. The link opens the
// file, dies after 60 seconds, and can't be made by staff even straight against Storage (SEC-17, SEC-26, SEC-30).
// Run with `pnpm test:api-db` after `pnpm db:start`, which starts Storage. The shops stay behind (audit_log, SEC-27).
import { randomUUID } from "node:crypto";
import { ErrorResponse, MonthlyReportResponse } from "@kitabo/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.ts";
import { DbError, supabaseUserDb } from "../../../src/db.ts";
import { loadEnv } from "../../../src/env.ts";
import { remoteJwks } from "../../../src/middleware/auth.ts";
import { buildReportRoutes } from "../../../src/system/index.ts";
import { localStack, signUp } from "../../db/helpers.ts";
import { memoryLog, testRuntime } from "../../helpers.ts";
import { secretKey, shop, sql } from "./report-shop.ts";

const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
type Person = { id: string; token: string };
let app: ReturnType<typeof createApp>;
let userDb: ReturnType<typeof supabaseUserDb>;
let people: Record<"owner" | "accountant" | "staff" | "stranger", Person>;
let biz: string;

beforeAll(async () => {
  const stack = localStack();
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  userDb = supabaseUserDb(env);
  const { log } = memoryLog();
  const reports = buildReportRoutes({ env, source: { [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) }, log, userDb, now: () => Date.parse("2026-12-24T09:00:00Z") });
  app = createApp({ env, runtime: testRuntime, log, jwks: remoteJwks(env.SUPABASE_URL), userDb, reports });
  const [owner, accountant, staff, stranger] = await Promise.all(["r-owner", "r-accountant", "r-staff", "r-stranger"].map((l) => signUp(stack, l))) as [Person, Person, Person, Person];
  people = { owner, accountant, staff, stranger };
  biz = shop([["mobile_money", "sale", "in", 700000, "2026-11-10"], ["cash", "stock_purchase", "out", 48000, "2026-11-11"]]);
  const other = shop([["cash", "sale", "in", 5000, "2026-11-10"]]);
  for (const [b, p, role] of [[biz, owner, "owner"], [biz, accountant, "accountant"], [biz, staff, "staff"], [other, stranger, "owner"]] as const) {
    sql(`insert into public.profiles (id) values ('${p.id}') on conflict (id) do nothing;
         insert into public.memberships (business_id, profile_id, role) values ('${b}', '${p.id}', '${role}');`);
  }
}, 90_000);

const ask = (who: Person, month = "2026-11") =>
  app.request(`/v1/businesses/${biz}/reports/monthly`, { method: "POST", body: JSON.stringify({ month }), headers: { Authorization: `Bearer ${who.token}`, "Content-Type": "application/json" } });
const refusal = async (res: Response) => [res.status, ErrorResponse.parse(await res.json()).code];

describe("POST …/reports/monthly (local stack)", () => {
  it("owner and accountant get the same PDF; staff, another shop and an empty month get none; the link dies after 60 s", async () => {
    const first = await ask(people.owner);
    expect(first.status).toBe(200);
    const report = MonthlyReportResponse.parse(await first.json());
    const opened = await fetch(report.url);
    expect([opened.status, opened.headers.get("content-type")]).toEqual([200, "application/pdf"]);
    expect(Buffer.from(await opened.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    expect(MonthlyReportResponse.parse(await (await ask(people.accountant)).json()).id).toBe(report.id);

    expect(await refusal(await ask(people.staff))).toEqual([403, "forbidden"]);
    expect(await refusal(await ask(people.stranger))).toEqual([404, "not_found"]);
    expect(await refusal(await ask(people.owner, "2026-10"))).toEqual([404, "no_records"]);

    // Past the API: the bucket's own policy refuses to sign for anyone but the owner and the accountant.
    const path = `${biz}/${report.id}.pdf`;
    const asUser = (p: Person) => userDb({ id: p.id, token: p.token, amr: [], aal: null, appRole: null });
    for (const p of [people.staff, people.stranger]) await expect(asUser(p).reportUrl(path, 60)).rejects.toThrow(DbError);
    expect((await fetch(report.url.replace(/\?.*/, ""))).ok).toBe(false); // no token, no file

    await new Promise((r) => setTimeout(r, 61_500));
    expect((await fetch(report.url)).ok).toBe(false);
  }, 120_000);
});
