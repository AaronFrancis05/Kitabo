# B13 follow-up · Real SMS patterns, currency per candidate, notices (Q35)

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Add SMS patterns from evals/samples/sms (Q35). Plan first: covers airtelmoney money_out and AirtelCard card_load; a currency per candidate; non-transaction SMS (reminders, adverts) via pack data or a text_message@2 prompt."
**Builds on:** [B13](B13-text-sms-extractors.md) (`sms_regex` engine, `text_llm`, `parseTypedAmount`; merged PR #14, `9a6577d`) · **Gate:** none · **Branch:** `b13-sms-patterns` (from `main` at `9a6577d`)

## Goal

When an owner forwards an Airtel Money "SENT UGX …" SMS or an AirtelCard "card loaded with UGX …" SMS, Kitabo reads it with no model call. The candidate gets the provider's transaction ID (for B16's exact de-dup), the fee kept apart from the amount (invariant 6), the balance and an ISO currency. A forwarded loan reminder, limit change, advert or failed-payment SMS is recognised as a **notice**, so no transaction is recorded. Known wordings are matched from pack data; unseen wordings are caught by a new `text_message@2` prompt with a `notice` intent. Every candidate, from SMS or typed text, carries a currency that code worked out, never the model.

## Out of scope

- Patterns for SMS we have no sample of: MTN "you have received" and "you have sent", Airtel money-in (Q35 stays open for them). No guessed formats.
- Transaction patterns for loans (Quickloan received or repaid, Zenka repayment) and for AirtelCard USD payments (C05). These go to `text_llm` v2. Q03/Q04 (one loan, two SMS) is a B16 de-dup case.
- Creating the transfer pair, the fee row and the accounts from a candidate: B15 (kind), B16 (pairing, de-dup), B20 (writes).
- Replying to a notice on WhatsApp: B20. This plan only returns `intent: "notice"`.
- The eval harness: B17. Real samples are used by a **local-only** test (no network); the live model run uses invented messages.

## Decisions

