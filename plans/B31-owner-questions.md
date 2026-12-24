# B31 · Answers to owner questions in chat

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Before the Frontend implementation begins, lookinto this document and add these features for prototype 2 but also make a research on how they they will be useful to the system" (with the competitor-features handover, 2026-12-24; B31 is its first feature).
**Builds on:** B24 (period totals, SQL facts, owner check), B20 (upload path, summary), B22 (voice), B23 (link) · **Gate:** none · **Branch:** `b31-owner-questions`, from `main` (`3dcd519`), independent of the paused B24 (user, s204); only B24's `periodPl` commit was cherry-picked

## Goal

An owner asks "How much did I sell this week?" by text or voice note and gets one short reply with the figure, the dates it covers and what is still waiting. Today the same question gets "I read 1 upload but found no payments in it", and a spoken one gets "I couldn't hear 1 voice note".

## Out of scope

- Luganda phrases, until a native speaker supplies them (Q102). The pack is ready for them.
- Any tax figure (Q1, Q3, B37), "Who owes me?" (B32), and questions about one customer or one payment.
- Letting the model work out the question type or period. That needs a new prompt version, the eval gate and a paid key.
- Answers for staff and accountants. Changing or deleting a payment from chat.
- Comparison with an earlier period.

## Decisions

Defaults; change any at approval:

- **D1 Only the owner gets answers.** domain §2 lets an accountant see reports too, but nobody can be invited yet (F12, B35). Staff get a polite refusal with no figure.
- **D2 The whole message must be a question.** Code matches phrases and refuses if any word is left over, or if there is any number except a year after a month. "Sales today 300k" and "sold sugar today, how much is that" are still read as records. A missed question costs one help message; a swallowed payment would corrupt the books.
- **D3 Same words, same figures as the Monday message.** "Money in" is income and "Money out" is costs, as in B24 (D4, D14). Loans, the owner's own money and transfers are left out, and the reply says so. A second meaning for "money in" would make two Kitabo messages disagree.
- **D4 Four kinds of answer:** sales; costs; one cost category; and profit, which shows money in, money out and what was earned. "Money in and out" gets the profit answer.
- **D5 "Sales" is sales only,** net of refunds. Other income shows up in "Money in", not in sales (domain §10).
- **D6 No period in the question means this month so far.** The dates are always in the reply, so a wrong guess is visible.
- **D7 A named month is the latest one that has started.** On 24 Dec 2026, "November" is November 2026 and "December" is 1–24 Dec. A period never runs past today.
- **D8 Voice notes are matched on the transcript, before the extraction model runs,** which saves one model call.
- **D9 The model's "question", "other" and "correction" labels get honest replies** instead of "found no payments". This is the same fault in the same lines, so it is fixed here. "Notice" keeps today's reply, which is true.
- **D10 English only for now.** The loader ignores a phrase set marked `verified: false`.
- **D11 No ADR.** It applies ADR-0010, ADR-0018 and domain §2, §10 without changing them.

## Context

- Invariants touched: 1, 3, 4, 5, 8, 10, 12, 14.
- ADRs: 0010, 0018, 0023, 0050.
- Doc sections: dom §2, §4, §10; flo §2, §10; SEC-14, SEC-20, SEC-26.
- Facts: V201, V214; Q1, Q48, Q62, Q102. Why it matters: [research](../docs/research/prototype-2-features.md).
- Area rules: `api.md`, `database.md`, `domain.md` (they load with the files).
- Code read (branch `b24-monday-summary`):
  - `apps/api/src/system/books/ingest.ts` `routeUpload`: order is weekly → password → voice language → review → store.
  - `books/plan.ts` `planBooks` (about line 442): a voice note that isn't a record becomes `voice_not_money`; a text becomes `not_bookkeeping` with the intent as its reason.
  - `books/jobs.ts`: `hear`, `writeBatch`, `finish(biz, source, waitingFor, summarized)`, `failSource`. `books/summary.ts` `summaryText`.
  - `weekly/{store,compose,replies}.ts`; `packages/domain/src/{period,ledger,dates}.ts`; `books/review.ts` `amountText`; `whatsapp/onboarding/input.ts` `fold`.
  - SQL `private.weekly_facts`, `private.weekly_set` (`20261224120001`); `private.wa_source_finish` (`20261218100001`).

## Design

- **Principle:** code calculates and the model never does. A question picks from a fixed list of reports; it never becomes a query.

### Domain (`packages/domain`, pure)

