// What the categoriser reads (B15). Built from an extractor's candidate by the adapters, plus context
// only the caller knows (account, provider, counterparty key). Never holds a raw phone (invariant 12).
import type { Direction } from "@kitabo/domain";
import type { AccountKind } from "./pack.ts";

export interface CategoriseRow {
  /** The caller's id for the row, unique within one call. */
  ref: string;
  direction: Direction;
  amount_minor: bigint | null;
  currency: string | null;
  amount_text: string;
  /** The model's own reading of the amount, kept only for the agreement signal. */
  model_amount_minor: string | null;
  description: string;
  counterparty: { name: string | null; phone_token: string | null };
  /** The caller's counterparty key: the phone hash or counterparty id (decision 12); null when unknown. */
  counterparty_key: string | null;
  /** e.g. airtel_money, mtn_momo, airtel_card; null when unknown. */
  provider: string | null;
  /** The statement's printed type (e.g. "Money Withdrawn"); null for SMS and text. */
  provider_txn_type: string | null;
  /** The SMS pattern that read the row; null for statements and text_llm. */
  sms_pattern: string | null;
  kind_hint: "transfer" | null;
  account_id: string | null;
  account_kind: AccountKind | null;
  fee_minor: bigint | null;
  external_ref: string | null;
  /** `id@version` and prompt version, carried through for the ledger row (invariant 5). */
  extractor_version: string;
  prompt_version: string | null;
  /** The extractor's review reasons: a candidate in review stays in review. */
  review_reasons: readonly string[];
}
