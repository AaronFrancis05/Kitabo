// B25 step 7: one row and one file per set of figures, whatever fails or runs twice (flows §15). In memory;
// apps/api/test/system/db/reports.test.ts runs the same on the real functions.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createLogger } from "../../../src/log.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import { makeReport, type MakeDeps } from "../../../src/system/reports/make.ts";
import type { ReportFacts, ReportRow, ReportStore } from "../../../src/system/reports/store.ts";
import { FRAMES } from "./fixtures.ts";

const BIZ = randomUUID();
const NOV = FRAMES.full_month.range;
const PDF = new TextEncoder().encode("%PDF-1.7 test");
const lines: string[] = [];
const log = createLogger({ sink: (l) => lines.push(l) });

class FakeStore implements ReportStore {
  readonly rows = new Map<string, ReportRow>();
  current: ReportFacts | null = FRAMES.full_month.facts;
  async facts() { return this.current; }
  async begin(_b: string, _r: unknown, hash: string, figures: ReportRow["figures"]) {
    if (!this.rows.has(hash)) this.rows.set(hash, { id: randomUUID(), status: "rendering", figures, storage_path: null, created_at: new Date("2026-12-01T06:00:00Z"), generated_at: null });
    return this.rows.get(hash)!;
  }
  async ready(businessId: string, id: string) {
    const [hash, row] = [...this.rows].find(([, r]) => r.id === id)!;
    const next = row.status === "ready" ? row : { ...row, status: "ready" as const, storage_path: `${businessId}/${id}.pdf`, generated_at: new Date("2026-12-01T06:00:01Z") };
    this.rows.set(hash, next);
    return next;
  }
}
function setup(patch: Partial<MakeDeps> = {}) {
  const store = new FakeStore(), files = new MemoryFileStore();
  const drawn: Date[] = [];
  const deps: MakeDeps = { store, files, render: async (_f, made) => { drawn.push(made); return PDF; }, ...patch };
  return { store, files, drawn, make: () => makeReport(deps, BIZ, NOV, log) };
}

describe("makeReport", () => {
  it("same figures: the same row and file, drawn once", async () => {
    const t = setup();
    const [a, b] = [await t.make(), await t.make()];
    expect(a).toMatchObject({ result: "ok", reused: false });
    expect(b).toEqual({ ...a, reused: true });
    expect([t.drawn.length, t.store.rows.size, [...t.files.objects.keys()]]).toEqual([1, 1, [a.result === "ok" && a.path]]);
  });
  it("a corrected payment: a new row and file, and the old one stays", async () => {
    const t = setup();
    await t.make();
    t.store.current = { ...FRAMES.full_month.facts, shop: "Sample Shop Ltd" };
    expect(await t.make()).toMatchObject({ reused: false, figures: { shop: "Sample Shop Ltd" } });
    expect([t.store.rows.size, t.files.objects.size]).toEqual([2, 2]);
  });
  it("two at once: one row, one file, both served", async () => {
    const t = setup();
    const [a, b] = await Promise.all([t.make(), t.make()]);
    expect(a).toEqual(b);
    expect([t.store.rows.size, t.files.objects.size]).toEqual([1, 1]);
  });
  it("a crash after the upload: the retry accepts the stored file and finishes the row", async () => {
    const t = setup();
    const ready = t.store.ready.bind(t.store);
    t.store.ready = async () => { throw new Error("connection lost"); };
    await expect(t.make()).rejects.toThrow("connection lost");
    t.store.ready = ready;
    expect(await t.make()).toMatchObject({ result: "ok", reused: false });
    expect([t.store.rows.size, t.files.objects.size]).toEqual([1, 1]);
    expect(t.drawn[0]).toEqual(t.drawn[1]); // the same "made on", so the same page
  });
  it("a failed upload, or something else at the path, is never served as ready", async () => {
    for (const there of [null, new TextEncoder().encode("<html>")]) {
      const files = new MemoryFileStore();
      files.put = async () => { throw new Error("upload failed"); };
      files.get = async () => { if (!there) throw new Error("not found"); return there; };
      const t = setup({ files });
      await expect(t.make()).rejects.toThrow("upload failed");
      expect([...t.store.rows.values()][0]!.status).toBe("rendering");
    }
  });
  it("nothing confirmed: no row and no file, even with items waiting", async () => {
    const t = setup();
    t.store.current = { ...FRAMES.full_month.facts, period: { ...FRAMES.full_month.facts.period, sums: [], waiting: 3 } };
    expect(await t.make()).toMatchObject({ result: "no_records", period: { waiting: 3 } });
    expect([t.store.rows.size, t.files.objects.size]).toEqual([0, 0]);
    t.store.current = null;
    await expect(t.make()).rejects.toThrow("unknown business");
  });
  it("logs ids and the month, never the shop or a figure (invariant 12)", async () => {
    lines.length = 0;
    await setup().make();
    expect(lines.join()).toContain('"month":"2026-11"');
    expect(lines.join()).not.toMatch(/Sample Shop|2771500/);
  });
});