- `periodTotals(rows, currency)` in `period.ts` → `{sales, otherIncome, costs, profit, costsByCategory}`. Rows carry kind, direction, category code and amount. `periodPl` stays and must agree: `income = sales + otherIncome`, with the same `costs` and `profit`.
- `resolvePeriod(period, today)` in `dates.ts` → `{start, end}`. Periods: `today`, `yesterday`, `this_week`, `last_week` (Monday to Sunday), `this_month`, `last_month`, `{month, year?}`. `today` is an input (invariant 4).

### Phrases (`packages/country-packs/ug/questions.json`)

- Per language: `verified`, `checked`, `source`, then lists of cue words, measures (sales, costs, profit, flow, tax), category words by category code, periods, months and filler words. Raw export, as the other packs do.
- `apps/api/src/system/questions/match.ts` validates it and exports `matchQuestion(text, pack)` → `{type, category?, period}`, `{type: "tax"}` or `null`. Steps: `fold`, refuse over 120 characters, take the longest phrases first, refuse if words are left over.
- A category question needs a cue ("how much did I spend on rent"). "Rent this month" alone may be an unfinished record, so it isn't matched. "Sales today" is matched.

### Data (migration `*_b31_owner_questions.sql`, no table and no column)

| Function | What it does |
|---|---|
| `private.period_facts(business, start, end)` | Confirmed sums by kind, direction and category code, as text; the count and total of `needs_review` items (both legs of a transfer count once); the latest confirmed `business_date`; the currency |
| `private.weekly_facts` (replaced) | Reads its sums and waiting items from `period_facts`, grouped as before, so the inclusion rule exists once. B24's pgTAP file must pass unchanged. **Deferred (s204):** `weekly_facts` isn't on this branch, so this moves to when B24 resumes |
| `private.owner_facts(wa_user, inbound, start, end)` | Checks that the message is the sender's own, finds the shop from the link and requires the `owner` role, as `weekly_set` does. Returns `{result: "not_owner"}` or the facts. Refuses `end < start` and more than 366 days |

- `private` functions are owned by `kitabo_definer` with an empty `search_path`. Only `owner_facts` gets a `service_role` wrapper in `public`.

### Flow

1. **Typed question.** In `routeUpload`, after the review check and before `prepareText`, for `text` messages only: `matchQuestion` → the shop's time zone (`store.business`) → `resolvePeriod` → `owner_facts` [read] → compose → `sendText` [network call], key `qa:<inbound id>`. Nothing is stored and no job is queued.
2. **Voice note.** In the `books.extract` job, after `hear`: match the transcript. On a match, send the answer with the inbound id from `wa_source_links`, then `finish(summarized = true)`, then `writeBatch` with no rows. In that order, a crash can only repeat a step that is safe to repeat, and the summary stays quiet.
3. **Unmatched, then labelled by the model** (text or voice): `question_about_books` or `other` → the help reply; `correction` → the correction reply; then close the source as in step 2.
4. **Not the owner:** the refusal. **Tax:** the tax reply. Neither one reads any figures.

### Replies (each under 600 characters)

```
Sales, 21 to 24 Dec: UGX 612,000.
2 items still need your answer (UGX 143,000), so they aren't counted.
Your latest record is from 22 Dec.
```
```
You earned UGX 652,000, 1 to 24 Dec.
Money in: UGX 2,410,000
Money out: UGX 1,758,000
Loans, your own money and transfers are left out.
Your latest record is from 22 Dec.
```
- Loss: "Your costs were more than your sales: UGX 81,000, 1 to 24 Dec." as in B24.
- Nothing confirmed: "I have no confirmed records for 21 to 24 Dec." plus the waiting and latest lines. Never "Sales: UGX 0".
- Help: "I can tell you your sales, costs and what you earned. Try: How much did I sell this week? Or: How much did I spend on transport last month?"
- Correction: "I can't change a saved payment from chat yet." · Staff: "Only the shop's owner can ask for sales and profit here." · Tax: "Your tax estimate isn't ready yet. I can tell you your sales and what you earned."

### Invariants

- **1:** the shop comes from the sender's link in SQL; neither the message nor the model can name one.
- **3, 4, 5:** sums travel as text and domain functions add them up; only confirmed rows count, and each already has its proof; "today" is passed in.
- **8:** one answer per inbound message, by key. A replay sends nothing.
- **10:** the model's label only picks a fixed reply. No model text reaches the owner.
- **12:** logs hold the question type, the period name and the outcome. Never the text or a figure.
- **14:** no tax figure.

### Failure modes

| Fails at | What happens |
|---|---|
| Reading the facts | The ingest job retries with backoff, and nothing has been sent |
| Crash after Meta accepted, before the id is saved | One duplicate answer is possible, the risk ADR-0018 accepted |
| Voice: crash between the answer and closing the source | The job runs again, the key stops a second answer, and the source closes |
| A payment worded like a question | D2's leftover and number rules send it to the normal reader |
| Free replies used up and no payment method (V201) | The send fails as every other reply would |

