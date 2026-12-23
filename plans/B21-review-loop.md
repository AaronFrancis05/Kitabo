# B21 · Review loop + learned rules

Status: done

**Request:** "B20 is merged (edf8872). Start B21 (review loop + learned rules): load its context-map row and plan it."
**Builds on:** B15 (categoriser, rule stages, `BusinessRule`), B16 (dedupe), B18 (webhook, Messenger, `sendButtons`), B19 (onboarding row = contact → business + profile), B20 (books pipeline, `wa.summary`, password intercept) · **Gate:** none · **Branch:** `b21-review-loop`

## Goal

After an upload, the owner answers Kitabo's unsure items on WhatsApp with one tap: "I think it's a Sale. Right?" **[Yes] [No, change] [Not mine]**. Each answer confirms, re-kinds or rejects the transaction, with an audit trail. When the owner gives the same answer twice for the same counterparty, Kitabo asks "Always treat money from Mukasa as your own money?" A yes creates a business rule, and later uploads from that counterparty are categorised by it.

## Out of scope

- The web review queue (F08), and picking a precise expense category (rent, wages…). WhatsApp offers kinds only, and the category becomes the pack default for that kind. The web lets the owner refine it.
- Reopening a confirmed row and undoing a rejection (flows §9 edges `confirmed → needs_review`, `rejected → needs_review`). These belong to F06/F08.
- Rules over `description_regex`, `amount_range` and account (B15 decision 8 still skips regex). B21 creates counterparty rules only.
- Applying a new rule to rows already stored. Rules apply to later uploads only.
- `history_agrees` (B15 confidence signal from counterparty history). Now that counterparties exist it could be loaded. Follow-up.
- Rule `hits` / `last_hit_at` counters (web UI, F08). Follow-up.
- Staff or accountant answering on WhatsApp. Only the onboarded owner's contact gets questions (B19 links one contact per business).
- Luganda copy (needs a speaker's review, as in B19).

## Decisions

Answered by the user (s66):
- **D1 Question shape: confirm the guess.** Step 1 shows the categoriser's guess, with [Yes] [No, change] [Not mine]. Step 2 (after "No, change") offers 3 kinds by direction: money in **[Sale] [Loan] [My own money]** (`sale`, `loan_in`, `capital_in`). Money out **[Stock] [Expense] [My own use]** (`stock_purchase`, `expense`, `drawing`). The category is the pack default for the chosen kind (ug `categories.json`: sales, loan_received, owner_capital, stock, uncategorised, owner_drawings). Typed answers count too: the button title, its number, or a short word (B19's `fold`/`pick` pattern). Other kinds (`other_income`, `loan_repayment`, `transfer`, `fee`) are for the web. Because: 1 tap in the common case, and room for "Not mine".
- **D2 Rule trigger: ask at the 2nd identical answer, never silent.** After the owner's 2nd answer giving the same kind + category for the same counterparty, Kitabo asks [Yes] [No]. Yes creates the rule. No means it never asks again for that counterparty and choice. A rule is never created without a yes. This edits domain §9 ("…or automatically after 2…") and redraws flows §3, and it is recorded as **ADR-0019** (step 1).
- **D3 Pace: one at a time, cap 10.** The first question follows the summary reply, and each answer brings the next one. At most 10 questions are queued per summary, and the rest wait for the next upload or the web (F08). Questions are service messages inside the 24-hour window (V90): no template, no cost.
- **D4 Unreconciled statements: no row questions.** Rows whose hard rules include `reconciliation_failed` are never asked on WhatsApp. The summary already reports the statement. Its copy is checked so it asks the owner to send the original PDF again (step 9).

