// B25 step 9: who gets a report link, for which month, and what a refusal costs. In memory; the real roles, bucket
// policy and link expiry are in test/system/db/reports-route.test.ts.
import { randomUUID } from "node:crypto";
import { ErrorResponse, MonthlyReportResponse } from "@kitabo/contracts";
import { addDays, parseBusinessDate, type DateRange } from "@kitabo/domain";
import { describe, expect, it } from "vitest";
import type { MemberRole } from "../../../src/db.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import { reportRoutes } from "../../../src/system/reports/routes.ts";
import type { ReportFacts, ReportRow, ReportStore } from "../../../src/system/reports/store.ts";
import { localJwks, mint } from "../../auth-keys.ts";
import { fakeDb } from "../../fake-db.ts";
import { memoryLog, testApp } from "../../helpers.ts";
import { FRAMES } from "./fixtures.ts";

const BIZ = randomUUID();
const NOW = Date.parse("2026-12-20T22:30:00Z"); // already 21 December in Kampala

function setup(role: MemberRole | null, facts: ReportFacts = FRAMES.full_month.facts) {
  const rows = new Map<string, ReportRow>(), asked: DateRange[] = [], signed: [string, number][] = [];
  const store: ReportStore = {
    async facts(_b, range) { asked.push(range); return facts; },
    async begin(_b, _r, hash, figures) {
      if (!rows.has(hash)) rows.set(hash, { id: randomUUID(), status: "rendering", figures, storage_path: null, created_at: new Date(NOW), generated_at: null });
      return rows.get(hash)!;
    },
    async ready(b, id) {
      const [hash, row] = [...rows].find(([, r]) => r.id === id)!;
      rows.set(hash, { ...row, status: "ready", storage_path: `${b}/${id}.pdf`, generated_at: new Date(NOW) });
      return rows.get(hash)!;
    },
  };
  const { factory } = fakeDb({
    roles: role ? { [BIZ]: role } : {},
    reportUrl: async (path, s) => { signed.push([path, s]); return `http://storage.test/${path}?token=t`; },
  });
  const mem = memoryLog();
  const app = testApp({
    log: mem.log, jwks: localJwks,
    reports: reportRoutes({
      make: { store, files: new MemoryFileStore(), render: async () => new TextEncoder().encode("%PDF-1.7") },
      business: async () => ({ timezone: "Africa/Kampala" }), userDb: factory, rateLimitKeySecret: "k".repeat(32), now: () => NOW,
    }),
  });
  const ask = async (body: unknown = { month: "2026-11" }, biz = BIZ, headers: Record<string, string> = {}) =>
    app.request(`/v1/businesses/${biz}/reports/monthly`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { Authorization: `Bearer ${await mint()}`, "Content-Type": "application/json", ...headers } });
  return { app, ask, rows, asked, signed, mem };
}
const code = async (res: Response) => [res.status, ErrorResponse.parse(await res.json()).code];

describe("POST /v1/businesses/:businessId/reports/monthly", () => {
  it.each(["owner", "accountant"] as const)("gives the %s a 60 second link, and the same report again", async (role) => {
    const t = setup(role);
    const res = await t.ask();
    expect([res.status, res.headers.get("cache-control")]).toEqual([200, "private, no-store"]);
    const body = MonthlyReportResponse.parse(await res.json());
    expect(body).toMatchObject({ period: { start: "2026-11-01", end: "2026-11-30" }, url_expires_in_s: 60 });
    expect(t.signed).toEqual([[`${BIZ}/${body.id}.pdf`, 60]]);
    expect(MonthlyReportResponse.parse(await (await t.ask()).json()).id).toBe(body.id);
    expect(t.rows.size).toBe(1);
    expect(t.mem.lines.join()).not.toMatch(/token=|652,?000/); // no link and no figure in a log (SEC-14)
  });
  it("refuses staff and viewers, hides other shops, and needs a token; nothing is read", async () => {
    for (const role of ["staff", "sacco_viewer"] as const) {
      const t = setup(role);
      expect(await code(await t.ask())).toEqual([403, "forbidden"]);
      expect(t.asked).toEqual([]);
    }
    const t = setup("owner");
    expect(await code(await t.ask(undefined, randomUUID()))).toEqual([404, "not_found"]);
    expect(await code(await t.ask(undefined, BIZ, { Authorization: "" }))).toEqual([401, "unauthorized"]);
    expect(await code(await t.ask(undefined, BIZ, { Origin: "https://evil.test" }))).toEqual([403, "forbidden"]);
    expect(t.asked).toEqual([]);
  });
  it("takes a past or running month only, in the shop's own time", async () => {
    const t = setup("owner");
    for (const body of [{ month: "2027-01" }, { month: "2026-13" }, { month: "November" }, {}, { month: "2026-11", business_id: BIZ }, "nope"]) {
      expect(await code(await t.ask(body))).toEqual([400, "invalid_request"]);
    }
    expect(t.asked).toEqual([]);
    await t.ask({ month: "2026-12" });
    expect(t.asked).toEqual([{ start: parseBusinessDate("2026-12-01"), end: addDays(parseBusinessDate("2026-12-01"), 20) }]);
  });
  it("nothing confirmed: 404 no_records, no row and no link", async () => {
    const f = FRAMES.full_month.facts;
    const t = setup("owner", { ...f, period: { ...f.period, sums: [] } });
    expect(await code(await t.ask())).toEqual([404, "no_records"]);
    expect([t.rows.size, t.signed.length]).toEqual([0, 0]);
  });
  it("10 new PDFs an hour per shop; a report that exists still opens", async () => {
    const facts = { ...FRAMES.full_month.facts };
    const t = setup("owner", facts);
    for (let i = 0; i < 10; i++) {
      facts.shop = `Shop ${"x".repeat(i + 1)}`; // different content, so a different report
      expect((await t.ask()).status).toBe(200);
    }
    facts.shop = "One more";
    const res = await t.ask();
    expect([res.status, Number(res.headers.get("retry-after")) > 0]).toEqual([429, true]);
    facts.shop = "Shop x";
    expect((await t.ask()).status).toBe(200);
  });
});
