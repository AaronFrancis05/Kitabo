// B25 · The database side of monthly reports, one method per definer function through its service_role wrapper
// (migration *_b25_monthly_reports.sql, ADR-0051). Money comes and goes as strings (invariant 3).
// `businessId` must come from the sender's link or a role-checked path (SEC-26), never from a message.
import { KINDS, parseBusinessDate, type BusinessDate, type DateRange } from "@kitabo/domain";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { REPORT_RULES, ReportFigures } from "./figures.ts";

export class ReportStoreError extends Error {
  readonly op: string;
  readonly pgCode: string | null;
  constructor(op: string, pgCode: string | null) {
    super(`report store: ${op} failed`);
    this.name = "ReportStoreError";
    this.op = op;
    this.pgCode = pgCode;
  }
}

const Unsigned = z.string().regex(/^\d{1,30}$/);
const Signed = z.string().regex(/^-?\d{1,30}$/);
const Direction = z.enum(["in", "out"]);
const Day = z.string().transform((s, ctx): BusinessDate => {
  try {
    return parseBusinessDate(s);
  } catch {
    ctx.addIssue({ code: "custom", message: "not a date" });
    return z.NEVER;
  }
});

const Period = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  sums: z.array(z.object({ kind: z.enum(KINDS), direction: Direction, category: z.string().min(1), total: Unsigned })),
  waiting: z.number().int().nonnegative(),
  waiting_total: Unsigned,
  latest: Day.nullable(),
});
export type PeriodFacts = z.infer<typeof Period>;

const Facts = z.object({
  shop: z.string(),
  period: Period,
  before: Period,
  earliest: Day.nullable(),
  categories: z.record(z.string(), z.string()),
  wallets: z.array(z.object({
    id: z.uuid(),
    kind: z.enum(["mobile_money", "bank", "cash"]),
    provider: z.string().nullable(),
    start: z.object({ date: Day, balance: Signed, before: Signed, inside: Signed }).nullable(),
    agrees: z.boolean(),
    sums: z.array(z.object({ kind: z.enum(KINDS), direction: Direction, waiting: z.boolean(), total: Unsigned })),
  })),
  proof: z.object({ statements: Signed, receipts: Signed, messages: Signed }),
  comment: z.object({ facts_hash: z.string(), sentences: z.array(z.string()) }).nullable(),
});
export type ReportFacts = z.infer<typeof Facts>;

const Row = z.object({
  id: z.uuid(),
  status: z.enum(["rendering", "ready"]),
  figures: ReportFigures,
  storage_path: z.string().nullable(),
  created_at: z.coerce.date(),
  generated_at: z.coerce.date().nullable(),
});
export type ReportRow = z.infer<typeof Row>;

export interface ReportStore {
  /** Null for an unknown shop. The range is one month from its 1st. */
  facts(businessId: string, range: DateRange): Promise<ReportFacts | null>;
  /** The row for these inputs: made now, or the one that exists. */
  begin(businessId: string, range: DateRange, hash: string, figures: ReportFigures, layoutVersion: string): Promise<ReportRow>;
  /** The PDF is stored. A second call returns the same row. */
  ready(businessId: string, reportId: string): Promise<ReportRow>;
}

const Sender = z.discriminatedUnion("result", [
  z.object({ result: z.literal("not_owner") }).strict(),
  z.object({ result: z.literal("ok"), business_id: z.uuid() }).strict(),
]);

export interface ReportSender {
  /** The shop the sender owns. `inboundId` must be a message from `waUserId`; any other throws. */
  sender(waUserId: string, inboundId: string): Promise<z.infer<typeof Sender>>;
}

export function createReportStore(db: SupabaseClient): ReportStore & ReportSender {
  async function read<T>(fn: string, args: Record<string, unknown>, shape: z.ZodType<T>): Promise<T> {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new ReportStoreError(fn, error.code ?? null);
    const parsed = shape.safeParse(data);
    if (!parsed.success) throw new ReportStoreError(fn, "shape");
    return parsed.data;
  }
  return {
    facts: (b, { start, end }) => read("report_facts", { p_business: b, p_start: start, p_end: end }, Facts.nullable()),
    begin: (b, { start, end }, hash, figures, layout) => read("report_begin", {
      p_business: b, p_type: "monthly", p_start: start, p_end: end, p_hash: hash, p_figures: figures,
      p_domain_version: REPORT_RULES, p_layout_version: layout,
    }, Row),
    sender: (u, inbound) => read("report_sender", { p_wa_user: u, p_inbound: inbound }, Sender),
    ready: (b, id) => read("report_ready", { p_business: b, p_report: id }, Row),
  };
}
