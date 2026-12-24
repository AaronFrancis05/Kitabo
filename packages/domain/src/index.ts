// Pure money, date, ledger and tax maths (domain.md, ADR-0008).
// No I/O, no clock, no env, no internal imports (ADR-0001, invariant 4).
// Display helpers are a separate entry point, @kitabo/domain/display, the only one apps/web may import.
export const DOMAIN_PACKAGE = "@kitabo/domain";

export * from "./money.ts";
export * from "./parse-amount.ts";
export * from "./parse-amount-words.ts";
export * from "./dates.ts";
export * from "./ledger.ts";
export * from "./period.ts";
export * from "./cash-flow.ts";
export * from "./tax.ts";
export * from "./reconcile.ts";
export * from "./dedupe.ts";
