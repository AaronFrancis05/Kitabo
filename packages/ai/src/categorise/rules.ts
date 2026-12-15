// Rule stages (aip §6 steps 1–2, domain §9, B15): own_account → business rules → country rules, then the
// default when nothing else decides. Pure. Every choice is checked against the business's own category list
// (archived, missing or kind not allowed → the rule is skipped and counted), so a stale rule can't file a
// row under a category the business no longer has. Country-rule regexes were made safe by compileRuleRegex;
// the text they run on is capped, since descriptions are untrusted (invariant 10).
import { categoryAllows, type CategoryChoice, type CountryRule } from "./pack.ts";
import type { BusinessRule, CategoriseRow, Classification, OwnAccountKey, RuleContext, RuleStats } from "./types.ts";

/** Longest text a rule regex reads. */
export const RULE_TEXT_MAX = 200;

/** The pack category a move between the owner's own accounts goes to (decision 13). */
export const OWN_TRANSFER: CategoryChoice = { kind: "transfer", category_code: "own_transfer" };

export function countryRuleMatches(rule: CountryRule, row: CategoriseRow): boolean {
  if (rule.direction !== row.direction) return false;
  if (rule.provider !== null && rule.provider !== row.provider) return false;
  if (rule.providerTxnType !== null && rule.providerTxnType !== row.provider_txn_type) return false;
  if (rule.kindHint !== null && rule.kindHint !== row.kind_hint) return false;
  if (rule.smsPattern !== null && rule.smsPattern !== row.sms_pattern) return false;
  if (rule.description !== null && !rule.description.test(row.description.slice(0, RULE_TEXT_MAX))) return false;
  if (rule.counterparty !== null) {
    const name = row.counterparty.name;
    if (name === null || !rule.counterparty.test(name.slice(0, RULE_TEXT_MAX))) return false;
  }
  return true;
}

export function matchCountryRule(row: CategoriseRow, rules: readonly CountryRule[]): CountryRule | null {
  return rules.find((r) => countryRuleMatches(r, row)) ?? null;
}

/**
 * The owner's other account, when the row's counterparty is one of them and it is not the row's own
 * account (another provider, or another account on the same provider). Null keys never match.
 */
export function matchOwnAccount(row: CategoriseRow, keys: readonly OwnAccountKey[]): OwnAccountKey | null {
  if (row.counterparty_key === null) return null;
  return (
    keys.find((k) => {
      if (k.key !== row.counterparty_key) return false;
      if (k.provider !== row.provider) return true;
      return k.account_id !== null && row.account_id !== null && k.account_id !== row.account_id;
    }) ?? null
  );
}

/** Why a business rule can't run in B15, or null when it can (decision 8; an empty match would hit every row). */
export function businessRuleUnusable(rule: BusinessRule): "regex" | "empty" | null {
  if (rule.match.description_regex !== undefined) return "regex";
  const m = rule.match;
  const any = [m.counterparty_hash, m.provider_txn_type, m.account_id, m.direction, m.amount_range].some((v) => v !== undefined);
  return any ? null : "empty";
}

export function businessRuleMatches(rule: BusinessRule, row: CategoriseRow): boolean {
  const m = rule.match;
  if (businessRuleUnusable(rule) !== null) return false;
  if (m.counterparty_hash !== undefined && m.counterparty_hash !== row.counterparty_key) return false;
  if (m.provider_txn_type !== undefined && m.provider_txn_type !== row.provider_txn_type) return false;
  if (m.account_id !== undefined && m.account_id !== row.account_id) return false;
  if (m.direction !== undefined && m.direction !== row.direction) return false;
  if (m.amount_range !== undefined) {
    const r = m.amount_range;
    if (row.amount_minor === null || row.currency !== r.currency) return false;
    if (r.min_minor !== null && row.amount_minor < r.min_minor) return false;
    if (r.max_minor !== null && row.amount_minor > r.max_minor) return false;
  }
  return true;
}

