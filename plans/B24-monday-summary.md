# B24 · Monday summary job

Status: in-progress

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Plan B24 (Monday summary job) on a new branch b24-monday-summary from main. First check that PR #32 is merged. Load the B24 row of the context map and Q6; write no code before the plan is approved."
**Builds on:** B05 (ledger rules), B07 (queues, cron), B18 (sends), B21 (review loop), B23 (web accounts, Connect) · **Gate:** none · **Branch:** `b24-monday-summary` (from `main` at `3dcd519`, PR #32 merged)

## Goal

Every Monday at 08:00 Kampala time, a shop owner gets one WhatsApp message with what the shop earned last week, money in and money out, and how many payments still need an answer. **Answer now** starts those questions. **STOP** ends the Monday message for good, and START brings it back. An owner with no payments last week gets nothing.

## Out of scope

- Payment reminders (B27). They reuse this plan's template path, with their own switch.
- Monthly profit and loss, cash flow and PDFs (B25), and any tax figure.
- A switch on the web (F13) and the opt-in wording on the web setup screen (F04).
- A Luganda message: Meta has no Luganda template language (V204).
- The admin view of cost and number quality (B28), and admin alerts through a template.
- The raw-file purge that B20 left for "a later scheduled job".

## Decisions

Answered by the user (s200):

- **D1 STOP scope:** STOP ends only the Monday summary. The opt-in `wa_templates` stays, so B27 can still send payment reminders.
- **D2 Quiet week:** a shop with no confirmed and no waiting payments that week gets no message.
- **D3 Answer button:** "Answer now" starts the B21 review questions.
- **D4 Figures:** income, costs and profit, shown as "Money in", "Money out" and "You earned". No tax figure, so no "estimate" label.
- **D14 Words shared with D7 (agreed after approval, s200):** D7's labels, and typing STOP is the only way to stop (no "Stop this summary" button). The line "Loans, your own money and transfers are not counted" stays, because `plEffect` leaves those kinds out and the labels would be untrue without it.

- **D15 Final wording (session 201, replaces D14's text):** the user confirmed D7's shorter message: no shop name, and the waiting line shows the amount too. Waiting amounts are **added as plain amounts**, whether received or paid, and both legs of a transfer count once. The STOP reply changed with it.

Defaults, change any at approval:

- **D5 Who gets it:** only the owner, and only if the owner's own number is connected and their `wa_templates` opt-in is active. Staff can connect a number too, but domain §2 doesn't let staff see reports.
- **D6 Always the template, even inside an open 24-hour window.** A free-form message there could use the 1,000 free a month (V201), but it saves at most USD 0.004 and adds a second path to test.
- **D7 The week** is Monday to Sunday by `business_date`, the week before the send, in the shop's `timezone`.
- **D8 Schedule:** cron runs at 05:00 UTC on Mondays and again each hour to 09:00 UTC (08:00–12:00 Kampala). Reruns add only shops not queued yet, so one missed run repairs itself. A job that runs after 20:00 on Monday is skipped as `late`.
- **D9 Undelivered messages expire after 12 hours** (`message_send_ttl_seconds` 43200). Meta's default is 30 days (V206), so an old week could otherwise arrive weeks later.
- **D10 Template errors aren't retried.** 132000, 132001, 132012, 132015, 132016, 132018 and 131042 (V201, V207, V211; 132018 added in s201) mark the row `failed` with the code and write one error log. Retrying them would dead-letter every shop and send one admin alert each. Network errors, 5xx and rate limits retry as usual.
- **D11 The template is data** in `packages/country-packs/ug/whatsapp-templates.json`, the home BUILD_PLAN gives it. A small command submits it and checks that Meta's copy matches ours.
- **D12 The switch is `businesses.weekly_summary_enabled`** (default true). A shop has exactly one owner, so one switch per shop is enough, and it survives a disconnect.
- **D13 ADR-0050** records the lasting rule: any message Kitabo starts goes through one SQL gate that checks link, role, opt-in and that message's own switch.

## Context

- Invariants touched: 1, 3, 4, 5, 8, 9, 12, 13.
- ADRs: 0003 (scheduled queue), 0008 (money), 0018 (messaging tables, accepted duplicate risk), 0019 (review loop), 0023 (link).
- Doc sections: dom §2 (roles), §10 (reports), §14; flo §7, §8; thr SEC-07, SEC-20, SEC-26, SEC-48.
- Facts: V85, V90, V92, V200–V208; Q6 (answered), Q40, Q100.
- Area rules: `api.md`, `database.md`, `domain.md` (they load with the files).
- Code to read: `apps/api/src/system/whatsapp/{messenger,send,store}.ts`, `system/books/{ingest,review-loop,summary}.ts`, `system/jobs/registry.ts`, `system/index.ts`, `packages/domain/src/ledger.ts`; SQL `private.wa_outbound_begin` / `wa_outbound_finish` (`20261216120001`), `private.review_plan` (`20261219100003`), `private.audit_as_user` / `wa_linked_user` (`20261224100001`).

## Design

- **Principle:** decide in the database, at the last moment, whether a message may go out. The job only computes and sends.

### The template (`weekly_summary_v1`, language `en`, category utility)

```
Your week, {{week}}
{{result}}
Money in: {{in}}
Money out: {{out}}
{{waiting}}
This counts only what you sent and answered. Loans, your own money and transfers are left out.
```
Footer: `Reply STOP to end this Monday summary.` · Quick reply: `Answer now`.

- week "14 Dec to 20 Dec"; result "You earned UGX 652,000", or in a loss week "Your costs were more than your sales: UGX 81,000"; in and out are amounts.
- waiting "3 items still need your answer (UGX 143,000)", "1 item still needs your answer (UGX 80,000)" or "Nothing needs your answer". The button stays every week, because the template is fixed.
- The body doesn't start or end with a parameter (V202), every value is one line, and the longest filled text stays under 600 characters.

### Data (migration `*_b24_weekly_summary.sql`)

- `businesses.weekly_summary_enabled boolean not null default true`. No new grant to `authenticated`; F13 adds its own path.
- `public.weekly_summaries`: primary key `(business_id, week_start)`; `week_start` must be a Monday; `status` (`queued` → `sent` | `skipped` | `failed`); `reason` (`quiet`, `off`, `no_opt_in`, `no_link`, `late`); `error_code`; `figures jsonb` (money as strings, `domain_version`); `created_at`, `updated_at`. RLS on: owner and accountant read, and no API role writes.
- Functions in `private`, owned by `kitabo_definer`; those the API calls get a `service_role` wrapper in `public`:

| Function | What it does |
|---|---|
| `weekly_enqueue(p_now)` | For each eligible shop: insert the row `on conflict do nothing` and queue `weekly.summary` in the same transaction. Cron only |
| `weekly_facts(business, week)` | Confirmed sums per kind and direction (as text), and the count and total of `needs_review` rows in that week |
| `weekly_begin(business, week, figures)` | Locks the row and checks again: not late, switch on, owner's number linked, opt-in active. Returns `skip`, `already_sent`, or `send` with the number and the **stored** figures. Writes the outbound row with `business_id`, `category` and `template_name` |
| `weekly_finish(business, week, wamid)` | Records the wamid and moves the row to `sent`, in one transaction |
| `weekly_close(business, week, status, reason, error)` | `queued` → `skipped` or `failed` only |
| `weekly_set(wa_user, inbound, on)` | STOP or START. The shop comes from the sender's own link, and only its owner counts. Writes an audit row when the value changes |

- The clock-dependent functions take `p_now` inside `private`, so pgTAP can test a Monday; the wrappers pass `now()`.
- `cron.schedule('kitabo-weekly-summary', '0 5-9 * * 1', …)`.

### Flow

1. Cron runs `weekly_enqueue` [transaction, queue `scheduled`]. The 5-second tick then calls the drain.
2. `weekly.summary {business_id, week_start}`: read the facts → `periodPl` in `packages/domain` (built on `plEffect`) → no rows at all: close as `quiet`.
3. `weekly_begin` [transaction], then compose from the stored figures and send the template [network call], then `weekly_finish` [transaction].
4. Reply handling in `routeUpload`, before the password question, so STOP always works:
   - A template tap is type `button` (V205), matched on its folded label. Typed `stop`, `stop summary`, `start` and `start summary` work too, as whole messages only.
   - STOP: "Done. I won't send the Monday summary any more. Reply START to get it again." START: "Your Monday summary is back on."
   - Answer now: `review_plan`, then the next question. If one is already open, Kitabo points to it. If there is none to ask, Kitabo says so and suggests resending a PDF that didn't add up.
   - From a staff number, these words stay ordinary messages.

### Invariants

- **1:** `business_id` comes from the job row, which only SQL wrote, or from the sender's link; the new table has RLS and composite reads.
- **3, 5:** integer sums as text, domain functions do the maths, and only confirmed rows count. Each of those rows already has its proof.
- **4:** week and lateness are computed in SQL from the shop's timezone; domain code takes dates as input.
- **8:** one row and one job per shop and week; the outbound key is `wk:<business_id>:<week_start>`.
- **9:** the new state machine is added to flows.md, and only the functions above move it.
- **12, 13:** logs hold ids, status and codes, never figures or the shop name. The switch is audited.

### Failure modes

| Fails at | What happens |
|---|---|
| Cron misses 08:00 | The next hourly run queues the shop |
| Crash before the send | The job retries; the stored figures don't change |
| Crash after Meta accepted, before `weekly_finish` | One duplicate is possible, the risk ADR-0018 accepted |
| Template missing, paused or unpaid | Row `failed` with the code, one error log, no retry (D10) |
| STOP arrives between queue and send | `weekly_begin` checks again and skips |
| Drain off (Frankfurt today: Vault URL is `''`) | Jobs wait, then close as `late` |

- **Trade-off:** the job reads grouped sums from SQL and applies the domain rules in TypeScript. Doing all the maths in SQL would be shorter but would copy the profit rules into a second place. Reading every row would hit PostgREST's page limit.

## Cost

- AI: USD 0. No model is called.
- One utility template: USD 0.004 (V200), about USD 0.21 a shop per year. 100 shops: about USD 1.73 a month. If Meta re-categorises it as marketing, 5.6 times that.
- Replies after a tap are service messages: 1,000 free a month per number, then USD 0.004 each (V201).
- **Session cap:** 3 template sends and 8 replies, at most USD 0.05. More needs your yes.

## Steps

- [x] 1. ADR-0050 written and indexed; the `weekly_summaries` state machine in flows.md; dom §14 pointer (check: links resolve, line budgets hold)
- [x] 2. `periodPl` in `packages/domain` (check: worked examples from dom §4, refunds, transfers excluded, loss; total equals the sum of `plEffect` as a property test)
- [x] 3. `whatsapp-templates.json` and its validator (check: body, footer and label limits, no parameter at either end, an example for each parameter, worst case under 600 characters)
- [x] 4. `Messenger.sendTemplate` on both messengers, reusing the 131030 dev fallback (check: exact payload with `recipient`; line breaks in a value refused)
- [x] 5. Migration and pgTAP `120_b24_weekly_summary` (check: 4 roles × own and other tenant; Monday and timezone edges; enqueue twice → 1 job; each skip reason; cross-tenant STOP changes nothing; `pnpm db:test` PASS)
- [x] 6. `weekly.summary` job, registry (parkable without WhatsApp settings) and wiring (check: unit tests for quiet, late, off, D10 codes, retry; rerun sends nothing)
- [x] 7. STOP, START and Answer now in the upload path (check: the Answer now button, typed STOP and START; staff number; while a password question is open; replay of the same message)
- [x] 8. `wa:template submit|check` command, `WHATSAPP_BUSINESS_ACCOUNT_ID` in `.env.example` (check: unit test with a stubbed Graph; prints no token)
- [x] 9. Privacy notice: the Monday message and how to stop it; `CONSENT_VERSION` → `2026-12-draft-4` (check: legal and env tests)
- [x] 10. api-db test over the production wiring: Monday → 1 template → STOP → next Monday 0; plus full checks and the breaks below
- [ ] 11. Live, asking before each part: push to Frankfurt; submit the template and wait for approval; deploy a Preview; turn the drain on; queue one summary by hand; tap Answer now, then type STOP and START; drain off
- [ ] 12. Close-out: SEC-48 status, context map (B24, B27, F04, F13), memory.md, sessions.md

## Files

- Create: the migration, `supabase/tests/database/120_b24_weekly_summary.test.sql`, `packages/domain/src/period.ts`, `packages/country-packs/ug/whatsapp-templates.json`, `apps/api/src/system/weekly/{job,store,compose,replies}.ts`, `apps/api/src/entry/wa-template.ts`, `docs/adr/0050-messages-kitabo-starts.md`, and tests beside each.
- Change: `messenger.ts`, `registry.ts`, `system/index.ts`, `books/ingest.ts`, `books/review-loop.ts` (report an already-open question), `legal/privacy.ts`, `env.ts`, `.env.example`, both `package.json` files that gain an export or script, docs.
- No new dependency.

## Acceptance criteria

- WHEN it is Monday 08:00 in Kampala and an opted-in owner's shop had payments last week, KITABO SHALL send exactly one summary, however often the cron or the job runs.
- WHEN the shop had no payments last week, KITABO SHALL send nothing.
- WHEN the owner types STOP, KITABO SHALL confirm once and send no later summary until START.
- WHEN the opt-in is revoked or the number is disconnected after queueing, KITABO SHALL not send.
- WHEN payments are unconfirmed, KITABO SHALL leave them out of the figures and show their count.
- WHEN the owner taps "Answer now", KITABO SHALL send the next review question or say there is none.

## Verification

- `pnpm lint`, `pnpm typecheck`, api build → exit 0. `pnpm test` in two shards, `pnpm db:test`, and `pnpm test:api-db` in two halves → all pass. Docker `/health` → 200. `pnpm evals` isn't needed: no AI code or prompt changes.
- **Proves an invariant by breaking it,** then restore:
  - (a) drop the opt-in check in the gate (`wa_start_recipient`) → pgTAP fails (SEC-48);
  - (b) drop `on conflict` on the weekly row → the enqueue-twice test fails (invariant 8);
  - (c) take the shop from the message, not the link, in `weekly_set` → the cross-tenant test fails (invariant 1);
  - (d) drop the RLS policy on `weekly_summaries` → the matrix fails (SEC-13).
- Live: the outbound row shows `utility`, `weekly_summary_v1` and `read`, and the figures match a hand sum of the same week.

## Risks and open questions

- **Q100:** can the current test number send our own template, and does it need a payment method first? Meta's pages read so far don't say. **Checked 2026-12-23 (V209):** `health_status` is BLOCKED for business-initiated messages (141006 payment method error; 141010 business not verified; 131000 Legal Name, Country and Website missing). **Read again 2026-12-24 (V212):** LIMITED; the payment and profile errors are gone, only 141010 (not verified) is left, so step 11 can be tried. If the send fails, step 11 stops after approval and the live send moves to the first real number (L5). B24 then stays `in-progress`.
- Meta may class the template as marketing. Step 8's `check` prints the category before any send.
- Q40: a test number can't send to a BSUID, so the live test may need `WA_DEV_RECIPIENTS` on Preview, removed afterwards.
- The figures cover only what the owner sent. The message says so for waiting payments, but not for records never sent.
- Sending limit for a new portfolio: 250 people a day outside the window (V207). Enough for the pilot, not for launch (L5).

## Progress

- 2026-12-23 · session 200 · planned. PR #32 merged; Q6 answered (V200–V208); four scope questions answered. No code written. Message wording then agreed with D7 (D14). **Plan approved by the user, including ADR-0050 (written in step 1); build in a fresh session, from step 1.**
- **When B24 resumes (from B31, s204):** make `weekly_facts` read its sums and waiting items from `private.period_facts` (B31's migration `20261224130001`), so the inclusion rule exists once; `120` must pass unchanged. B31's branch already holds this branch's `periodPl` commit (`c811e6b`) as a cherry-pick.
- 2026-12-23 · session 201 · steps 1–10 done, nothing live. Lint, typecheck, api build 0; unit 122 files / 1,900 (885 + 1,015); `pnpm db:test` 38 / 1,370 PASS; `test:api-db` 19 / 79; docker `/health` 200. Breaks: (a) 3 tests FAIL, (b) duplicate key ERROR, (c) SEC-26 test FAIL, (d) matrix + SEC-25 FAIL, then restored → PASS. The migration file had been corrupted by an editing script; it was rebuilt and replayed whole in a rolled-back transaction: 62 objects before and after, no difference. A clean `db:reset` was not run. **Next: step 11, with the user's yes.** 2026-12-24, step 11 started: `wa:template submit` → `weekly_summary_v1` en sent for review, PENDING, category UTILITY; `wa:template check` → same as ours. 0 messages sent. Frankfurt push, with the user's yes: dry run listed exactly `20261224120001_b24_weekly_summary`; applied; remote 32 migrations = local 32; RLS on, 1 policy, 14 functions, none callable by `anon` or `authenticated`, users can't write `weekly_summaries`, cron `0 5-9 * * 1` active, 0 summaries, drain still off (Vault URL `''`); advisors: security INFO (deny-all `private`) + the known Auth WARN, performance INFO only. Preview, with the user's yes: `dpl_8a14iMp1JoXg15ps45PT5VdQfdZa` (`kitabo-q3o6qt7rc`, `e0cecc5`, fra1) READY; 9 of 9 checks on it and again on Meta's alias (health 200, 302 without the bypass, `/v1` 401, foreign origin 403, handshake 200 and 403, unsigned webhook and drain 401, notice `2026-12-draft-4`); alias moved from `dpl_8WQzW8gTYEoaheFo6mGYzYZEEfBn` (roll back to it); 0 runtime errors; production untouched. **Open: Meta re-categorised the template as MARKETING (V213);** the user decides: ask for a review, reword, or accept. As marketing, 3 sends cost USD 0.0675, over this step's cap of 0.05.
- 2026-12-24 · session 202 · **On hold (user's decision).** Steps 1–10 stay done; step 11 stops after the Preview, before the live send. Left as it is: template at Meta PENDING as MARKETING (V213); Frankfurt has the migration and its Monday cron (first run 28 Dec, 08:00 Kampala), which can queue summaries, but nothing sends them while the drain is off. **Before turning the drain on for any other feature, check this queue and the cron.** Resume from step 11.

## Result

## What we learned

- JavaScript's `replace(text, string)` expands `$'` and `$&` in the replacement. A SQL regex ending in `$'` pasted the rest of the file into itself. Use a function as the replacement.
- Patching the local database by hand hides a broken migration file, because pgTAP then tests the database and not the file. Replay the file before calling a migration done.
- Postgres allows at most 255 repetitions in a regex, so B18's `{1,512}` check on `template_name` failed for every value.

## Next session

"B24 step 11 (live) from plans/B24-monday-summary.md on branch `b24-monday-summary`: first read `health_status` again (V209), then ask before each part."
