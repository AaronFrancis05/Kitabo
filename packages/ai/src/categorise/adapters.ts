// Candidate → CategoriseRow (B15). Pure; the caller supplies what the candidate doesn't carry.
import type { StatementCandidate } from "../extractors/statement-engine.ts";
import type { TextCandidate } from "../extractors/text-types.ts";
import type { AccountKind } from "./pack.ts";
import type { CategoriseRow } from "./types.ts";

export interface RowContext {
  ref: string;
  account_id?: string | null;
  account_kind?: AccountKind | null;
  counterparty_key?: string | null;
}

/** A statement line: provider and currency come from the statement (its header and the account). */
export function fromStatementCandidate(
  c: StatementCandidate,
  ctx: RowContext & { provider: string | null; currency: string | null },
): CategoriseRow {
  return {
    ref: ctx.ref,
    direction: c.direction,
    amount_minor: c.amount_minor,
    currency: ctx.currency,
    amount_text: c.amount_text,
    model_amount_minor: c.model_amount_minor,
    description: c.description,
    counterparty: c.counterparty,
    counterparty_key: ctx.counterparty_key ?? null,
    provider: ctx.provider,
    provider_txn_type: c.provider_txn_type,
    sms_pattern: null,
    kind_hint: null,
    account_id: ctx.account_id ?? null,
    account_kind: ctx.account_kind ?? null,
    fee_minor: c.fee_minor,
    external_ref: c.external_ref,
    extractor_version: c.extractor_version,
    prompt_version: c.prompt_version,
    review_reasons: c.review_reasons,
  };
}

/** A forwarded SMS or typed message: `sms_pattern` is smsRegex's `patternId`, null from text_llm. */
export function fromTextCandidate(c: TextCandidate, ctx: RowContext & { sms_pattern: string | null }): CategoriseRow {
  return {
    ref: ctx.ref,
    direction: c.direction,
    amount_minor: c.amount_minor,
    currency: c.currency,
    amount_text: c.amount_text,
    model_amount_minor: c.model_amount_minor,
    description: c.description,
    counterparty: c.counterparty,
    counterparty_key: ctx.counterparty_key ?? null,
    provider: c.provider,
    provider_txn_type: null,
    sms_pattern: ctx.sms_pattern,
    kind_hint: c.kind_hint,
    account_id: ctx.account_id ?? null,
    account_kind: ctx.account_kind ?? null,
    fee_minor: c.fee_minor,
    external_ref: c.external_ref,
    extractor_version: c.extractor_version,
    prompt_version: c.prompt_version,
    review_reasons: c.review_reasons,
  };
}