/** Business rules in run order: priority ascending, then id. */
export function orderBusinessRules(rules: readonly BusinessRule[]): BusinessRule[] {
  return [...rules].sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The fee row's classification (decisions 9 and 14): the deciding country rule's `fee` when it has one and
 * the business allows it, otherwise the pack's fee category. Null when the row has no fee.
 */
export function classifyFee(row: CategoriseRow, ctx: RuleContext, rule: CountryRule | null = null): CategoryChoice | null {
  if (row.fee_minor === null || row.fee_minor <= 0n) return null;
  if (rule?.fee && categoryAllows(ctx.categories, rule.fee, "out")) return rule.fee;
  return { kind: "fee", category_code: ctx.pack.feeCategoryCode };
}

export function emptyRuleStats(): RuleStats {
  return {
    business_rule_regex_skipped: 0,
    business_rule_empty_skipped: 0,
    business_rule_choice_invalid: 0,
    country_rule_choice_invalid: 0,
    own_account_choice_invalid: 0,
  };
}

/** Counts the business rules B15 can't run; once per call, not per row. */
export function countUnusableBusinessRules(rules: readonly BusinessRule[], stats: RuleStats): void {
  for (const r of rules) {
    const why = businessRuleUnusable(r);
    if (why === "regex") stats.business_rule_regex_skipped++;
    else if (why === "empty") stats.business_rule_empty_skipped++;
  }
}

function classification(
  row: CategoriseRow,
  ctx: RuleContext,
  choice: CategoryChoice,
  source: Classification["category_source"],
  extra: { rule_id?: string | null; counter_account?: Classification["counter_account"]; rule?: CountryRule | null } = {},
): Classification {
  return {
    kind: choice.kind,
    category_code: choice.category_code,
    category_source: source,
    rule_id: extra.rule_id ?? null,
    alternatives: [],
    fee: classifyFee(row, ctx, extra.rule ?? null),
    counter_account: choice.kind === "transfer" ? (extra.counter_account ?? null) : null,
    hard_rules: [],
    prompt_version: null,
  };
}

/**
 * The first rule stage that decides the row, or null (it goes to the model). `businessRules` must already
 * be in run order (orderBusinessRules). A matching rule whose choice the business's list doesn't allow is
 * skipped and counted, and the next stage tries.
 */
export function decideByRules(row: CategoriseRow, ctx: RuleContext, stats: RuleStats): Classification | null {
  if (matchOwnAccount(row, ctx.ownAccountKeys) !== null) {
    if (categoryAllows(ctx.categories, OWN_TRANSFER, row.direction)) {
      return classification(row, ctx, OWN_TRANSFER, "own_account", { counter_account: "mobile_money" });
    }
    stats.own_account_choice_invalid++;
  }
  for (const rule of ctx.businessRules) {
    if (!businessRuleMatches(rule, row)) continue;
    const choice = { kind: rule.set_kind, category_code: rule.set_category_code };
    if (categoryAllows(ctx.categories, choice, row.direction)) return classification(row, ctx, choice, "business_rule", { rule_id: rule.id });
    stats.business_rule_choice_invalid++;
  }
  for (const rule of ctx.countryRules) {
    if (!countryRuleMatches(rule, row)) continue;
    const choice = { kind: rule.set.kind, category_code: rule.set.category_code };
    if (categoryAllows(ctx.categories, choice, row.direction)) {
      return classification(row, ctx, choice, "country_rule", { rule_id: rule.id, counter_account: rule.set.counter_account, rule });
    }
    stats.country_rule_choice_invalid++;
  }
  return null;
}

/**
 * The pack default for the row's direction (sale/sales in, expense/uncategorised out). Class base 3,000,
 * so a defaulted row is always reviewed. `hard_rules` lets the model stage say why it fell back.
 */
export function defaultClassification(row: CategoriseRow, ctx: RuleContext, hard_rules: Classification["hard_rules"] = []): Classification {
  return { ...classification(row, ctx, ctx.pack.defaults[row.direction], "default"), hard_rules: [...hard_rules] };
}
