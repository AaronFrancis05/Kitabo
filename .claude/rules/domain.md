---
paths:
  - "packages/domain/**"
  - "packages/country-packs/**"
---

# Domain rules (packages/domain, packages/country-packs)

Spec: docs/architecture/domain.md. Its §16 invariants become tests or constraints. Decision: ADR-0008.

## Purity
- `packages/domain` does no I/O, reads no clock (time is passed in) and reads no env. It imports nothing internal (ADR-0001).

## Money and time
- Money is `bigint` in minor units, and UGX has 0 decimals (V36). Rates are integer basis points.
- Round only at the final step, using the documented rounding rule. The tax rule is still open (Q3).
- The business date is derived in `Africa/Kampala` (UTC+3, no DST). The Uganda tax year runs from 1 July to 30 June.
- Watch the JavaScript traps: `0.1 + 0.2`, `JSON.parse` above 2^53, and `JSON.stringify`/`Math.round` throwing on `BigInt` (V37).

## Country packs
- Rules live in `packages/country-packs/<cc>/` (for example `ug/tax.json`), dated by when each rule applies, each with its source URL. Never hard-code a band in logic.
- The tax figures come from the source PDF and are unverified until Q1, Q2, Q3 and Q15 are answered.
- The tax calculator is continuous at every band boundary (domain.md §16.9). B05 tests the band edges and the PDF's worked examples.
- Every tax figure shown to a user is labelled **"estimate, not tax advice"**.
