# B11 · Airtel Money PDF statement parser (PDF part)

Status: done

**Request:** "Build the Airtel PDF statement parser (B10). Read evals/samples/README.md first. Test against evals/samples/airtel/airtel-01.pdf: all 57 rows must match airtel-01.expected.csv and the totals must match airtel-01.expected.json. there is no real MTN statement or CSV, and the files in evals/samples/mtn are single receipts." (Answered in s27: build it as **B11, PDF part**; B10 stays MTN PDF and blocked.)
**Builds on:** B05 (domain money/dates), B12 (`reconcileStatement`, `StatementExtraction`; PR #12) · **Gate:** none · **Branch:** `b11-airtel-pdf-parser` (from `b12-fallback-line-extractor`)

## Goal

When an owner sends an Airtel Money PDF statement with a text layer, Kitabo reads every row with deterministic code (no model, no AI cost): date and time, type, counterparty, transaction ID, credit or debit, and balance. It checks that every row reconciles and that the printed totals agree. A statement that adds up becomes candidates ready for categorising. One that doesn't goes to review whole.

## Out of scope

- Airtel **CSV** (the other half of B11): no sample yet (Q10).
- MTN PDF (B10) and MTN CSV (B09): no statements yet (Q10). The MTN receipts are not statements.
- Routing a stored source to this parser, and writing transactions: B20 (media pipeline). This plan only exposes `detectAirtelLayout()` for the router.
- Splitting a hidden charge out of a debit. Airtel debits include the charge but don't print it separately, so the line keeps the printed debit with no fee. Linking with the app or SMS amount is B16.
- Encrypted PDFs beyond reporting `needs_password`: the password flow is B20 (domain.md §6).

## Decisions

- **Library: `pdfjs-dist` 6.5.438, legacy Node build** (user, s27). It answers Q21 for text extraction. The s27 spike on airtel-01 returned each column as its own text item with x/y positions. It has a `password` option. Rejected: `unpdf` (untested).
- **Expected CSV fix** (user, s27): the 3 page-split rows in `airtel-01.expected.csv` had the next page's amounts leaked into the counterparty cell. Clean those 3 cells and note the fix in `evals/samples/README.md`. All other values were already right: the s27 prototype matched 54/57 rows exactly, with 0 running-check breaks and totals equal to the JSON.
- **Amount columns by order, not by x:** every row prints exactly 3 amount tokens (credit, debit, balance, with `--` for the empty one). Some text items hold two of them (`20,000 --`, `20,000 56`), and other extractors can glue them together without a space. Taking all tokens to the right of the details column in x order and splitting glued comma-grouped numbers greedily handles all three cases. The column header is itself one merged item (`DebitedBalance`), so x boundaries from it would be guesswork. A row without exactly 3 tokens is `amount_unparsed`. A wrong split of a glued number can't pass silently, because the running check breaks.
- **Direction from the column, never the wording** (README rule): `Money Deposit to X` is a credit.
- **Time:** `HH:MM` is 24-hour; the `AM`/`PM` suffix is ignored (README rule). The parser emits `occurred_text` as printed plus `occurred_local` (`YYYY-MM-DDTHH:MM`, from `dd/mm/yy`). Code converts it to UTC in `Africa/Kampala` later (invariant 4).
- **Deterministic extractor shape:** reuse B12's `StatementExtraction` and `StatementCandidate`, widening `prompt_version` and `model_amount_minor` to `string | null` (aip §3: null for deterministic parsers). Extractor id `airtel_pdf_text@1.0.0`.
- **PDF reader behind a subpath export** (`@kitabo/ai/pdf`), not the package index, so `apps/api` doesn't bundle pdfjs until B20 wires it in.
- **Try to drop the optional native `@napi-rs/canvas`** (~38 MB, only for rendering) with pnpm's `ignoredOptionalDependencies`. If pnpm 12 won't do it cleanly, keep it and record that.

## Context

- Invariants touched (CLAUDE.md #): 3 (money), 4 (time), 5 (proof: extractor_version, locator), 7 (reconcile or review whole), 8 (`external_ref` = Airtel transaction ID).
- ADRs: 0008 (money), 0010 (confidence), 0001 (imports: `packages/ai` → `domain`, `country-packs`).
- Doc sections: aip §2, §3, §4.2, §8; domain.md §8; SEC-34.
- Facts: Q10, Q21 (to close), V36 (UGX exponent 0); new V73 (pdfjs-dist).
- Rules: `.claude/rules/ai.md` (samples are git-ignored; never paste their contents into chat, plans or logs).
- Samples (local only, git-ignored): `evals/samples/README.md` (Airtel rules + pass mark), `evals/samples/airtel/airtel-01.{pdf,expected.csv,expected.json}`.
- Code: `packages/domain/src/reconcile.ts` (`reconcileStatement`), `packages/domain/src/parse-amount.ts`, `packages/ai/src/extractors/statement-engine.ts` (types), `packages/ai/src/extractors/normalise.ts`.
- Spike (s27): pdfjs items per page give `transform[4]` = x and `height − transform[5]` = y from the top. Page 1 has a header and summary block, then the "Detailed Statement" table. Pages 2+ continue the table directly, and the first items on a page can belong to the last row of the page before.

## Design

- **Principle:** parse by structure (text objects and their order), check by arithmetic, and never trust a single row: the statement reconciles whole or goes to review whole.
- **Data:** no schema change.
- **Contracts:** none (no HTTP surface).
- **Flow (all pure, no network):**
  1. `readPdfText(bytes, { password? })` → `{ status: 'ok' | 'needs_password' | 'unreadable', pages: { page, width, height, scanned, items: { x, y, w, str }[] }[] }`. `isEvalSupported: false`, errors-only verbosity, no font loading. A page with < 40 non-space characters is `scanned` (aip §4.2). This is the only file that imports pdfjs.
  2. `detectAirtelLayout(pages)`: true when page 1 has "Balance statement for the period", "Detailed Statement" and the Date/Details/Credited header.
  3. `airtelPdfText(pages, ctx)`:
     - group items into visual lines (y tolerance 2 pt), sorting each line by x;
     - header: account last 3 digits, period (`dd Mon yyyy to dd Mon yyyy`), and summary values matched to their labels by y (total debited, total credited, opening, closing);
     - rows: a `dd/mm/yy` item in the left column starts a row. Later items, across page breaks, belong to it until the next date: time (left column), details (middle), `(digits)` = transaction ID, and amount tokens (right). Skip header and footer items;
     - details: join wrapped lines with a space, except before a line starting with `/` (`T` + `/A` → `T/A`). Type = the first text object of the details cell when it stands alone (`Money Sent`); a `null …` cell gives type `null`. Counterparty = the rest without a leading `to `/`from `;
     - amounts: 3 tokens → credit, debit, balance through `parseStatementAmount`. Exactly one of credit and debit is a number, which sets `direction`;
     - candidates: `amount_text`, `amount_minor`, `balance_after_*`, `fee_text: null`, `fee_minor: 0n`, `external_ref` = ID, `provider_txn_type` = type, `locator {page, line}` (the page of the date and the row's ordinal on it), `description` ≤ 120 chars, `extractor_version`, `prompt_version: null`;
     - checks: `reconcileStatement` (running, total, continuity) **plus** printed total credited/debited = Σ in / Σ out. Any failure, or any unparsed row, marks every candidate `needs_review` with `reconciliation_failed` (invariant 7).
- **Invariants:**
  - #3: amounts are parsed by `parseStatementAmount` → bigint; no floats.
  - #4: no clock reads; local time only, converted later in Kampala.
  - #5: every candidate carries extractor version + locator.
  - #7: all-or-nothing review, proved by a break test.
  - #8: the ID is `external_ref`; the parser is pure, so running it twice gives the same output.
- **Failure modes:**
  - encrypted → `needs_password`;
  - no text layer / scanned pages → `unreadable` (the caller routes to `statement_scan_llm`);
  - unknown layout → `detectAirtelLayout` false (the caller routes to `statement_lines_llm`);
  - a malformed row → `amount_unparsed` → whole-statement review.

  Nothing is written, so a crash leaves no state.
- **Trade-offs:** token order over x-boundaries (robust to merged items; a wrong glued split is caught by arithmetic) vs fixed x columns (breaks on merged items and on other Airtel template widths). Rejected: sending Airtel PDFs to `statement_lines_llm` (costs money, and the model reads numbers less reliably).

## Cost

No AI calls and no WhatsApp sends. Spend cap for this session: USD 0.

## Steps

- [x] 1. Clean the 3 leaked counterparty cells in `airtel-01.expected.csv` and note it in `evals/samples/README.md` (check: the s27 prototype reports 0 row diffs).
- [x] 2. Add `pdfjs-dist@6.5.438` (exact) to `packages/ai`; try `ignoredOptionalDependencies` for `@napi-rs/canvas`; record V73 (license, engines, size, npm URL, date) and close Q21's text part in facts.md (check: `pnpm install` ok; `pnpm typecheck` 0).
- [x] 3. `packages/ai/src/pdf/pdf-text.ts` + subpath export `@kitabo/ai/pdf` (check: a CI test builds a minimal one-page PDF in code and gets its text items with positions; locally airtel-01 gives 4 pages).
- [x] 4. Widen `prompt_version` / `model_amount_minor` to nullable in the statement types (check: existing `pnpm test` stays green, 582).
- [x] 5. `packages/ai/src/extractors/airtel-pdf.ts`: `detectAirtelLayout` + `airtelPdfText`, with synthetic fixtures (fake names) in `packages/ai/test/airtel-pdf.test.ts` covering: merged amount items, glued numbers, a row split across pages, a `T`/`/A` wrap, `null` type, a deposit worded "to X" = in, the summary block, a 2-token row → review, a tampered balance → review, printed totals disagree → review, unknown layout → not detected (check: tests pass).
- [x] 6. Local sample test `packages/ai/test/airtel-01.sample.test.ts` (skips when the file is absent, so CI skips it): 57 rows × 7 columns equal the expected CSV (UTC+3 offset applied in the test), and the totals, opening, closing and count equal the JSON. On mismatch it reports only the row number and column name, never values (check: passes locally).
- [x] 7. Breaks: (a) disable the running check → the tampered-balance test fails → restore; (b) take direction from wording → the sample and deposit tests fail → restore (check: FAIL → PASS for both).
- [x] 8. Full checks: `pnpm lint && pnpm typecheck && pnpm test`; the api bundle builds and contains no `pdfjs`; docker build + `/health` 200.
- [x] 9. Close-out: aip §3 "As built (B11)" line, context-map B11 row, a proposed ai.md gotcha line (ask first), memory.md, sessions.md.

## Files

- Create: `packages/ai/src/pdf/pdf-text.ts`, `packages/ai/src/extractors/airtel-pdf.ts`, `packages/ai/test/pdf-text.test.ts`, `packages/ai/test/airtel-pdf.test.ts`, `packages/ai/test/airtel-fixtures.ts`, `packages/ai/test/airtel-01.sample.test.ts`.
- Change: `packages/ai/package.json` (dep + `./pdf` export), `packages/ai/src/extractors/statement-engine.ts` (nullable fields, new review reason), `packages/ai/src/index.ts` (export the parser, not the reader), `pnpm-lock.yaml`, root `package.json` (only if the optional-dep setting lives there), `docs/facts.md`, `docs/architecture/ai-pipeline.md`, `docs/context-map.md`, `memory.md`, `docs/history/sessions.md`. Local only (git-ignored): `evals/samples/airtel/airtel-01.expected.csv`, `evals/samples/README.md`.

## Acceptance criteria

- WHEN airtel-01.pdf is parsed KITABO SHALL return 57 candidates equal to the expected CSV on every column, and credits 147,062, debits 505,770, opening 358,756, closing 48.
- WHEN any row fails the running check, or the printed totals disagree with the sums, KITABO SHALL mark every candidate `needs_review` with `reconciliation_failed`.
- WHEN a row's wording says "Deposit to" but its amount is in the Credited column KITABO SHALL record it as money in.
- WHEN the PDF is encrypted KITABO SHALL return `needs_password` without reading rows.
- WHEN the layout is not Airtel's KITABO SHALL report it as not detected, so the caller can use the fallback extractor.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0, test count 582 + new tests.
- `pnpm --filter @kitabo/ai exec vitest run test/airtel-01.sample.test.ts` → passes locally (57 rows).
- API bundle builds; `grep -c pdfjs` on the bundle → 0. Docker build + `/health` 200.
- **Proves an invariant by breaking it:** step 7(a), invariant 7. With the running check skipped, a statement with one tampered balance would be accepted, and the test fails. Restore → passes.

## Risks and open questions

- Only one Airtel sample: other months or templates may differ (column widths, repeated table headers, a different summary order). Q10 stays open for 4 more.
- pdfjs on Vercel and in Docker is not exercised until B20 wires the reader into the api. Q21 stays open for that part and for password decryption with a real encrypted file.
- Glued numbers without commas (e.g. two amounts under 1,000) are ambiguous. Reconciliation catches a wrong split, but the statement then goes to review rather than being read correctly.

## Progress

- 2026-12-15 · session 27 · plan written; spike and prototype in the scratchpad (not repo code); B12 committed as PR #12; approved ("build now"); steps 1–8 built and checked; step 9 docs. Not committed.

## Result

Shipped the PDF half of B11: `readPdfText()` (pdfjs-dist 6.5.438, behind `@kitabo/ai/pdf`), `airtel_pdf_text@1.0.0` (`detectAirtelLayout`, `airtelPdfText`, `splitAmountTokens`), and check 4 (printed totals) in `reconcileStatement`. Statement types now allow `prompt_version` / `model_amount_minor` to be null and carry an optional `occurred_local`.

Differences from the plan:
- pdfjs 6 has no `isEvalSupported` option (no eval left in the build), so the option was dropped.
- `@napi-rs/canvas` was skipped with `ignoredOptionalDependencies` in `pnpm-workspace.yaml`; pnpm's docs mark the setting deprecated but supported.
- The parser is exported from the package index (it imports only types from `pdf/`); the bundle grep confirmed no pdfjs.
- While fixing the expected CSV, a first regex also cut the ID and amount fields from 2 of the 3 rows. They were restored from the original values, and the prototype re-check showed 0 diffs, with 7 fields on all 58 lines.

Evidence:
- `pnpm lint` → exit 0; `pnpm typecheck` → exit 0.
- `pnpm test` → 47 files / 614 passed (582 + 32 new; in CI the sample test skips).
- `vitest run test/airtel-01.sample.test.ts` → 1 passed (57 rows × 7 columns, totals, opening, closing, last 3 digits; reconciled; none needs review).
- Break (a), reconciliation ignored → 4 failed; restored → 24 passed. Break (b), direction from wording → 6 failed (including the sample); restored → 25 passed.
- `pnpm --filter @kitabo/api build` → 0; bundle 1,765,083 bytes, `pdfjs` hits 0.
- `docker build -f infra/docker/api.Dockerfile -t kitabo-api:b11 .` → exit 0; `docker run` (dummy non-system env) `/health` → 200; the image holds `pdfjs-dist@6.5.438` and no `@napi-rs/canvas`.

The one prompt that would have produced this in one pass: "Build the Airtel PDF statement parser as B11 (PDF part) with pdfjs-dist 6.5.438 behind a subpath export; fix the 3 page-split counterparty cells in airtel-01.expected.csv; samples are git-ignored, so the sample test must skip in CI."

## What we learned

Parse by structure and check by arithmetic. Text objects plus token order survive merged and glued columns, and any wrong split is caught by the running balance rather than trusted. Expected files are data too: one generated from a naive extraction carried the same page-split bug the parser had to avoid.

## Next session

`Commit B11 (PDF part) and open its PR on the user's say. Then B13 (text/SMS extractors): load its context-map row and plan first. B11 CSV part waits for an Airtel CSV sample (Q10).`

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

**PDF part done (s27):** lint + typecheck 0; `pnpm test` 47 files / 614; airtel-01 sample 57/57 rows + totals (local); breaks (a) 4 FAIL, (b) 6 FAIL → PASS; api bundle 0 pdfjs; docker `/health` 200; PR #13 CI green (run 49496037184), merged `9c7e992`. CSV part needs a sample (Q10); **Q45 fix (s71):** `@1.0.1`, `pnpm test` 102 / 1,469, break 2 FAIL → PASS, stored source 57/57 reconciled (local), not committed