Defaults I picked (change any at approval):
- **D5 "Same answer" counts confirmations and changes.** Rule-offer count = answers (`confirmed` or `changed`, not `rejected`) for the same counterparty that ended with the same kind + category. Because confirm-the-guess makes most answers "Yes", counting only changes would rarely learn anything. Two "Yes" answers on low-confidence rows are still the owner telling us twice.
- **D6 Counterparty key.** If the phone is known: `phoneHash(PHONE_HASH_PEPPER, e164)` (identity.ts, the dom §9 `phone_hash`). Otherwise, if a name is known: `HMAC(pepper, "cpname:" + fold(name))` in a new `counterparties.name_key` column. With neither there is no counterparty and no rule offer. B20 never stored counterparties (`counterparty_key` is always null). B21 computes the key in `plan.ts` and `books_write_batch` upserts the counterparty row. Phone wins over name when both are known.
- **D7 Questions live in `private.review_questions`** (system table, like ADR-0018's WhatsApp tables, not exposed to `authenticated`). Answers live in a new **`public.corrections`** (business data, RLS, readable by owner + accountant, written only through definer functions). `categorization_rules` gains `created_from_correction_id` (already named in dom §9).
- **D8 Button ids:** `rv:<question_id>:<a>` with `a` ∈ `y` (yes), `c` (change), `x` (not mine), `k:<kind>` (step 2), `ry`/`rn` (rule yes/no). The id is untrusted (invariant 10). It is parsed strictly, and anything else is `other`. The question id is a random uuid, and it is checked against the sender's business **and** wa_user **and** expected step **and** `needs_review` (SEC-07).
- **D9 Stale or foreign taps.** A tap on a question that is already answered, or whose row is no longer `needs_review`, gets "I already have your answer for that one." A tap whose question belongs to another business or contact gets no reply, plus a `warn` log (ids only).
- **D10 Typed text while a question is open.** It is an answer only if it folds to one of that step's typed answers. Anything else goes on to the upload path as today (a book line). The password intercept (B20 D2) still runs first.
- **D11 Audit.** Each answer writes `audit_log(actor_kind 'user', actor_id = contact's profile_id, action 'transaction.reviewed' | 'categorization_rule.created')` with redacted before/after (kind, category code, status). Confidence and signals are left as computed: the answer is recorded in `corrections`, not by overwriting the model's proof.
- **D12 Backlog.** `review_plan` picks from all of the business's open `needs_review` rows (not merged, not reconciliation_failed, never asked), oldest first, up to 10. Earlier `queued` questions not yet sent are expired first. A backlog drains over later uploads.

## Context

- Invariants touched (CLAUDE.md #): 1, 9 (context map); also 8, 10, 12, 13.
- ADRs: 0004 (RLS/roles), 0015 (private infra tables), 0018 (WhatsApp system tables), new 0019 (D1, D2).
- Doc sections: flo §3, §9; dom §5, §9; aip §6, §7.3; thr SEC-07, SEC-26.
- Facts: V90 (reply buttons: ≤ 3, id ≤ 256, title ≤ 20, body ≤ 1024, service messages only).
- Code read: `apps/api/src/system/whatsapp/onboarding/{handler,input}.ts` (dispatch, `fold`, `pick`), `books/ingest.ts` (`routeUpload`, password intercept), `books/summary.ts` (claim, counts, copy), `books/plan.ts` (drafts, `cat.counterparty_key`), `books/jobs.ts:243` (`businessRules: []`), `whatsapp/{messenger,send,identity}.ts`, `packages/ai/src/categorise/{types,rules}.ts`, migrations B04 (`transactions_guard`, `categorization_rules`, `counterparties`), B20 (`books_write_batch`).

## Design

- **Principle:** the owner's answer is the only thing that moves an unsure row. Every tap is resolved server-side against the sender's own business and the row's current state, never trusted from the button.
- **Data** (migrations `2026121910000N_b21_*`):
  - `counterparties.name_key text` (hex, 64), unique `(business_id, name_key)` where not null. Check: `phone_hash is not null or name_key is not null`. The existing table is empty everywhere (B20 never wrote it); step 2 checks that before the migration.
  - `public.corrections(id, business_id, transaction_id, counterparty_id?, answer 'confirmed'|'changed'|'rejected', before_kind, before_category_id?, after_kind?, after_category_id?, answered_by profile?, channel 'whatsapp', created_at)`, composite FKs on `(business_id, …)`. RLS on: select for `owner, accountant`. No insert/update/delete for `authenticated` (writes go through definer functions). Index `(business_id, counterparty_id, after_kind, after_category_id)`.
  - `categorization_rules.created_from_correction_id uuid` FK `(business_id, …) → corrections`.
  - `private.review_questions(id, business_id, wa_user_id, transaction_id, step 'guess'|'change'|'rule', state 'queued'|'asked'|'answered'|'expired', guess jsonb {kind, category_code}, wa_message_id?, answer?, answered_inbound_id? unique, created_at, asked_at?, answered_at?)`. At most one `asked` per wa_user (partial unique index).
  - Definer functions (`security definer`, `search_path=''`, granted to the system role only, as B19/B20):
    - `review_plan(p_business, p_wa_user)` → expires old `queued`, inserts up to 10 `queued` (D12), returns the count.
    - `review_next(p_wa_user)` → if none `asked`, moves the oldest `queued` whose row is still `needs_review` to `asked`, and returns what the text needs (amount minor as string, currency, direction, business_date, counterparty display/masked, guess). Otherwise it returns null.
    - `review_answer(p_wa_user, p_question, p_action, p_inbound)` → **SEC-07**: the contact's business comes from `wa_onboarding` (state `first_upload|active`). It requires question.business_id = that, question.wa_user_id = p_wa_user, state `asked`, and the expected step for the action. A replay with the same `p_inbound` returns the stored result. It applies `yes` → confirmed; `x` → rejected; `c` → the question moves to step `change` (still asked); `k:<kind>` → kind + pack-default category, confirmed. It writes `corrections` + `audit_log`, then works out whether to offer a rule (D2, D5). It returns `{result, offer_rule?}`. On `offer_rule` it inserts an `asked` question with step `rule`.
    - `review_rule(p_wa_user, p_question, p_yes, p_inbound)` → same checks. Yes inserts a `categorization_rules` row (`match {counterparty_hash: key}`, set_kind, set_category_id, created_from_correction_id, priority 100) + `audit_log`. No marks the decline (answer `rn`, read by the offer check).
  - `books_write_batch` (replaced): an insert op may carry `counterparty {key, by 'phone'|'name', display_name, phone_masked?}`. The function upserts the row by `(business_id, phone_hash|name_key)` and sets `counterparty_id`.
  - pgTAP: corrections, 4 roles × select/insert/update/delete × own/other tenant. review_questions unreachable for `authenticated`/`anon`. review_answer: cross-tenant question refused, other contact refused, wrong step refused, non-needs_review refused, replay same result, the status edge goes through `transactions_guard`. review_rule: no rule without yes, a decline stops later offers. write_batch: the counterparty is upserted once across two batches.
- **Contracts:** none (no web route). `packages/contracts` is unchanged.
- **Flow:**
  1. `wa.summary` sends the summary (as today), then [transaction] `review_plan` and [queue] `wa.review {business_id, wa_user_id}` keyed by the claim.
  2. `wa.review` handler: [transaction] `review_next` → compose (pure `review.ts`) → [network call] `sendButtons` key `rv:<question_id>:<step>`. Null → done.
  3. Inbound from an onboarded contact (`upload()` in handler.ts): password intercept (B20) → **review intercept**: `interactive` + `rv:` id, or `text` that `pick`s an answer for the open question → [transaction] `review_answer`/`review_rule` → [network call] the reply ("Got it: Sale.") → for `offer_rule`, send the rule question, otherwise [queue] `wa.review` for the next question. The inbound row → `processed`. Anything else → `routeUpload` as today.
  4. `books.extract`: loads `categorization_rules` + categories for the business and maps them to `BusinessRule` (rows with a null `set_kind` or category are skipped and counted), so the categoriser's business-rule stage runs.
- **Invariants:**
  - 1: the business only ever comes from the verified BSUID → `wa_onboarding`. Questions are filtered by business + contact. corrections has RLS, proved by pgTAP.
  - 9: the only status writes are `needs_review → confirmed|rejected` through `transactions_guard`. A stale question is refused before any write.
  - 8: an answer is keyed by `answered_inbound_id`. Sends are keyed `rv:<q>:<step>` and `rva:<inbound>`. `review_plan` is safe to rerun, and `review_next` returns the same asked question.
  - 10: button ids and typed text are parsed strictly. The model is not involved.
  - 12: the text shows `phone_masked` or a cleaned name (`safeText`, ≤ 40 chars), never a raw phone. Logs carry ids/counts.
  - 13: `audit_log` is insert-only.
- **Failure modes:** a send failure leaves the question `asked` without a wamid, and the job retries with the same key. Outside the window the question stays `asked`, and the next `review_plan` expires/re-queues it (D12). A crash after `review_answer` but before the reply: the job reruns, the replay returns the stored result, and the reply key stops a second send. A rule-insert race is stopped by a unique `(business_id, match)` check for counterparty rules.
- **Trade-offs:** the strongest rejected option is putting `rv:<txn_id>:<choice>` straight into the button (flows §3) and skipping a question table. That is simpler, but a tapped id would point at a transaction directly, and there would be no record of what was asked, which step it was at, or what was declined. With a question row, the id is useless outside its business, contact and step.

## Cost

- AI: none for the review loop (taps and typed answers need no model). The live test reuses one upload: about 24 Groq calls, USD ~0.01 (s63 measured 24 calls, USD 0.010). **Session cap: USD 0.05.**
- WhatsApp: about 8 service messages in the live test (summary, 3–4 questions, replies, rule offer), all inside the 24-hour window, no templates.

## Steps

- [x] 1. ADR-0019 (D1, D2), domain §9 learning line, flows §3 diagram redrawn, ADR index (check: link check + `wc -l`) — s67: 0 broken links in 4 files; CLAUDE.md 149, memory.md 99, ADR 41 lines
- [x] 2. Migration 1: `counterparties.name_key` + check, `corrections` + RLS, `categorization_rules.created_from_correction_id`, `private.review_questions`; first `select count(*) from counterparties` local + Frankfurt = 0; pgTAP (check: `pnpm db:test` PASS, new file) — s67: counterparties 0/0 local + Frankfurt (rules 0/0); `migration up --local`; `pnpm db:test` 30 files / 992 PASS (100_b21 58)
- [x] 3. Migration 2: `books_write_batch` upserts counterparties; pgTAP (check: `pnpm db:test` PASS) — s67: `pnpm db:test` 31 files / 1,006 PASS (101_b21 14)
- [x] 4. Measure the airtel-01 counterparty field on the local sample (rows with a phone / a name / neither, counts only). Then the counterparty key in `plan.ts` (D6) + unit tests: phone → phone_hash, name → name_key, neither → null, same name in different case/spaces → same key (check: `pnpm test`) — s67: airtel-01 57 rows: phone 0, name 57, neither 0 (10 names, 5 seen twice+); `pnpm test` 100 / 1,439
- [x] 5. `books.extract` loads business rules (`store.ts` + `jobs.ts:243`) + api-db test: a rule decides kind + category, `category_source` = business rule (check: `pnpm test:api-db`) — s67: `pnpm test:api-db` 10 / 59 (books-extract 11)
- [x] 6. Migration 3: `review_plan`, `review_next`, `review_answer`, `review_rule`; pgTAP for every SEC-07 case above (check: `pnpm db:test` PASS) — s67: `pnpm db:test` 32 / 1,075 PASS (102_b21 69); also relaxes `review_questions_asked` so an unsent queued question can expire, and adds `change_inbound_id`; `review_answer` takes the pack-default category code (invariant 14)
- [x] 7. Pure `books/review.ts`: question/reply/rule text (≤ 600, masked), button ids build/parse, typed answers per step, `UGX 80,000` formatting via `@kitabo/domain` money (check: unit tests incl. a 200-char name and a foreign id → `other`) — s67: review.test 14 passed; typecheck + lint 0
- [x] 8. Wiring: review intercept in handler `upload()`, `wa.review` job (registry, PARKABLE, queue `notify`), `wa.summary` → plan + enqueue (check: unit tests + `pnpm test`) — s67: review-loop 9 + summary hook 1 + wiring tests pass; `pnpm test` 102 files / 1,462 of 1,463 (one 5 s timeout in an unchanged test, a different one each run under load; each passes alone); typecheck + lint 0; adds read-only `review_open` (D10) to migration 3, `pnpm db:test` 32 / 1,078 PASS
- [x] 9. Summary copy for unreconciled statements (D4): asks the owner to resend the original PDF (check: summary unit test) — s67: summary unit 11 passed ("…put its payments aside. Please resend the original PDF."; worst-case summary 596 ≤ 600)
- [x] 10. api-db end-to-end: upload with ≥ 3 needs_review → summary → Q1 [Yes] → confirmed + corrections + audit → Q2 [No, change] [Sale] → Q3 same counterparty + same answer → rule offer [Yes] → rule row → re-upload categorised by the rule; every handler run twice gives no second write/send (check: `pnpm test:api-db`) — s67: books-review api-db 1 passed (every handler twice, foreign tap no change); `pnpm test:api-db` 11 files / 59 of 60 (onboarding phone_taken 5.1 s timeout, passes alone 9/9)
- [x] 11. Full checks: lint + typecheck 0, `pnpm test`, `pnpm db:test`, `pnpm test:api-db`, api build, docker `/health` 200 — s67: lint 0, typecheck 0; `pnpm test` 102 / 1,463; `pnpm db:test` 32 / 1,078 PASS (102_b21 test 58 scoped to business A: api-db runs leave committed rules); `pnpm test:api-db` 11 / 60; api bundle builds; docker `/health` 200 (dummy env)
- [x] 12. Breaks: (a) drop the business check in `review_answer` → SEC-07 pgTAP + api-db FAIL; (b) drop the `needs_review` check → FAIL; (c) drop the corrections select policy → pgTAP FAIL; (d) make `pick` accept any button id → unit FAIL; each restored → PASS — s67 (local DB swaps via `create or replace`, migration files untouched): (a) business check alone was masked by the contact check, so a new pgTAP test moves the contact to B and taps A's question → FAIL; (a2) whole ownership check dropped → pgTAP 50 + api-db books-review FAIL; (b) `review_askable` without needs_review → pgTAP FAIL (confirmed-elsewhere stale, skip, rule offer); (c) policy dropped → pgTAP 3 FAIL (SEC-25 + 2 matrix); (d) `parseButtonId` (the plan's `pick`) accepts any id → unit 3 FAIL (`ob:agree` read as an answer); each restored → `pnpm db:test` 32 / 1,080 PASS, api-db 1, unit 23
- [x] 13. Live (ask first): Frankfurt push + advisors; phone test inside the 24-hour window: upload → questions → answers → rule; cost logged — s67 (user yes): Frankfurt had 0 counterparties + 0 rules; `db push --linked` dry-run = exactly the 3 B21 migrations, applied, `migration list --linked` local = remote (25); advisors security INFO `rls_enabled_no_policy` ×10 (deny-all `private`, incl. `review_questions`) + the existing Auth WARN, performance INFO `unused_index` only; preview `dpl_CNFTJYLztCwHoJHZjxZo9kBkyTFw` (`kitabo-3bzr3znr1`) with `WA_DEV_RECIPIENTS` (sensitive, Preview, re-added from `.env.local` + the active contact, never printed), Meta's alias moved to it: `/health` no bypass 302, bypass 200 `preview` `fra1`; handshake 200; wrong token 403; unsigned POST 401; Vault `kitabo_drain_url` → alias, drain 202. **Phone test BLOCKED:** the user sent a PDF, no webhook POST arrived (Vercel logs), no inbound row; Graph (VPN) answers every call with code 200 subcode 5258005 "API access blocked." for both tokens (V98, Q43). Drain URL restored to the placeholder; 0 AI calls, 0 sends **s68 (Q43 cleared):** `GET /me` + `GET /<phone-number-id>` → 200 with both tokens (VPN); alias `/health` 200 `preview` `fra1` (build `fb5611c` + B21 tree), no bypass 302, unsigned POST 401; Vault `kitabo_drain_url` placeholder → alias + bypass (psql `\getenv`), drain 202. Phone test 00:40–00:55 UTC: new Airtel PDF → inbound `processed`, source `extracted` 70 rows (42 sale/expense with a counterparty, 9 counterparties upserted by name key), summary `read`; 2 rounds (PDF, then a typed line) → 20 questions asked one at a time, 20 [Yes] taps, 20 `corrections` (`whatsapp`), 20 `transaction.reviewed` audit rows, 20 answer replies, 42 sends all `read`, 0 job failures, each tap answered in 1–10 s. **Rule offer NOT verified live:** the new PDF did not reconcile (all 70 rows `reconciliation_failed`, Q45), so D4 rightly kept them out of questions, and every question was an older airtel-01 row written before B21 (no counterparty, so no offer possible). The offer stays proved by the step-10 api-db test only (the user chose to close with the gap). Upload → first reply measured ~2.5–3 min (Q44). AI: 3 Groq `gpt-oss-20b` calls, USD 0.0014. Vault drain URL restored to the placeholder.
- [x] 14. Close-out: Result, SEC-07 status → done, SEC-26 note, registry, sessions.md — s68: threat-model SEC-07 done, SEC-26 B21 note; facts Q43 answered, Q44, Q45; memory.md; sessions.md

## Files

- Create: `docs/adr/0019-review-loop-confirm-guess-rules-on-yes.md`, `supabase/migrations/20261219100001_b21_review_tables.sql`, `…100002_b21_counterparty_write.sql`, `…100003_b21_review_functions.sql`, `supabase/tests/10x_b21_*.sql`, `apps/api/src/system/books/review.ts` (+ test), `apps/api/src/system/books/review-store.ts`, `apps/api/src/system/books/review-job.ts`, api-db test `review-loop`.
- Change: `books/plan.ts`, `books/store.ts`, `books/jobs.ts`, `books/summary.ts`, `books/wiring.ts`, `whatsapp/onboarding/handler.ts`, `jobs/registry.ts`, `docs/architecture/{domain,flows}.md`, `docs/adr/README.md`, `docs/security/threat-model.md` (SEC-07), `docs/context-map.md` (B21 row adds ADR-0019).

## Acceptance criteria

- WHEN a summary is sent and the business has needs_review rows THEN KITABO SHALL send one question for the oldest one, with 3 reply buttons, at most 10 per summary, never for a `reconciliation_failed` row.
- WHEN the owner taps [Yes] THEN KITABO SHALL set the row `confirmed`, write a corrections row and an audit_log row, and send the next question.
- WHEN the owner taps [Not mine] THEN KITABO SHALL set the row `rejected`.
- WHEN a tap names a question of another business or contact, an answered question, or a row no longer needs_review THEN KITABO SHALL change nothing.
- WHEN the 2nd answer with the same kind + category for one counterparty is recorded and no rule or decline exists THEN KITABO SHALL ask whether to always do that, and create a rule only on [Yes].
- WHEN a later upload has a row from a counterparty with a rule THEN KITABO SHALL categorise it by that rule.
- WHEN any review handler runs twice for the same input THEN KITABO SHALL write and send nothing new.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0, test count above 98 / 1,427.
- `pnpm db:test` → PASS, above 29 files / 934.
- `pnpm test:api-db` → above 10 / 58.
- `pnpm --filter api build` → 0; docker `/health` 200.
- **Proves an invariant by breaking it:** step 12 (a): with the business check removed from `review_answer`, the cross-tenant pgTAP case and the api-db "foreign question id" case FAIL. Restored → PASS (invariant 1, SEC-07).

## Risks and open questions

- Whether Airtel PDF rows carry a phone or only a name, and how stable the name is across statements (affects D6). Step 4 measures this on the local airtel-01 sample, with counts only.
- Name keys can merge two different people with the same name in one shop. A rule then misfiles. Mitigation: rules never fire over a hard rule (the review still happens for new big counterparties), and F08 can delete a rule.
- The pack-default category for `expense` is `uncategorised`, so WhatsApp-corrected expenses need the web for detail (accepted, D1).
- Nothing on WhatsApp's behaviour for a tap on a button of an older message: V90 says nothing. The question table makes this safe whatever Meta sends.

## Progress

- 2026-12-17 · session 66 · plan written; approved by the user (build in a fresh session, defaults D5–D12 accepted).
- 2026-12-18 · session 67 · steps 1–12 built and verified; step 13 push + deploy done, phone test blocked by Meta (V98).
- 2026-12-18 · session 68 · Q43 cleared; phone test (20 questions answered live); rule offer not reachable live (Q45); the user chose to close with the gap; close-out.

## Result

B21 is built and live on Frankfurt (3 migrations): the review intercept, `wa.review` and the summary hook. Every acceptance criterion is proved by tests (pgTAP `100`–`102_b21`, unit, api-db books-review with every handler run twice), and 4 breaks FAIL → PASS. Live on a real phone (s68): summary → one question at a time → 20 taps → 20 confirmed rows, 20 corrections, 20 audit rows, 0 job failures, USD 0.0014. **Not verified live:** the rule offer, and a rule categorising a later upload; the only new statement sent did not reconcile (Q45), so its rows were never asked. SEC-07 done; SEC-26 has its B21 note. Not committed yet.

## What we learned

- Oldest-first questions (D12) let rows written before a feature crowd out new ones: all 20 live questions were pre-B21 rows with no counterparty, which can never lead to a rule. Backfilling counterparties for old rows would make rules show up sooner.
- A statement that doesn't reconcile removes all its rows from WhatsApp review (D4). Right for invariant 7, but the owner only sees "please resend the original PDF"; the parser gap behind it is Q45.
- Upload → first reply takes ~2.5–3 min: each follow-on job waits for the 1-minute pg_cron drain, plus the 60 s summary debounce (Q44). Taps answer in seconds because the webhook kicks the drain.
- A live rule test needs a statement that reconciles: check the parse locally first (counts and totals only).

## Next session

"B21 is done (s68). Commit the B21 work on branch `b21-review-loop` and open the PR." Then a B11 follow-up for Q45 (why the second Airtel PDF doesn't reconcile), and a plan for Q44 (reply latency).

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

plan approved (s66); steps 1–12 (s67): ADR-0019; `pnpm db:test` 32 / 1,080 PASS (local); 4 breaks FAIL → PASS; `pnpm test` 102 / 1,463; `pnpm test:api-db` 11 / 60; docker `/health` 200; step 13 (s67): Frankfurt push (25), advisors INFO + Auth WARN; preview checks green; phone test blocked by Meta (V98); s68: Q43 cleared, phone test 20 questions → 20 taps → 20 corrections + audit, 42 sends `read`, 0 job failures, USD 0.0014; rule offer not verified live (PDF unreconciled, Q45); SEC-07 done; commits `f28a2fe`, `ec29896`, PR #23 CI green (run 50197776895), merged `5e4d448` (s69); **rule offer verified live (s71):** reconciled Airtel PDF → 10 answers → offer `ry` → 1 rule from a correction, 0 job failures