- **Non-transaction SMS: both layers** (user, s30). Pack `notices[]` patterns for the wordings we've seen (free, exact), plus a `text_message@2` prompt with a `notice` intent for wordings we haven't seen.
- **Card load: a transfer hint** (user, s30). The `airtel_card_load` pattern carries `kind_hint: "transfer"`, `direction: "in"` and `provider: "airtel_card"`. B15/B16 pair it with the wallet leg (invariant 6).
- **Branch:** B13 merged (PR #14), so this is a new branch `b13-sms-patterns` from `main`. It carries the uncommitted memory.md and sessions.md updates (user, s30).
- Default: **every pattern is anchored to the whole trimmed message** (`^…$`, enforced by the validator). An SMS with an owner's note or extra text around it goes to `text_llm`. That costs a call, but text the regex didn't read can't ride along (invariant 10).
- Default: **currency per candidate, from code.** Each SMS pattern must have a `(?<currency>…)` group, and the fee and balance reuse it as `\k<currency>` wherever the SMS prints a code. For typed text, `splitCurrency(amount_text)` in domain finds a leading ISO code that is in `currencies.json` or a local UGX mark (`UGX`, `USh`, `Shs`, `Sh`, `/=`). No mark gives the business currency from `ctx`. An unknown code (for example `KES 500` while KES isn't in the table) gives review reason `currency_unknown` and no amount. The exponent comes from the table, so `TextContext.exponent` is replaced by `TextContext.currency`.
- Default: **USD is added to `currencies.json`** (exponent 2) only after checking it against the SIX ISO 4217 list (the source UGX already cites). It is recorded as a V fact. If it can't be verified, USD stays out and C05-style messages go to review as `currency_unknown`.
- Default: **SMS dates.** A pattern with an `occurred` group declares `occurred_format` (`DD-MM-YYYY HH:mm` for AirtelCard). Code parses the date part strictly and applies the B13 bounds (`date_in_future`, `date_older_than_90d`). The time is not trusted, because AirtelCard times run about 1 hour behind the phone (new Q37), so `time_known` stays false. A printed time within 1 hour of midnight adds `date_near_midnight`, because the day itself may be off by one. A pattern with no date (Airtel Money sent) uses the WhatsApp arrival date. That is recorded as `date_source: "arrival"`, a signal for B15 and not a review reason.
- Default: **new candidate fields:** `currency`, `provider` (null from `text_llm`), `kind_hint` (`"transfer"` or null), and `date_source` (`"text" | "sms" | "arrival"`). `external_ref` is the digits only (`#1234` → `1234`). The card's masked digits are never captured (invariant 12).
- Default: **notice result:** status `ok`, intent `notice`, no candidates, plus `notice: { pattern_id, reason }`. The reasons are `loan_reminder | loan_notice | limit_change | advert | failed_payment`. Order: transaction patterns, then notices, then `text_llm`.
- Default: **`text_message@2`** adds intent `notice` and replaces `amount_minor` with `amount_number`: a plain decimal as the model reads it (`"300000"`, `"23.60"`). Code compares it after scaling by the code-derived currency's exponent, so the cross-check works for USD too. v1 stays in the registry unchanged.
- Default: **versions:** `sms_regex@1.1.0` and `text_llm@1.1.0` (prompt `text_message@2`, schema `text_message@2`).
- Default: **live run:** about 20 invented messages on Groq (free tier, USD 0; session cap USD 0.10). Real samples are never sent to a model, even anonymised: they hold the owner's real amounts and TIDs.

## Context

- Invariants touched (CLAUDE.md #): 3 (currency + exponent per amount), 4 (SMS date parsed, clock never read), 5 (versions), 6 (fee apart, transfer hint), 7 (new review reasons), 8 (external_ref for de-dup), 10 (anchored patterns, untrusted text), 12 (no card digits, phones tokenised), 14 (patterns and currencies are dated pack data), 15 (calls through `run()`).
- ADRs: 0008 §6, 0010, 0012, 0016.
- Doc sections: aip §4.3 and §7.3; dom §4 (kinds table: `transfer`, `fee`) and §7 (de-dup by `external_ref`); SEC-33, SEC-35.
- Facts: V36 (UGX exponent), V67, V71; Q34, Q35, Q36; new Q37 and new V74 (USD) / V75 (SMS formats seen).
- Area rules: `.claude/rules/ai.md`.
- Samples: `evals/samples/sms/sms-samples.txt` (git-ignored; 39 SMS, labelled with KIND). Read it at build time; never copy real TIDs, amounts or names into committed tests.
- Code: `packages/ai/src/extractors/{sms-regex,extract-text,text-llm,text-types,text-message-schema}.ts`, `packages/ai/prompts/text_message/v1.md`, `packages/domain/src/parse-amount.ts`, `packages/country-packs/{currencies.json, ug/sms-patterns.json, src/index.ts}`.

## Design

- **Pack data, `ug/sms-patterns.json`:**
  - `patterns[]`: `{ id, provider, regex, direction, kind_hint, occurred_format, source, checked, verified }`. Groups: `amount` and `currency` (required); `external_ref`, `counterparty`, `phone`, `fee`, `balance` and `occurred` (optional).
  - `notices[]`: `{ id, provider, regex, reason, source, checked, verified }`. A notice captures no groups.
  - The validator (`validateSmsPatterns`) checks: Zod shape; unique ids across both lists; each regex compiles; anchored `^…$`; required groups; no unknown groups; `occurred_format` present exactly when there is an `occurred` group.
- **Patterns (drafts; the exact regexes are fixed at build time against all samples):**
  - `airtel_money_sent` (A01–A11), out: `^SENT (?<currency>[A-Z]{3}) (?<amount>…) to (?<counterparty>.+?) on (?<phone>\d{9,12})\. Fee \k<currency> (?<fee>…) Bal \k<currency> (?<balance>…)\. TID (?<external_ref>\d{6,20})\.?(?: Send using MyAirtel App https?://\S+)?$`
  - `airtel_card_load` (C01–C03, C06), in, transfer: `^SUCCESS\. TID #(?<external_ref>\d{3,20})\. Your card \*\d{4} has been loaded with (?<currency>[A-Z]{3}) (?<amount>…) on (?<occurred>\d{2}-\d{2}-\d{4} \d{2}:\d{2})\. New card bal: (?<balance>…)\.$`
  - Notices:
    - `mtn_momoadvance_unpaid` (M01, M04–M06, M09) and `mtn_momoadvance_outstanding` (M10): `loan_reminder`;
    - `mtn_momoadvance_limit` (M03): `limit_change`;
    - `mtn_momoadvance_advert` (M02, M07, M08) and `airtel_quickloan_advert` (Q01): `advert`;
    - `zenka_due` (Z02–Z06): `loan_reminder`;
    - `zenka_extended` (Z01): `loan_notice`;
    - `airtel_card_failed` (C04): `failed_payment`.
  - Left to `text_llm` v2: Q02–Q04, Z07, C05.
- **Flow (`extractText`):** trim and length check → `smsRegex` (transaction patterns) → `smsNotice` (notice patterns) → `textLlm` (v2). Nothing else changes; still pure, with no DB writes and no logging of text.
- **Data:** no migration. **Contracts:** none. The `TextCandidate` and `TextExtraction` shapes gain the fields above (internal to `packages/ai`; B15/B20 aren't built yet).
- **Invariants:**
  - #3: the amount is a `bigint` scaled by the code-derived currency's exponent. Fee and balance share the candidate's currency through `\k<currency>`; the AirtelCard balance prints no code and takes the amount's.
  - #6: the fee stays in `fee_minor` and is never added to the amount; card load → `kind_hint: "transfer"`.
  - #7: new review reasons `currency_unknown`, `date_near_midnight`; code never fixes a value.
  - #10: anchored patterns; the model never picks the currency, provider or kind hint.
  - #14: every pattern and notice is dated with its source; USD only with a checked source.
- **Failure modes:**
  - A real transaction SMS matching a notice pattern would be silently dropped. Mitigation: notices are anchored whole-message wordings, a local test runs every sample against both lists, and B20 tells the owner "nothing recorded: looks like a reminder", so they can correct it.
  - A changed provider wording misses its pattern and falls through to `text_llm`. That costs one call; nothing is lost.
- **Trade-offs:**
  - Anchored over unanchored: we chose safety and exact provenance over a free read of SMS with an owner's note attached.
  - Pack notices + v2 over either alone: exact and free for known senders, with model coverage for the rest.

## Cost

- Matched SMS and notices: USD 0 (no call).
- `text_llm` v2 per message: about the same as v1 (about USD 0.0004 on gpt-oss-20b at list price, V67).
- This plan's real spend: one live Groq run, about 20 calls, free tier: **USD 0**. **Session cap: USD 0.10.** No Anthropic spend. No WhatsApp sends.

## Steps

- [x] 1. Facts: check USD's minor unit on the SIX ISO 4217 list (web-fetch agent) → V74 or an open question; V75 = SMS formats seen (source: user samples, s30); Q35 narrowed to MTN and Airtel money-in; new Q37 (AirtelCard SMS time offset). (check: rows present, each with a source and date)
- [x] 2. Domain: `splitCurrency(text, table, fallback)` → `{ currency, rest }` or `unknown_currency`; local UGX marks map to UGX. Tests: `UGX 25,000`, `USD 23.60`, `sh.300,000`, `45,000/=`, `KES 500` (unknown), `300k` (fallback), `$5` (unknown unless `$` is mapped: not mapped). (check: domain tests pass)
- [x] 3. `currencies.json` + USD if V74 holds; country-packs types for patterns v2 (`kind_hint`, `occurred_format`, `notices`). (check: typecheck 0)
- [x] 4. Validator v2 in `sms-regex.ts`: anchoring, the `currency` group required, `occurred_format` pairing, notices. Tests with bad fixtures: unanchored, no currency group, groups in a notice, duplicate id across the lists. (check: tests pass)
- [x] 5. `smsRegex` v1.1.0: currency + exponent from the table, `currency_unknown`, `provider`, `kind_hint`, `date_source`, strict SMS-date parse + bounds + `date_near_midnight`, `external_ref` digits; `smsNotice()`. Tests on **invented** SMS of the same shape. (check: tests pass)
- [x] 6. Write the patterns and notices in `ug/sms-patterns.json` (dated, sourced, `verified: true`). Local-only test `sms-samples.local.test.ts` (skips when the file is absent, like airtel-01): every A sample → `airtel_money_sent` with amount, fee, balance and TID parsed; every C01–C03 and C06 → `airtel_card_load`; every notice-labelled sample → its notice; Q02–Q04, Z07 and C05 → no match. It prints counts only. (check: local test passes, 38/38 routed as expected; the file holds 38, not 39)
- [x] 7. `text_message@2` schema + `prompts/text_message/v2.md` (`notice` intent with definitions; `amount_number`; the currency code copied inside `amount_text`), then `pnpm ai:prompts`. (check: prompt and schema tests; same system hash for two tenants; no date or `{{` in the system prompt)
- [x] 8. `textLlm` v1.1.0: v2 parsing, `splitCurrency`, `amount_number` agreement scaled by exponent, `currency` and `date_source` on candidates, intent `notice` → status `ok`, no candidates. `TextContext.exponent` → `currency`. Update the fixtures in `test/fixtures/text/cases.json` (+ notice, USD and unknown-currency cases). (check: fake-LLM tests pass)
- [x] 9. `extractText` routing: pattern → notice → LLM; zero `run()` calls for patterns and notices. **Breaks:** (a) remove the anchoring check → the "SMS + appended injection" test FAILs (it must fall through to `text_llm`); (b) skip the currency-table check → the `currency_unknown` test FAILs. Restore → PASS. (check: FAIL→PASS for both)
- [x] 10. Live: about 20 invented messages on Groq via `extractText` with v2: unseen-wording reminders and adverts → `notice`, loan received/repaid → `record_transaction`, a USD card payment → USD amount code-confirmed (if V74 holds). Counts only. (check: `pnpm test:ai-live` passes; USD 0)
- [x] 11. Docs: aip §4.3 (as built: patterns, notices, anchoring, currency), §3 versions; context-map B13 row (+ this plan, `text_message/v2.md`); one ai.md gotcha if needed. (check: links resolve)
- [x] 12. Close-out: `pnpm lint && pnpm typecheck && pnpm test`, the api bundle build, docker `/health`, `pnpm db:test` + `pnpm test:api-db` sanity (no migration). (check: all exit 0)

## Files

- Create: `packages/ai/prompts/text_message/v2.md`; `packages/ai/test/sms-samples.local.test.ts`; new test cases (sms-regex, sms-notice, split-currency).
- Change: `packages/country-packs/{currencies.json, ug/sms-patterns.json, src/index.ts}`; `packages/domain/src/{parse-amount.ts, index.ts}`; `packages/ai/src/extractors/{sms-regex, extract-text, text-llm, text-types, text-message-schema}.ts`; `packages/ai/src/{index.ts, prompts.generated.ts}`; `packages/ai/test/fixtures/text/cases.json` and the live case; `docs/architecture/ai-pipeline.md`; `docs/facts.md`; `docs/context-map.md`.

## Acceptance criteria

- WHEN an owner forwards an Airtel Money "SENT" SMS, KITABO SHALL read the amount, fee, balance, counterparty, a phone token and the TID with no model call, and SHALL keep the fee apart from the amount.
- WHEN an owner forwards an AirtelCard "loaded" SMS, KITABO SHALL produce an `in` candidate with `kind_hint: "transfer"`, the TID, and the SMS date checked by code.
- WHEN a forwarded SMS is a known reminder, limit change, advert or failed payment, KITABO SHALL return intent `notice` and record nothing, with no model call.
- WHEN an unknown SMS is a notice, KITABO SHALL (through `text_message@2`) return intent `notice` with no candidates.
- WHEN any candidate is produced, KITABO SHALL attach an ISO currency derived by code. It SHALL send the candidate to review with `currency_unknown` when the code isn't in the pack's currency table.
- WHEN an SMS matches a pattern but has extra text before or after it, KITABO SHALL NOT use the pattern.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test`: exit 0, test count above 768.
- The local samples test: 38/38 routed as expected (run locally; the file is git-ignored, so it skips in CI).
- `pnpm test:ai-live` (Groq): passes, counts only, USD 0.
- **Proves an invariant by breaking it:** step 9 (a) for #10 and (b) for #3, each FAIL→PASS.

## Risks and open questions

- Each pattern is built from one owner's phone. Other owners' Airtel SMS (other app versions, another advert text) may differ. A miss costs one call; it never records a wrong value.
- Z01 ("loan has been extended … Pay UGX <amount> by …") is treated as a notice. Any extension fee would come in its own MoMo SMS. If owners say otherwise, move it to `text_llm`.
- Q37: why AirtelCard times run 1 hour behind the phone (provider server in UTC+2?). Until it is answered, the time is never trusted.
- Owners may write `$` for dollars. It is not mapped (it would be a guess), so `$` amounts fail to parse and go to review.
- Prompt v2 is tuned on invented messages only; B17 evals are the real gate.

## Progress

- 2026-12-15 · session 30 · plan written (review). B13 found merged (PR #14, `9a6577d`); branch `b13-sms-patterns` created from `origin/main`.
- 2026-12-15 · session 31 · approved by "build … step 1 onwards". Steps 1–9 done: V74 (USD, 2 minor units, SIX list fetched), V75, Q35 narrowed, Q37. The sample file holds **38** SMS, not 39 (A11 + C6 + Q4 + M10 + Z7): 38/38 routed as expected. Samples found two things the drafts missed: "Bal UGX 0" (balance and fee may be zero; the amount still may not) and Q01's `http://` link. Packages/ai 23 files / 399 tests; break (a) 6 FAIL, (b) 2 FAIL → PASS.

- 2026-12-15 · session 32 · committed `7d8ce35`, PR #15. Then **follow-up 2 (money-in, V76)** on the user's direct instruction ("add patterns for the new T and R messages, with a test for each"; no separate plan): see Result.

## Result

- Built steps 1–12 in session 31. Forwarded Airtel Money "SENT" and AirtelCard "loaded" SMS are read with no model call (amount, fee apart, balance, TID digits, phone token, currency; card load = `in` + `kind_hint: "transfer"` + strict SMS date). Eight pack notices cover the reminder, limit, advert, extension and failed-card wordings seen. Unseen wordings go to `text_llm@1.1.0` / `text_message@2`, which adds intent `notice` and `amount_number`. Every candidate carries a code-derived currency; unknown codes go to review as `currency_unknown`.
- Checks: lint 0; typecheck 0; `pnpm test` 58 files / 857 passed (was 768); local samples 38/38 routed as expected; `pnpm db:test` 22 files / 736 PASS; `pnpm test:api-db` 3 files / 14 passed; api bundle builds; docker `kitabo-api:b13-sms` build 0, `/health` 200 (dummy non-system env). Breaks: (a) no anchoring → 6 FAIL (validator + the alternation-escape routing test), (b) unknown currency falls back to UGX → 2 FAIL; restored → 72 PASS.
- Live Groq (`openai/gpt-oss-20b`, free tier): 3 runs. Run 1 hit the 120 s test timeout (rate limits; per-test timeout raised to 600 s). Run 2: 19/20, `loan_received` came back as `notice`. The unreleased v2 prompt was tightened ("a notice never says money was sent, deposited…; a loan credited to the account is record_transaction"). Run 3: 20/20, 18 calls (2 pack messages made none), 0 retries, list price 5,476 micro-USD; free tier = **USD 0**.

- **Follow-up 2 (s32, money-in, V76):** `sms_regex@1.2.0`, with 13 new patterns (7 MTN, 6 AirtelMoney). New `clock_trusted` per pattern: printed times matched arrival on T11, R09, R10, R13 and R14, so only AirtelCard keeps the near-midnight flag. Two new date layouts. Reason and Message free text are matched, never captured. Phone guard: an unrecognised number is dropped, not kept raw (it had been possible since v1.1.0), and a 9-digit `7…` gets its 0. T14's balance (`.06` UGX) goes to review, never rounded (Q39). NOT COVERED types stay in Q35 (no invented patterns; tests prove they reach text_llm).
  - Checks: lint 0; typecheck 0; `pnpm test` 59 files / 885 passed (was 857); local samples **71/71** routed as expected (38 + 33), each matching at most one pattern; api bundle builds. Breaks: (a) phone guard removed → 1 FAIL; (b) the `(?!MTN MOMO VIRTUAL CARD )` lookahead removed → local test FAIL ("T07: matches 2 patterns"); restored → PASS. Not run: `pnpm db:test`, `pnpm test:api-db`, docker (no DB or API code changed); live model (no prompt change).
  - For B16 (user): de-duplicate on provider + ID + message type, never the ID alone. Today's key `unique(business_id, account_id, external_ref)` (dom §7, invariant 8) would reject T13 next to T12, so B16 needs an ADR and an index change.

## What we learned

- Real samples beat drafts: "Bal UGX 0" (fee and balance may be zero, the amount may not) and an `http://` link were both missed by the plan's draft regexes.
- A textual `^…$` check alone is not anchoring: `^a|b$` passes it. Compiling as `^(?:…)$` closes that, and is what break (a) proves.
- The model tends to read "loan" as a notice; the prompt has to say that a loan paid into the account is money moving.

- A transaction ID is not an event ID: MTN reuses one ID for the payment and the automatic loan movement behind it.
- First-match pattern order hides overlaps. A check that every sample matches at most one pattern catches them; break (b) proves it.

## Next session

- Commit and open the PR for `b13-sms-patterns` (on the user's word), then B15 (categoriser + confidence), which consumes `kind_hint`, `date_source` and `currency`.
- Still open: MTN and Airtel money-in SMS (Q35), the AirtelCard time offset (Q37), Anthropic live runs (B08 step 12, B12 step 14).
