// Country-pack rule stage (aip §6 step 2, B15). First match in file order wins. Regexes were made safe by
// compileRuleRegex; the text they run on is capped, since descriptions are untrusted (invariant 10).
import type { CountryRule } from "./pack.ts";
import type { CategoriseRow } from "./types.ts";

/** Longest text a rule regex reads. */
export const RULE_TEXT_MAX = 200;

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
