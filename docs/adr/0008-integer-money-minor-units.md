# ADR-0008: Money is an integer count of minor units (`bigint`), from the database to the browser

- **Status:** accepted (Gate A, 2026-12-14)
- **Date:** 2026-12-12
- **Feature(s):** B04 (columns), B05 (`packages/domain` money), B06 (API wire format), B13 (amount parser); every feature that shows or adds money
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- CLAUDE.md: store money as whole integers in minor units plus an ISO currency code; never use floats; rates are integer basis points; round only at the final step with a documented rule. [domain.md](../architecture/domain.md) §1 and §12 already use `amount_minor bigint` and integer tax arithmetic.
- Facts ([facts.md](../facts.md) → Verified facts):
  - ISO 4217 (list published 2026-09-17): Uganda Shilling, `UGX`, number 800, **0 minor units**.
  - Checked locally on Node v24.22.0:
    - `0.1 + 0.2` gives `0.30000000000000004`;
    - `Number.MAX_SAFE_INTEGER` is 9,007,199,254,740,991, and `JSON.parse` turns `9007199254740993` into `9007199254740992`;
    - `JSON.stringify` throws `TypeError` on a `BigInt`, and `Math.round(1n)` throws `TypeError`;
    - `new Intl.NumberFormat('en-UG', { style: 'currency', currency: 'UGX' }).format(25000n)` gives `"USh 25,000"` with 0 fraction digits, and formats `9007199254740993n` exactly.
- Realistic UGX amounts are far below 2^53. The risk is not overflow; it is silent float arithmetic creeping in (a `* 0.004` for tax, a `parseFloat` on "1.5m").

## Decision
1. **Database:** every money column is `<name>_minor bigint` next to `currency char(3)`. No `numeric`, `real` or `double precision` columns hold money. `amount_minor > 0` where domain.md §16 says so; `direction` carries the sign.
2. **Currency exponents** come from a dated table in `packages/country-packs` taken from the ISO 4217 list (UGX = 0). v1 accepts only the business's `base_currency`.
3. **Domain type** in `packages/domain`:
   - `type Money = { minor: bigint; currency: CurrencyCode }`;
   - helpers `add`, `sub`, `sum` and `compare` **throw if currencies differ**;
   - `mulBp(m, bp, mode)` and `divRound(n, d, mode)` do the only rounding. `mode` is named (`half_up`, `floor`, `ceil`); there is no default.
4. **Wire format:** money in JSON is `{ "minor": "25000", "currency": "UGX" }`. `minor` is a string of digits (`^-?[0-9]+$`), never a JSON number. `packages/contracts` has one Zod schema that turns it into `bigint` and back.
5. **Rounding rules, each named where it happens:**
   - tax estimate: `(x × bp + 5000) / 10000`, half-up to whole UGX (domain.md §12; Q3);
   - `ai_usage.cost_micro_usd`: half-up once per row ([ai-pipeline.md](../architecture/ai-pipeline.md) §9.3);
   - projected turnover `T_proj = T_to_date × fy_days ÷ days_elapsed`: proposed half-up. B05 documents and tests the rule.
6. **Parsing amounts typed or spoken by owners** (`parseAmountText`, B13) uses digit-string arithmetic, never floats:
   - `"25,000"` and `"25 000"` → 25000; `"300k"` → 300000; `"1.5m"` → 1500000;
   - a result with a fraction in a 0-decimal currency (`"1.2345k"` = 1234.5 UGX) or an ambiguous string fails to parse, so the item goes to review;
   - the same parser checks the model's `amount_text` ([ADR-0010](0010-confidence-from-code-checked-signals.md)).
7. **Lint:** `parseFloat`, `Number.parseFloat`, `Math.round` and `toFixed` are banned in `packages/domain`, the parsers in `packages/country-packs` and `packages/ai`'s output handling. A lint fixture proves the rule fires.
8. **Display:** `Intl.NumberFormat` formats the `bigint` directly. The visible form ("USh 25,000" or "UGX 25,000") is a design choice for D3/D5. Charts may convert to `number` at the display edge only, after a `Number.isSafeInteger` check.
9. **Reading `bigint` from PostgREST:** if a `bigint` arrives as a JSON number, a standard `JSON.parse` loses precision above 2^53 (checked above). How PostgREST and supabase-js serialise `bigint` is not yet checked. B04/B06 choose how money leaves Postgres as text (for example `amount_minor::text` in the SQL functions of [ADR-0004](0004-user-scoped-db-access-jwt-rls.md)) and prove it with the value 9007199254740993.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. `bigint` minor units end to end, strings in JSON (chosen)** | Exact; a currency mix-up fails loudly; matches domain.md and CLAUDE.md | `BigInt` needs explicit JSON handling and doesn't work with `Math`; slightly more code at the edges |
| B. JS `number` holding minor units, with a safe-integer guard | Simpler code; UGX amounts fit | Nothing stops a float operation creeping in; one path that forgets the guard rounds silently |
| C. `numeric` in Postgres plus a decimal library in JS | Handles fractional currencies | Another dependency; rounding hidden in library defaults; slower |
| D. Floating-point amounts | No extra code | Rejected: `0.1 + 0.2 ≠ 0.3` (checked above) |

## Consequences
- **Good:**
  - Totals, reconciliation and tax are exact and repeatable.
  - Every rounding step is named and tested.
- **Bad / accepted risks:**
  - Every JSON boundary needs the contracts schema; a raw `JSON.stringify` of a domain object throws. That failure is loud, which is the point.
  - Chart libraries want `number`, so the display edge converts.
- **Revisit if:** a currency with minor units (for example USD cents) is added. The design already supports it, but the parser and display rules need new test cases.

## Verification
- **B05 unit tests:**
  - `add`/`sub` with different currencies throw;
  - `mulBp` half-up cases, including exactly .5;
  - the domain.md §12 tax table passes;
  - parser cases: `"25,000"`, `"300k"`, `"1.5m"`, `"1.2345k"` → review, `"0.5"` → review.
- **Lint:** the fixture using `parseFloat` in `packages/domain` fails CI.
- **B06:** 9007199254740993 round-trips through the database, the API and the contracts schema unchanged. Money in every response is a string.
