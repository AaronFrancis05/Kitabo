// B31 · The database side of the answers: one read, public.owner_facts (migration *_b31_owner_questions.sql).
// It finds the shop from the sender's own link and answers only its owner (SEC-26). Money comes as strings (invariant 3).
import { KINDS, parseBusinessDate, type BusinessDate, type DateRange } from "@kitabo/domain";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

export class QuestionStoreError extends Error {
  readonly pgCode: string | null;
  constructor(pgCode: string | null) {
    super("question store: owner_facts failed");
    this.name = "QuestionStoreError";
    this.pgCode = pgCode;
  }
}

const Unsigned = z.string().regex(/^\d{1,30}$/);
const Day = z.string().transform((s, ctx): BusinessDate => {
  try {
    return parseBusinessDate(s);
  } catch {
    ctx.addIssue({ code: "custom", message: "not a date" });
    return z.NEVER;
  }
});

const Facts = z.discriminatedUnion("result", [
  z.object({ result: z.literal("not_owner") }).strict(),
  z.object({
    result: z.literal("ok"),
    currency: z.string().regex(/^[A-Z]{3}$/),
    /** Confirmed rows of the period, summed per kind, direction and category code. */
    sums: z.array(z.object({ kind: z.enum(KINDS), direction: z.enum(["in", "out"]), category: z.string().min(1), total: Unsigned })),
    /** Payments waiting for an answer in the period, and their plain amounts added up. */
    waiting: z.number().int().nonnegative(),
    waiting_total: Unsigned,
    /** The day of the newest confirmed record, in or out of the period. */
    latest: Day.nullable(),
  }).strict(),
]);
export type OwnerFacts = z.infer<typeof Facts>;
export type BooksFacts = Extract<OwnerFacts, { result: "ok" }>;

export interface QuestionStore {
  /** `inboundId` must be a message from `waUserId`; any other throws. */
  ownerFacts(waUserId: string, inboundId: string, range: DateRange): Promise<OwnerFacts>;
}

export function createQuestionStore(db: SupabaseClient): QuestionStore {
  return {
    async ownerFacts(waUserId, inboundId, { start, end }) {
      const { data, error } = await db.rpc("owner_facts", { p_wa_user: waUserId, p_inbound: inboundId, p_start: start, p_end: end });
      if (error) throw new QuestionStoreError(error.code ?? null);
      const parsed = Facts.safeParse(data);
      if (!parsed.success) throw new QuestionStoreError("shape");
      return parsed.data;
    },
  };
}
