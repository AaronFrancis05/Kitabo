// What the categoriser reads (B15). Built from an extractor's candidate by the adapters, plus context
// only the caller knows (account, provider, counterparty key). Never holds a raw phone (invariant 12).
import type { Direction, Kind } from "@kitabo/domain";
import type { CategorySource, HardRule } from "./confidence.ts";
import type { AccountKind, CategoryChoice, CategoryDef, CategoryPack, CountryRule } from "./pack.ts";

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

/**
 * One of the owner's own wallets or accounts (plan decision 13). `key` is built like `counterparty_key`
 * (the phone hash), so a row whose counterparty is the owner's other number is a move between own accounts.
 */
export interface OwnAccountKey {
  key: string;
  provider: string | null;
  account_id: string | null;
}

/**
 * An owner-made rule (domain §9, `categorization_rules`), mapped by the caller. Every set field must match.
 * `description_regex` is never executed in B15 (plan decision 8): a rule that has one is skipped and counted.
 */
export interface BusinessRule {
  id: string;
  /** Lower runs first; ties go by `id`. */
  priority: number;
  match: {
    counterparty_hash?: string;
    provider_txn_type?: string;
    account_id?: string;
    direction?: Direction;
    /** Inclusive bounds in `currency`; a row in another currency doesn't match. */
    amount_range?: { currency: string; min_minor: bigint | null; max_minor: bigint | null };
    description_regex?: string;
  };
  set_kind: Kind;
  set_category_code: string;
}

/** What the rule stages read: the business's category list and rules, plus the pack. */
export interface RuleContext {
  /** The business's categories (pack-seeded plus custom; archived ones flagged). */
  categories: readonly CategoryDef[];
  pack: Pick<CategoryPack, "defaults" | "feeCategoryCode">;
  countryRules: readonly CountryRule[];
  businessRules: readonly BusinessRule[];
  ownAccountKeys: readonly OwnAccountKey[];
}

export interface Classification {
  kind: Kind;
  category_code: string;
  category_source: CategorySource;
  /** The business or country rule that decided; null for own_account, model and default. */
  rule_id: string | null;
  /** The model's other choices, each checked like the main one (≤ 2); empty from rules. */
  alternatives: CategoryChoice[];
  /** Set when the row carries a fee > 0: the separate fee row B20 writes (domain §4, decision 14). */
  fee: CategoryChoice | null;
  /** The other side of a transfer (invariant 6); null for every other kind. */
  counter_account: AccountKind | null;
  /** Hard rules the categoriser raised (model_choice_invalid, model_failed, instructions_seen). */
  hard_rules: HardRule[];
  /** The categoriser prompt asked (`categorise@1`) when the model stage ran for the row; null otherwise. */
  prompt_version: string | null;
}

/** Counts of rules that could not be used, so a broken rule is visible rather than silent. */
export interface RuleStats {
  /** Business rules with `description_regex` (decision 8). */
  business_rule_regex_skipped: number;
  /** Business rules with no match field at all (would match every row). */
  business_rule_empty_skipped: number;
  /** A matching rule whose choice the business's list doesn't allow (archived, missing, wrong kind). */
  business_rule_choice_invalid: number;
  country_rule_choice_invalid: number;
  own_account_choice_invalid: number;
}
