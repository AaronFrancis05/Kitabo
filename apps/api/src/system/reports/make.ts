// B25 · Makes one shop's report for a month, or finds the one these figures already have (ADR-0051 §1, flows §15).
//   facts [read] → figures → hash → report_begin [tx] → if not ready: render, upload [network], report_ready [tx]
// Safe to run twice and by two callers at once: the row is unique per hash and the file is named after the row.
import type { DateRange } from "@kitabo/domain";
import type { Logger } from "../../log.ts";
import { type FileStore, sourcePath } from "../files/file-store.ts";
import { inputsHash, reportFigures, type ReportFigures } from "./figures.ts";
import { LAYOUT_VERSION } from "./layout.ts";
import type { PeriodFacts, ReportFacts, ReportStore } from "./store.ts";

export interface MakeDeps {
  store: ReportStore;
  /** The private `reports` bucket. */
  files: FileStore;
  /** `made`: when the row was made, so a retry draws the same page. */
  render(figures: ReportFigures, made: Date): Promise<Uint8Array>;
  /** Runs before a new PDF is drawn, never for one that exists. Throws to refuse it (the API's hourly limit). */
  beforeNew?(businessId: string): Promise<void>;
  /** The month's AI comment, or null. Absent while REPORT_COMMENT_ENABLED is off: then no report has one. */
  comment?(facts: ReportFacts, figures: ReportFigures): string | null;
}

export type MadeReport =
  | { result: "ok"; id: string; path: string; figures: ReportFigures; generatedAt: Date; reused: boolean }
  /** Nothing is confirmed in the period: there is no report to give. `period` says what is waiting. */
  | { result: "no_records"; period: PeriodFacts };

const isPdf = (b: Uint8Array) => Buffer.from(b.subarray(0, 5)).toString("latin1") === "%PDF-";

export async function makeReport(deps: MakeDeps, businessId: string, range: DateRange, log: Logger): Promise<MadeReport> {
  const facts = await deps.store.facts(businessId, range);
  if (facts === null) throw new Error("report: unknown business"); // the caller has checked the shop, so this is a fault
  if (facts.period.sums.length === 0) return { result: "no_records", period: facts.period };

  const plain = reportFigures(facts, range, null);
  const figures = { ...plain, comment: deps.comment?.(facts, plain) ?? null };
  let row = await deps.store.begin(businessId, range, inputsHash(figures, LAYOUT_VERSION), figures, LAYOUT_VERSION);
  const reused = row.status === "ready";
  if (!reused) {
    await deps.beforeNew?.(businessId);
    const path = sourcePath(businessId, "pdf", row.id);
    // Drawn from the stored figures, never from the ones just worked out.
    const bytes = await deps.render(row.figures, row.created_at);
    try {
      await deps.files.put(path, bytes, "application/pdf");
    } catch (e) {
      // A run that stopped after its upload, or one at the same moment, stored this same report.
      const there = await deps.files.get(path).catch(() => null);
      if (there === null || !isPdf(there)) throw e;
    }
    row = await deps.store.ready(businessId, row.id);
  }
  log.info("report_made", { business_id: businessId, report_id: row.id, month: range.start.slice(0, 7), reused });
  return { result: "ok", id: row.id, path: row.storage_path!, figures: row.figures, generatedAt: row.generated_at!, reused };
}
