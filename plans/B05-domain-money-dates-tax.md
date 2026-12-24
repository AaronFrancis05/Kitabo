# B05 · packages/domain: money, dates, tax calculator

Status: done

**Request:** "Start B05 (packages/domain: money, dates, tax calculator). Load its context-map row, write plans/B05-…md, and stop for approval before writing code"
**Builds on:** B01 (monorepo, lint boundaries, vitest), B04 (column shapes: `amount_minor bigint`, `direction`, `kind`, `business_date`) · **Gate:** none (Gate A passed) · **Branch:** `b05-domain-money-dates-tax` (stacked on `b04-schema-2-rls`; its draft PR is stacked on #5)

## Goal

Every later feature gets one exact, pure source of truth for money, business dates, ledger meaning and the tax estimate. A shop owner's "300k" becomes exactly 300000 UGX or goes to review. Every sale lands on the right Kampala business date and tax year. A withdrawal counts as a transfer, not a cost. The presumptive-tax estimate is computed with integer maths from a dated, sourced rule file, and it always carries the "estimate, not tax advice" label. Nothing here touches the database, the network or the clock.

## Out of scope

- The money wire schema in `packages/contracts`, and the 9007199254740993 round trip through Postgres → API → contracts: **B06**.
- Luganda number words and SMS/text extraction around the parser: **B13**. B05 builds only `parseAmountText` on digit strings.
- Confidence scoring and the reversed-direction penalty: **B15**. B05 only says whether a direction is reversed.
- Report generation and the §16.8 "report total = domain function" property test: **B25**. B05 gives the per-row P&L/turnover/cash-flow classification those reports will use.
- The `tax_estimates` snapshot table and its job: a later feature. B05 returns the snapshot object only.
- Display design ("USh" vs "UGX"): D3/D5. B05 ships one neutral `formatMoney` in `@kitabo/domain/display`.

## Decisions

- **Tax figures: build with the PDF figures and try to verify them in this build** (user, this session). One step fetches URA sources through the web-fetch agent. If URA confirms all of Q1/Q2/Q3, `tax.json` gets `verified: true` and the source URL. If not, it stays `verified: false` and the Q-rows stay open. **If URA shows different figures, stop and ask** before changing domain.md §12 or the test table.
- **`parseAmountText` is built in B05** (user, this session; matches ADR-0008 Verification). B13 wraps it.
- **No new dependency for property tests** (user, this session). Exhaustive band-edge tables plus a seeded linear-congruential loop (10k values, fixed seed, so failures are reproducible).
- **Rounding modes are `half_up` (half away from zero), `floor` and `ceil`, with no default** (ADR-0008 §3). Every call site names its mode.
- **Projection rounding is `half_up`** (ADR-0008 §5, proposed there; documented in code and tested here). Bands are chosen on **T_proj**. Once `asOf ≥ FY end`, T_proj = T_to_date.
- **Mid-year start (Q15), default kept from domain.md §12:** `days_elapsed` counts from the later of 1 July and the first transaction date, so the projection annualises; the tax itself is not pro-rated. The output says `assumption: "Q15"` while Q15 is open.
- **Net turnover can be ≤ 0** (refunds exceed sales): band 0, tax 0. It never throws.
- **Country packs are a new workspace package `@kitabo/country-packs`** holding JSON plus typed exports. ADR-0001 allows it **`import type` only** from domain. The continuity test that *runs* domain code lives in the package's `test/` folder; an ESLint block enforces type-only imports in `src/`.
- **Rule versions:** `ug/tax.json` holds an array of rule sets, each with `effective_from`. `pickRules(sets, fyStart)` takes the latest set with `effective_from ≤ fyStart`. With no match, it returns `no_rules`, not a guess.
- **Dates:** `BusinessDate` is a branded `YYYY-MM-DD` string. `businessDate(instant, timeZone)` uses `Intl.DateTimeFormat`. ICU data is not I/O, and taking the zone as a parameter keeps the code country-neutral. Day arithmetic goes through `Date.UTC(y, m, d)`, which is allowed because it doesn't read the clock.
- **bp and amounts are `bigint` everywhere** in the API surface. A JSON-loaded rule converts with a `Number.isSafeInteger` check, once, in the rule validator.

## Context

- Invariants touched: **3** (money), **4** (time, purity), **14** (dated country rules, label). Also **6** (transfer pairs) through the pure pair check.
- ADRs: 0008 (money, whole), 0001 (allowed imports: country-packs → domain types only; web → `domain/display` only).
- Doc sections: dom §1, §4 (kinds table + worked examples), §12 (tax JSON, formula, test table), §16 (items 1–3, 9).
- Facts and open questions: V36 (UGX exponent 0), V37 (JS money traps); Q1, Q2, Q3, Q15 (tax figures, edges, rounding, mid-year).
- Area rules: `.claude/rules/domain.md` (loads on its own when files under `packages/domain` or `packages/country-packs` are opened).
- Skills and docs: none external beyond the URA research step. TypeScript 6.0.3, vitest 5.1.2, eslint 10.17.0, Node 24 (root package.json). `tsconfig.base.json` has `resolveJsonModule: true` and `module: nodenext`, so JSON imports need `with { type: "json" }`. Check that at step 1.
- Code read: `packages/domain/src/index.ts` (placeholder), `eslint.config.js` (domain block lines ~97–114; web → `@kitabo/domain/display` rule ~39–43), `tooling/test/lint-boundaries.test.ts` (fixtures use `// @lint-path:` and `// @expect:` headers), `vitest.config.ts` (picks up `packages/*/test/**/*.test.ts`).

## Design

- **Principle:** a functional core. All money, date and tax decisions are pure functions of their inputs, and the edges (DB, API, display) only convert.
- **Data:** no schema change. One new package, `packages/country-packs`:
  - `currencies.json`: `[{ code: "UGX", exponent: 0, source: <V36 url>, checked: "2026-12-12" }]`.
  - `ug/tax.json`: `[{ regime, effective_from, source, checked, verified, currency, fiscal_year_start: "07-01", ceiling_minor, with_records[], without_records[] }]`, figures exactly as domain.md §12. Amounts are JSON numbers well below 2^53, validated once.
- **Contracts:** none (B06).
- **Modules in `packages/domain/src`** (all pure; exports through `index.ts`, display through `./display`):
  1. `money.ts`: `CurrencyCode`, `Money { minor: bigint; currency }`, `money()`, `add`/`sub`/`sum`/`compare` (throw `CurrencyMismatch`), `divRound(n, d, mode)`, `mulBp(m, bp, mode)`.
  2. `parse-amount.ts`: `parseAmountText(text, exponent) → { ok: true, minor } | { ok: false, reason }`. Accepts plain digits, valid 3-digit grouping with `,` or a space, and a `k`/`m` suffix (case-insensitive) with an optional `.` fraction. It rejects: a fraction left over at the currency exponent (`"1.2345k"`, `"0.5"`), bad grouping (`"25,00"`, `"1,5m"`, `"25.000"`), signs, zero, empty, and over 30 characters. Arithmetic on digit strings and `BigInt` only.
  3. `dates.ts`: `BusinessDate`, `parseBusinessDate`, `businessDate(instant, tz)`, `addDays`, `daysInclusive(a, b)`, `fiscalYear(date, "07-01") → { label: "2026/27", start, end, days }`.
  4. `ledger.ts`: the §4 table as data (`normal`, `reversible`, `pl`, `turnover`, `cashFlow`); `isAllowed(kind, dir)`, `isReversed`, `plEffect(row) → bigint` (signed), `turnoverEffect(row)`, `cashFlowSection(row)`, `checkTransferPair(a, b)` (§16.2: out+in, equal money, different accounts).
  5. `tax.ts`: `TaxRuleSet` type, `validateTaxRules(raw)` (sorted, contiguous, first `over` = 0, last `upto` = ceiling, and **continuity**: each band's `base` = previous base + `half_up((upto − over) × bp / 10000)`), `pickRules`, `selectBand`, `estimateTax({ turnoverToDate, asOf, firstTxDate, rules }) →` `too_early` (< 30 days) | `above_ceiling` | `ok { tToDate, tProj, band, withRecords, withoutRecords, saving, ruleEffectiveFrom, source, verified, assumptions[], label: "estimate_not_tax_advice" }`.
  6. `display.ts`: `formatMoney(m, locale)` via `Intl.NumberFormat` on the `bigint`.
- **Flow:** none. No transactions, network calls or queues. The URA check in step 8 is a research step, not runtime.
- **Invariants:**
  - **#3:** only `bigint` minor units; `amount > 0` enforced in `money()` for ledger rows; rounding only in `divRound`, with a named mode; lint bans `parseFloat`, `Number.parseFloat`, `Math.round` and `.toFixed` in `packages/domain/src` and `packages/country-packs/src`, proved by fixtures.
  - **#4:** existing lint bans `Date.now`, `new Date()` and `process` in domain. Every function takes `asOf` or an instant. Kampala and tax-year tests cover 20:59:59Z vs 21:00:00Z (the date flips at 21:00 UTC) and 30 June vs 1 July.
  - **#6:** the worked examples assert that a withdrawal's P&L effect is only the fee (−3,500).
  - **#14:** the figures live only in `ug/tax.json` with `source`, `checked` and `verified`; no band literal sits in `tax.ts` (a test greps the source for `10000000`/`150000000` and expects none). Every `ok` estimate carries the label.
- **Failure modes:** pure code, so the failures are thrown errors or `ok: false` results. A bad `tax.json` fails `validateTaxRules`, and that runs in CI on every change. A currency mix-up throws loudly, by design (ADR-0008 Consequences).
- **Trade-offs:** chosen: hand-written `bigint` helpers with no decimal library. Strongest rejected option: a decimal library (ADR-0008 option C), which would add a dependency and hide rounding defaults. Chosen: `Intl` for the time zone instead of a hard-coded +3, because it stays correct for future packs at the cost of relying on ICU data. Node 24's full ICU covers it, and a test pins the Kampala offset.

## Cost

- AI calls (Claude via `packages/ai`): none. WhatsApp sends: none.
- Research step: one web-fetch agent run (about 2–4 page reads of public URA/ULII pages; no Kitabo AI budget). Session cap: that one run. A second run needs your yes.

## Steps

- [x] 1. Scaffold `packages/country-packs` (package.json, tsconfig, `src/index.ts`) and add `./display` to domain's `exports`. Confirm the JSON import syntax compiles. (check: `pnpm install --offline` adds no new external package; `pnpm typecheck` passes)
- [x] 2. Lint: ban the float/rounding APIs in domain and country-packs `src`; add a country-packs block (no internal imports except `import type` from `@kitabo/domain`). Fixtures: `domain-uses-parsefloat`, `domain-uses-math-round`, `domain-uses-tofixed`, `country-pack-imports-domain-value` (fail), and `country-pack-imports-domain-type` (pass). (check: `pnpm test tooling` shows the new fixtures pass/fail as expected)
- [x] 3. `money.ts` + tests: currency mismatch throws; `divRound` for all 3 modes on ±, including exact .5 (e.g. 5/10, 15/10, −5/10); `mulBp` cases; `sum([])` needs a currency. (check: `pnpm vitest run packages/domain/test/money`)
- [x] 4. `parse-amount.ts` + tests: ADR-0008 cases (`"25,000"`, `"25 000"`, `"300k"`, `"1.5m"` → ok; `"1.2345k"`, `"0.5"` → review) plus bad grouping, a sign, zero, empty, overlong, and a huge digit string staying exact past 2^53. (check: vitest parse-amount)
- [x] 5. `dates.ts` + tests: Kampala flip at 21:00Z; FY of 30 Jun / 1 Jul; `fy_days` 366 for FY 2027/28 (contains 29 Feb 2028) and 365 for 2026/27; `daysInclusive`; invalid dates rejected (`2026-02-30`). (check: vitest dates)
- [x] 6. `ledger.ts` + tests: every kind × direction against §4; all 9 worked examples as row sets (pair check, P&L effect, turnover, cash-flow section); transfer pair rejects same account, unequal amount and two `out` legs. (check: vitest ledger)
- [x] 7. `country-packs` data (`currencies.json`, `ug/tax.json` from §12, `verified: false`) + `tax.ts` + tests: the full §12 table (10 rows); continuity at every edge (over−1, over, over+1, upto) for both schedules; a seeded 10k-value loop checking monotonicity and `0 ≤ saving`; projection (`< 30` days → too_early, half-up rounding, mid-year start, asOf after FY end, negative turnover → 0); `pickRules` dating; no band literal in `tax.ts`; the label is always present. (check: vitest tax + `packages/country-packs/test`)
- [x] 8. URA research: one web-fetch agent run against URA's presumptive-tax guidance and the Income Tax Act (Cap. 338 2nd/3rd Schedule as amended, via ULII) for Q1, Q2, Q3 and Q15. Record V-rows with URL and date. If confirmed, set `verified: true` + `source` and mark the Q-rows answered. If anything differs, **stop and ask**. (check: `grep -n "Q1 \|Q2 \|Q3 \|Q15" docs/facts.md` shows each one answered or still open with a note)
- [x] 9. `display.ts` (`formatMoney`) + test (`25000n` → contains "25,000", and 9007199254740993n formats exactly); `index.ts` exports. (check: vitest display)
- [x] 10. Full checks + break-checks (see Verification). Commit locally; push/PR only when you ask. (check: `pnpm lint && pnpm typecheck && pnpm test` all green)

## Files

- Create: `packages/domain/src/{money,parse-amount,dates,ledger,tax,display}.ts`; `packages/domain/test/{money,parse-amount,dates,ledger,tax,display}.test.ts`; `packages/country-packs/{package.json,tsconfig.json,src/index.ts,currencies.json,ug/tax.json,test/ug-tax.test.ts}`; 5 files in `tooling/lint-fixtures/{fail,pass}/`.
- Change: `packages/domain/src/index.ts`, `packages/domain/package.json` (`exports` gets `./display`, and `@kitabo/domain` becomes a workspace devDependency of country-packs), `eslint.config.js`, `pnpm-lock.yaml` (workspace link only), `docs/facts.md` (step 8), `packages/domain/test/index.test.ts` (replace the placeholder test).

## Acceptance criteria

- WHEN two `Money` values of different currencies are added, KITABO SHALL throw `CurrencyMismatch`.
- WHEN an owner's amount text has a fraction left over at UGX precision or ambiguous grouping, KITABO SHALL return `ok: false` (so the item goes to review) and never round.
- WHEN an instant is at or after 21:00:00Z, KITABO SHALL assign it the next Kampala business date.
- WHEN turnover equals a band's `upto`, KITABO SHALL use that band (lower-exclusive, upper-inclusive), and every row of the §12 test table SHALL match exactly.
- WHEN fewer than 30 days of the FY have elapsed, or T_proj exceeds the ceiling, KITABO SHALL return `too_early` or `above_ceiling` with no figure.
- WHEN any tax figure is returned, KITABO SHALL include the label `estimate_not_tax_advice`, the rule's `effective_from`, `source` and `verified` flag.
- WHEN `ug/tax.json` breaks continuity at any band edge, CI SHALL fail.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → all green (new domain, country-packs and lint-fixture tests included).
- No DB, eval or screen checks (pure package; no UI).
- **Proves an invariant by breaking it (each restored afterwards):**
  1. #14 / §16.9: change the 30M band `base` in `ug/tax.json` from 80000 to 80001 → the continuity test fails.
  2. #3: make `divRound`'s `half_up` branch truncate → the exact-.5 money tests and the projection-rounding tax test fail (record the counts). Most §12 rows are exact, so the table alone wouldn't catch this; that is why the unit cases exist.
  3. #3 lint: add `Math.round(1)` to `money.ts` → `pnpm lint` fails with `no-restricted-syntax`/`no-restricted-properties`.

## Risks and open questions

- **Q1/Q2/Q3/Q15** may stay open after step 8. The code is figure-independent, so only `tax.json` and its tests would change later.
- If URA now uses a different regime or bands for FY 2026/27, domain.md §12 needs an edit, and possibly an ADR if the formula changes. That's why step 8 stops and asks.
- `Intl` time-zone data depends on the ICU in the runtime. Node 24 full ICU is checked here; the VPS image (L6) must not use small-ICU. Add it to the Docker notes at L6.
- §4 says `other_income` is excluded from turnover pending Q1. If URA counts it, one flag in the ledger table flips.

## Progress

- 2026-12-14 · session 15 · plan written; user approved it, to build in a fresh session. No code yet; resume at step 1.
- 2026-12-14 · session 16 · steps 1–7 built; `pnpm vitest run packages/domain packages/country-packs` 190 passed; typecheck + lint green.
- 2026-12-14 · session 16 · steps 8–10: URA run found nothing (Q-rows stay open); display + index; full checks green; 3 breaks FAIL→restored PASS.

## Result

- **Built:** `@kitabo/domain` (money, parse-amount, dates, ledger, tax, display) and the new `@kitabo/country-packs` (`currencies.json`, `ug/tax.json` with `verified: false`). Lint bans `parseFloat`, `Number.parseFloat`, `Math.round` and `.toFixed` in both `src` trees. country-packs `src` may import domain **types only** (core `no-restricted-imports` with `allowTypeImports`) and no Node builtins.
- **Checks:** `pnpm lint` exit 0; `pnpm typecheck` exit 0; `pnpm test` → 15 files, **238 passed** (domain + country-packs 193; lint fixtures 27, 7 of them new).
- **Breaks (each restored → green):** (1) 30M `base` 80000→80001 → `TaxRulesError … discontinuous`, `pnpm test` exit 1; (2) `half_up` truncates → **13 failed** (11 money, 2 tax projection); (3) `Math.round(1)` in money.ts → `no-restricted-properties` error; (extra) a `150_000_000` comment in tax.ts → the no-band-literal test fails.
- **URA (step 8):** one web-fetch run, 6 pages, **nothing found** for Q1/Q2/Q3/Q15. Leads are recorded on the facts.md rows, including the unopened **Income Tax (Amendment) Act 2026** (Act 21 of 2026, 28 Aug 2026).
- **Small departures from the plan text (no scope change):** `plEffect`/`turnoverEffect` return signed `Money` rather than a bare `bigint`; `cashFlowEffect` returns the section plus the amount; `estimateTax` takes all rule sets and picks the one for the FY (adding a `no_rules` result); `formatMoney(m, locale, exponent)` takes the exponent so currencies with cents format exactly; `"25.000"` (a dot and 3 digits, with no grouping and no suffix) → `ambiguous_separator`, while `"25,000.00"` → 25000; `ledgerAmount()` is the > 0 constructor, and `money()` allows any sign.

## What we learned

- ESLint 10's core `no-restricted-imports` supports `allowTypeImports` per path and pattern, so no typescript-eslint rule was needed.
- `with { type: "json" }` imports compile under TS 6 `nodenext` and run in vitest unchanged.
- The continuity check lives in `validateTaxRules`, so a bad `tax.json` fails at module load (the suite errors, exit 1) as well as in its own test.
- Q15 combined with "FY complete → T_proj = T_to_date" leaves a step on 30 June for a business that started mid-year (annualised the day before, actual on the day). Resolve it when Q15 is answered.
- `packages/domain` compiles with `types: []`, so its tests cannot use Node globals such as `structuredClone`.

## Next session

`Start B06 (API foundation: Hono, JWT, scoped DB, logging, limits). Load its context-map row, write plans/B06-…md, and stop for approval before writing code.` Optional first: a second URA run on the two ULII leads (needs the user's yes).

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

`pnpm test` 15 files / 238 passed, lint + typecheck exit 0; 3 breaks FAIL→PASS (s16); tax figures unverified (Q1–Q3, Q15); not pushed