- **Trade-off:** phrases in code miss unusual wording, so some owners get the help reply. Letting the model pick the type would catch more, but it costs a call per question and needs the eval gate. Count the misses in the pilot, then decide.

## Cost

- AI: USD 0 for a typed question that matches. A matched voice note costs only its transcription (USD 0.015 a minute, V102). An unmatched question costs one small model call, as today.
- WhatsApp: one service message per answer; 1,000 a month free per number, shared by all shops, then USD 0.004 (V201). 100 shops asking 10 questions a month use all 1,000.
- **Session cap:** USD 0.05 of AI and 10 replies on the test number, each live step with the user's yes.

## Steps

- [x] 1. `periodTotals` (check: dom §4 worked examples; refunds; transfers, loans and drawings excluded; categories add up to costs; agrees with `periodPl` as a property test)
- [x] 2. `resolvePeriod` (check: Monday and Sunday; 1 January; the 31st; leap February; a month that hasn't started; the end never after today)
- [x] 3. `ug/questions.json` and `matchQuestion` (check: 40+ questions match; 40+ records don't, including "sales today 300k", "paid rent today" and the synthetic text eval cases; an unverified language is ignored)
- [x] 4. Migration and pgTAP `130_b31_owner_questions` (check: owner, staff, accountant, disconnected number and another shop's message; waiting counted once per transfer; confirmed rows only; `120` passes unchanged: deferred to B24, see Design; `pnpm db:test` PASS)
- [x] 5. Store, composer and replies (check: every reply under 600 characters at the largest amounts; loss, empty and all-waiting cases; dates across a month and a year)
- [x] 6. Typed questions in `routeUpload` (check: no source and no job created; an open review or password question still wins; STOP still works; a replay sends nothing)
- [x] 7. Voice and model-labelled messages in the job (check: matched transcript → no model call, one answer, no summary; the crash points above; "other" and "correction"; a voice note with money and a question is still booked)
- [x] 8. `test:api-db` over the production wiring: SMS booked → "how much did I sell today" → the same figure; staff number → refusal
- [x] 9. Full checks and the breaks below; flo §2 and the context map updated
- [x] 10. Live, asking before each part: migration to Frankfurt, Preview, then 4 typed questions and 1 voice question from the owner's phone, compared with a hand sum
- [x] 11. Close-out

## Files

- Create: the migration; `supabase/tests/database/130_b31_owner_questions.test.sql`; `packages/country-packs/ug/questions.json`; `apps/api/src/system/questions/{match,compose,store,answer}.ts`; tests beside each.
- Change: `packages/domain/src/{period,dates,index}.ts`; `packages/country-packs/src/index.ts`; `books/{ingest,jobs,plan,wiring}.ts`; `system/index.ts`; docs.
- No new dependency.

## Acceptance criteria

- WHEN an owner asks a supported question, KITABO SHALL reply once with the figure, the exact dates and the date of the latest confirmed record.
- WHEN items in the period need an answer, KITABO SHALL count only confirmed rows and give the number and total waiting.
- WHEN nothing is confirmed in the period, KITABO SHALL say so and not report zero.
- WHEN a question isn't supported, KITABO SHALL say what it can answer, with two examples, and never guess.
- WHEN a staff number asks for sales, costs or profit, KITABO SHALL refuse without a figure.
- WHEN a message records money, KITABO SHALL book it, even if it also asks something.
- WHEN Meta delivers a question twice, KITABO SHALL answer once.
- WHEN an owner asks about tax, KITABO SHALL say the estimate isn't ready.
- WHEN the Monday summary and an answer cover the same week and the same records, KITABO SHALL show the same figures.

## Verification

- `pnpm lint`, `pnpm typecheck`, api build → exit 0; `pnpm test`, `pnpm db:test`, `pnpm test:api-db` → all pass; docker `/health` → 200. `pnpm evals` isn't needed, because no prompt or AI code changes.
- **Proves an invariant by breaking it,** then restore:
  - (a) drop the owner check in `owner_facts` → the staff test fails, because a figure comes back (dom §2);
  - (b) drop the "message is the sender's own" check → the cross-shop pgTAP test fails (invariant 1);
  - (c) drop `status = 'confirmed'` in `period_facts` → the waiting test fails;
  - (d) use a random reply key → the replay test finds two answers (invariant 8);
  - (e) allow leftover words in `matchQuestion` → the "still booked" tests fail.

## Risks and open questions

- **Q102:** the Luganda phrases. Until then a Luganda question goes to the model and gets the English help reply.
- **Q62:** cash sales the owner never sent make sales and profit too low. "Your latest record is from…" hints at it but doesn't say it.
- Not verified: how owners really word questions. The phrase list is our guess until the pilot; the logs count misses without keeping the text.
- `finish` before `writeBatch` is a new order. Step 7 must show that `writeBatch` doesn't clear `summarized_at`.

## Progress

- 2026-12-24 · session 202 · planned; no code written. **Plan approved by the user, defaults D1–D11 unchanged; build in a fresh session once B24 is merged.**
- 2026-12-24 · session 204 · steps 1–8 built on a branch from `main`, nothing live. Lint, typecheck, api build 0; unit 123 files / 1,997; `pnpm db:test` 38 / 1,300 PASS, on a database made only from this branch's migrations and on the shared local one; `test:api-db` 19 / 79 with the new `questions-e2e`. Breaks, each FAIL → restore → PASS: (a) 2, (b) 2, (c) 2 pgTAP tests; (d) 5, (e) 21 unit tests. `finish` before `writeBatch` is safe: `wa_source_finish(…, false)` keeps `summarized_at`.
- **`main` merged in (user, s204):** it now holds B24 and Stage D. On the merged code: lint, typecheck, api build 0; unit 127 files / 2,092; `pnpm db:test` 39 / 1,410 PASS, with `120` unchanged; `test:api-db` 20 / 80, with `weekly-e2e` and `questions-e2e`; docker `/health` 200. `weekly_facts` reading `period_facts` needs its own new migration; not done.
- **Step 10, part 1 (user's yes, s204):** `20261224130001` pushed to Frankfurt; local = remote (33). `owner_facts` runs for service_role only, `period_facts` for none of the API roles. Security advisors: INFO and the known Auth WARN. Meta's alias and the phone test: part 3.
- **Step 10, part 3 (user's yes, s204):** Meta's alias moved from B24's `dpl_8a14iMp1JoXg15ps45PT5VdQfdZa` to `dpl_F85sJrS2hgHn952fvRz3pjRkVDqQ`; handshake 200, unsigned POST 401. From the owner's phone: 4 typed questions → 4 answers, each about 2 s, all `read`, equal to a separate sum over the books (sales this week, costs this month, airtime last month, earned this month; the figures are the shop's own, so they stay out of this public repo). 0 transactions added, 0 new job failures. **The voice question got no answer:** Sunbird timed out at 20 s (Q48) and the retry needs the drain, which is off. The user chose to close B31 without repeating it.
- **Step 10, part 2 (user's yes, s204):** loss wording changed by the user to "Your costs were more than your sales". Preview `dpl_F85sJrS2hgHn952fvRz3pjRkVDqQ` (`kitabo-12zz9bemm`, commit `b20256a`): `/health` 200 `preview` `fra1`, 302 without the bypass, `/v1` 401, unsigned webhook 401, wrong verify token 403, unsigned drain 401. Meta's alias still on B24's `kitabo-q3o6qt7rc`. Queues empty, drain off, 3 old job failures.
- **For the rest of step 10:** check B24's weekly queue before turning the drain on (its cron can queue from 28 Dec).

## Result

**Done on 2026-12-24 (s204), closed by the user.** Owners can ask in chat for sales, costs, one cost category or what they earned, and get one answer with the dates, what is waiting and the latest record. Staff and accountants are refused. Checks on the code merged with `main` are under Progress.

**Voice, verified live after the close (s204):** the user sent a new English voice note: transcribed, answered in about 6 s, `read`, no language model call, 0 transactions added. The first note timed out twice (20 s, Q48) and is still in Frankfurt's `extract` queue (msg 32), so a later WhatsApp message may bring its answer too.

**Merged:** [PR #35](https://github.com/AaronFrancis05/Kitabo/pull/35), `c78cf01`, all checks green.

**Left for later:** `weekly_facts` reading `period_facts` (its own migration, when B24 resumes); Luganda phrases (Q102).

**Spent:** USD 0.0029 of AI (three transcriptions, two of them timed out), 6 WhatsApp replies.

## What we learned

- A STABLE SQL function can't see a row inserted by the statement that calls it, so a pgTAP helper inserts first and calls in a second statement.
- With the drain off, a failed job isn't retried until the next webhook. Turn the drain on for any live test that includes a voice note, because Sunbird's first call often times out (Q48).
- Two sessions in one folder clash. Check `git worktree list` and the running sessions before a merge or a push.

## Next session

B25 session 1 (plans/B25-monthly-pdf.md); the code it needs from B31 is on `main`.
