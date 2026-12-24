// B24 · The database side of the Monday summary, one method per definer function through its service_role
// wrapper (migration *_b24_weekly_summary.sql, ADR-0050). Money comes and goes as strings (invariant 3).
import { KINDS } from "@kitabo/domain";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

export class WeeklyStoreError extends Error {
  readonly op: string;
  readonly pgCode: string | null;
  constructor(op: string, pgCode: string | null) {
    super(`weekly store: ${op} failed`);
    this.name = "WeeklyStoreError";
    this.op = op;
    this.pgCode = pgCode;
  }
}

const Currency = z.string().regex(/^[A-Z]{3}$/);
const Unsigned = z.string().regex(/^\d{1,30}$/);
const Signed = z.string().regex(/^-?\d{1,30}$/);

const Facts = z.object({
  currency: Currency,
  /** Confirmed rows of the week, summed per kind and direction. */
  sums: z.array(z.object({ kind: z.enum(KINDS), direction: z.enum(["in", "out"]), total: Unsigned })),
  /** Payments waiting for an answer, and their plain amounts added up. */
  waiting: z.number().int().nonnegative(),
  waiting_total: Unsigned,
});
export type WeeklyFacts = z.infer<typeof Facts>;

/** What one summary says. Stored before the first send, so a retry says the same. */
export const WeeklyFigures = z.object({
  income: Signed,
  costs: Signed,
  profit: Signed,
  waiting: z.number().int().nonnegative(),
  waiting_total: Unsigned,
  currency: Currency,
  domain_version: z.string().min(1).max(40),
}).strict();
export type WeeklyFigures = z.infer<typeof WeeklyFigures>;

const Begin = z.discriminatedUnion("action", [
  z.object({ action: z.literal("skip"), reason: z.string() }),
  z.object({ action: z.literal("already_sent") }),
  z.object({ action: z.literal("send"), wa_user_id: z.string().min(1), figures: WeeklyFigures }),
]);
export type WeeklyBegin = z.infer<typeof Begin>;

export interface WeeklyStore {
  /** Null when there is no summary row for this shop and week. */
  facts(businessId: string, weekStart: string): Promise<WeeklyFacts | null>;
  /** The last check before a send; writes the outbound row when the answer is `send`. */
  begin(businessId: string, weekStart: string, figures: WeeklyFigures): Promise<WeeklyBegin>;
  finish(businessId: string, weekStart: string, waMessageId: string): Promise<boolean>;
  closeQuiet(businessId: string, weekStart: string): Promise<boolean>;
  closeFailed(businessId: string, weekStart: string, errorCode: string): Promise<boolean>;
  /** STOP or START for the sender's own shop. `not_owner`: nothing changed. */
  set(waUserId: string, inboundId: string, on: boolean): Promise<"ok" | "not_owner">;
}

export function createWeeklyStore(db: SupabaseClient): WeeklyStore {
  async function read<T>(fn: string, args: Record<string, unknown>, shape: z.ZodType<T>): Promise<T> {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new WeeklyStoreError(fn, error.code ?? null);
    const parsed = shape.safeParse(data);
    if (!parsed.success) throw new WeeklyStoreError(fn, "shape");
    return parsed.data;
  }
  const close = (b: string, w: string, status: string, reason: string | null, code: string | null) =>
    read("weekly_close", { p_business: b, p_week_start: w, p_status: status, p_reason: reason, p_error: code }, z.boolean());
  return {
    facts: (b, w) => read("weekly_facts", { p_business: b, p_week_start: w }, Facts.nullable()),
    begin: (b, w, figures) => read("weekly_begin", { p_business: b, p_week_start: w, p_figures: figures }, Begin),
    finish: (b, w, id) => read("weekly_finish", { p_business: b, p_week_start: w, p_wa_message_id: id }, z.boolean()),
    closeQuiet: (b, w) => close(b, w, "skipped", "quiet", null),
    closeFailed: (b, w, code) => close(b, w, "failed", null, code),
    set: (u, inbound, on) => read("weekly_set", { p_wa_user: u, p_inbound: inbound, p_on: on }, z.enum(["ok", "not_owner"])),
  };
}
