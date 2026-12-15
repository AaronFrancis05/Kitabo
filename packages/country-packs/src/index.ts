// Country rules as dated, sourced data (invariant 14, ADR-0008 §2).
// This package holds data only: it may import types from @kitabo/domain and nothing else internal (ADR-0001).
// Callers validate before use: validateTaxRules(ugTax) from @kitabo/domain.
import type { RawTaxRuleSet } from "@kitabo/domain";
import currencies from "../currencies.json" with { type: "json" };
import ugMsisdnJson from "../ug/msisdn.json" with { type: "json" };
import ugTaxJson from "../ug/tax.json" with { type: "json" };

export type CurrencyEntry = { code: string; exponent: number; source: string; checked: string };

/** A mobile-number pattern for phone tokenisation (ADR-0012 §5, aip §5.4). `pattern` is a JS regex source, used with the "g" flag. */
export type MsisdnRule = { country_code: string; pattern: string; source: string; checked: string; verified: boolean };

export { currencies };
/** Uganda presumptive-tax rule sets (domain.md §12), raw JSON numbers. */
export const ugTax: readonly RawTaxRuleSet[] = ugTaxJson as RawTaxRuleSet[];
/** Uganda mobile numbers; the broad assumed shape until Q34 is answered. */
export const ugMsisdn: MsisdnRule = ugMsisdnJson;
