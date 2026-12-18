// B21 step 5 · `categorization_rules` rows → the categoriser's BusinessRule (domain.md §9, aip §6 stage 1).
// Pure. A row the categoriser can't use safely is skipped and counted, never widened: an unknown match key,
// a null set_kind, or a category this business doesn't hold. Ordering is categoriseRows' job (B15).
import type { BusinessRule } from "@kitabo/ai";
import { KINDS, type Kind } from "@kitabo/domain";
import { z } from "zod";
import type { CategoryRow } from "./store.ts";

export interface RuleRow {
  id: string;
  priority: number;
  match: Record<string, unknown>;
  set_kind: string | null;
  set_category_id: string | null;
}

const Digits = z.string().regex(/^\d{1,19}$/);
/** The match keys domain.md §9 allows. `.strict()`: a key we don't know would make the rule broader than meant. */
const Match = z.object({
  counterparty_hash: z.string().min(1).max(128).optional(),
  provider_txn_type: z.string().min(1).max(64).optional(),
  account_id: z.string().uuid().optional(),
  direction: z.enum(["in", "out"]).optional(),
  amount_range: z.object({
    currency: z.string().regex(/^[A-Z]{3}$/), min_minor: Digits.nullable(), max_minor: Digits.nullable(),
  }).strict().optional(),
  description_regex: z.string().min(1).max(200).optional(),
}).strict();

export interface MappedRules {
  rules: BusinessRule[];
  /** Rows left out (null kind, unknown category, unknown match key); counted in the job log. */
  skipped: number;
}

export function toBusinessRules(rows: readonly RuleRow[], categories: readonly CategoryRow[]): MappedRules {
  const codeById = new Map(categories.map((c) => [c.id, c.code]));
  const rules: BusinessRule[] = [];
  let skipped = 0;
  for (const r of rows) {
    const m = Match.safeParse(r.match);
    const kind = (KINDS as readonly string[]).includes(r.set_kind ?? "") ? (r.set_kind as Kind) : null;
    const code = r.set_category_id === null ? undefined : codeById.get(r.set_category_id);
    if (!m.success || kind === null || code === undefined) { skipped++; continue; }
    const { amount_range, ...rest } = m.data;
    const match: BusinessRule["match"] = { ...rest };
    if (amount_range) {
      match.amount_range = {
        currency: amount_range.currency,
        min_minor: amount_range.min_minor === null ? null : BigInt(amount_range.min_minor),
        max_minor: amount_range.max_minor === null ? null : BigInt(amount_range.max_minor),
      };
    }
    rules.push({ id: r.id, priority: r.priority, match, set_kind: kind, set_category_code: code });
  }
  return { rules, skipped };
}
