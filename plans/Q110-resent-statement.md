# Q110 · An old statement sent again sets its wallet's starting balance

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Plan Q110: an old statement sent again sets its wallet's starting balance. Start from 'Left for later' in plans/B25-monthly-pdf.md"
**Builds on:** B20 (duplicate files), B25 (starting balances, D9–D10) · **Gate:** none · **Branch:** `q110-resent-statement`, from `b25-monthly-pdf`; PR #38 has since merged (`eb23a2f`) and `main` is merged in

## Goal

A shop owner whose statement was read before B25 sends the same file again. Kitabo adds no payments, but it now knows how much the wallet had when that statement began, so the monthly report can show the wallet's balance. Today the report says "Send a statement that covers this month", the owner does, and Kitabo answers "I already have this file" and changes nothing.

## Out of scope

- A file that failed to read the first time (its duplicate still gets "I already have this file").
- Showing balances on both sides of a gap between two statements (Q111, before B26).
- Any change to the PDF, its wording, or how new statements set a start (B25).
- Cash, which never gets a start from a statement (domain §3).

## Decisions

Answered by the user (2026-12-26): sending the old statement again is what sets the balance, and it is built before B26. Plan approved the same day.

- **D1 Two statements with a gap between them: the earliest one still wins (the user's choice).** This is B25's rule. It matters for the one affected shop: its statements cover 2–14 November and 2–14 December.
  - December sent again: December's report shows the Airtel balance.
  - November sent again after that: November's report shows its balance, and December's hides it and says a statement may be missing. That is true: 15 November to 1 December is missing. Sending that statement brings both back.
  - Not chosen: refuse a start that would break a balance already shown. December stays, but November's report keeps asking for a statement the owner has already sent, which is the fault Q110 is about.

Defaults, approved with the plan:

- **D2 The balance comes from the lines already stored, not from reading the file again.** This changes the approach in B25's "Left for later". Each stored line has its page, its line number, the printed balance after it, and the mark that its statement balanced. So Kitabo needs no PDF reading and no AI call.
- **D3 Locked PDFs need no password.** This follows from D2: the duplicate is recognised by its hash, before anything is opened. It also works after the raw file is deleted at 30 days.
- **D4 Replies** (no amount in them, because staff can send files but may not see reports):
  - Start set: "I already have this file, so I haven't added its payments again. But I now know your Airtel starting balance, from 2 Nov 2026. Your reports will use it." (Step 2: the short date that review questions already use.)
  - The wallet has no start and this file can't give one: "I already have this file, so I haven't added anything again. It can't tell me how much you started with. Please send your newest statement."
  - Anything else, including a wallet that already starts earlier: today's reply, unchanged.
- **D5 The sum is done in SQL,** in the same transaction as the write, as B25's `report_facts` does. A test holds it to the same answer as `openingOp` in `plan.ts`.
- **D6 No ADR.** The rule in domain §3 stays; only its last sentence changes.

## Context

- Invariants touched: 1, 3, 4, 7, 8, 12.
- ADRs: 0008 (money), 0010 (confidence from code), 0017 (rows matched, not added again).
- Doc sections: domain.md §3, §8; flows.md §10; threat-model SEC-26.
- Facts: Q110, Q111. Area rules: `api.md`, `database.md`.
- Code read:
  - `apps/api/src/system/books/ingest.ts`: `routeUpload`, the `created.duplicate` branch, `UPLOAD_COPY`, `uploadReplyKey`.
  - `apps/api/src/system/books/plan.ts`: `openingOp` (the rules to match), `pickAccount`.
  - `apps/api/src/system/books/store.ts`: `create` already returns `duplicate_of`.
  - `supabase/migrations/20261224140001_b25_monthly_reports.sql`: `books_write_batch` (`opening`), `report_facts` (`agrees`).
  - `supabase/migrations/20261218100001_b20_media_pipeline.sql`: `source_create`, and the wrapper and grant pattern.

**Measured on Frankfurt (read-only, 2026-12-26, no amounts read):**

| Statement | Stored wallet lines | With a printed balance | Different starting balances they give | Wallet has a start | Matches the last printed balance if used as the start |
|---|---|---|---|---|---|
| 2–14 Nov (sent 18 Dec) | 57 | 57 | 1 | no | no (the gap, D1) |
| 2–14 Dec (sent 17 Dec, resent once) | 57 | 57 | 1 | no | yes |

It is one shop, and both statements are in the same Airtel wallet. Every statement read since B25 sets its own start, so no new ones will join these two.

## Design

- **Principle:** derive from what is already proven instead of reading the source again.
- **Data:** no table change. One migration, `*_q110_resent_statement_start.sql`, with `private.statement_start_set(p_business uuid, p_source uuid) returns jsonb` (security invoker, `search_path = ''`) and its `public` wrapper, granted to `service_role` only, as for `books_write_batch`.
  1. The source must be this shop's statement, `extracted` or `purged`. Otherwise it returns `{result: null}`.
  2. It takes the source's rows in wallets (not cash, not implied legs) and adds them up per page and line, so a line and its fee count together.
  3. It refuses if:
     - the rows sit in more than one wallet;
     - no row first read from this source is marked `balance_reconciled`, or any is marked `reconciliation_failed`;
     - a row is marked `extractor:account_ambiguous`, `extractor:date_unparsed` or `date_out_of_bounds`;
     - a line is dated before the first line.
  4. For every line with a printed balance: start = balance − everything up to and including that line. All must give the same number, or it refuses.
  5. It sets the wallet's start if there is none, or if the wallet's start is later (D1).
  6. It returns `{result: "set", provider, date}` when the wallet now starts on this statement's first day, including when it already did. It returns `{result: "unusable"}` when it refused and the wallet has no start. Otherwise `{result: null}`.
- **Contracts:** none. `BooksStore` gets `startFromResent(businessId, sourceId)`, its answer Zod-checked. No amount crosses to TypeScript.
- **Flow** (inside the `ingest` job, as today):
  1. `source_create` says duplicate and names the original, `duplicate_of`. [transaction]
  2. For a PDF, `statement_start_set(businessId, duplicate_of)`. [transaction]
  3. One reply under the existing key `up:<inbound>:0`. [network call]
- **Invariants:**
  - **1:** the shop comes from the contact's verified link, the original from `source_create`; the function filters every read and the update by `business_id`.
  - **3, 4:** bigint inside SQL; the date is the row's stored Kampala `business_date`.
  - **7:** only a statement that balanced counts, and step 4 checks it again line by line.
  - **8:** a rerun finds the start already set and gives the same answer; the reply key is fixed; no row is added.
  - **12:** logs get the source id and the result, never the balance or date.
- **Failure modes:**
  - The function fails: the job throws before replying and retries.
  - The process dies after the set and before the reply: the retry returns `set` again, and the owner gets the right reply once.
  - The original is still being read: today's reply; that read sets the start itself.
  - Two resends at once: the update's condition lets the earliest date win.
- **Trade-offs:**
  - **Reading the resent file again** (B25's note) works only for unlocked Airtel PDFs. A locked one would need a new path from `extracted` back to a password question, and other layouts would need AI calls.
  - **Setting the two starts directly, once, with no bot change** is smaller, and enough for today's data. It isn't what the user decided, and the owner wouldn't be told.
  - **Working out a start for each report from the nearest statement** would also solve the gap in D1. It changes how B25 finds every balance, so it is Q111.

## Cost

AI: USD 0; no model is called. WhatsApp: 2 replies to messages the owner sends and up to 3 report PDFs, all inside the 24-hour window and the free 1,000 (V201). Session cap: USD 0 AI, 5 sends.

## Steps

- [x] 1. Migration and pgTAP `150_q110_resent_statement.test.sql` (check: `pnpm db:test` passes; breaks a–c below fail, then pass again)
- [x] 2. `store.startFromResent`, the duplicate branch in `ingest.ts`, the two replies (check: `pnpm test` passes; each reply is under 600 characters)
- [x] 3. Integration tests on the local stack (check: `pnpm test:api-db` passes):
  - a statement is read, its start cleared, the same bytes sent again → the same start that `books.extract` had set, no new rows, the "set" reply;
  - the same message run twice → one reply;
  - a statement that doesn't balance → no start, the "can't tell me" reply;
  - a locked PDF → start set, no password question.
- [x] 4. Docs: domain §3, flows §10, context map, Q110 closed (check: `wc` budgets hold)
- [x] 5. Full checks (Verification)
- [x] 6. **Live, each part needs the user's yes:**
  - look in the `ingest`, `extract` and `notify` queues first and say what will run: one `wa.summary` waits, and B24's Monday cron adds jobs from 28 December;
  - migration on Frankfurt **before** the code, then advisors;
  - Preview deploy, and Meta's alias moved to it;
  - the owner sends December's statement again → December's report shows the Airtel balance;
  - ~~then November's → both reports as D1 says.~~ **Dropped by the user (2026-12-26);** its reply would have been a 6th send. Balances are compared with separate SQL sums made before opening the PDFs.

## Files

- Create: `supabase/migrations/*_q110_resent_statement_start.sql`, `supabase/tests/database/150_q110_resent_statement.test.sql`
- Change: `apps/api/src/system/books/{ingest,store}.ts`; `apps/api/test/system/db/books-ingest.test.ts` and the tests that fake `UploadDeps`; `docs/architecture/{domain,flows}.md`, `docs/context-map.md`, `docs/facts.md`, `memory.md`

## Acceptance criteria

- WHEN an owner resends a statement that balanced and its wallet has no start, KITABO SHALL set the start to the balance before its first line, on that line's date, and say so.
- WHEN any statement is resent, KITABO SHALL add no payment, call no model and ask for no password.
- WHEN the wallet already starts on an earlier date, KITABO SHALL leave it as it is.
- WHEN the stored lines don't all give the same starting balance, KITABO SHALL set nothing.
- WHEN the statement belongs to another shop, KITABO SHALL set nothing.

## Verification

- `pnpm lint`, `pnpm typecheck`, api build → exit 0; `pnpm test`, `pnpm db:test`, `pnpm test:api-db` → all pass. No package changes, so no Docker build; no AI code changes, so no evals.
- **Proves each invariant by breaking it,** then restore:
  - (a) remove the `business_id` filter → the other-shop pgTAP case fails (invariant 1);
  - (b) remove the `balance_reconciled` condition → the unbalanced case fails (invariant 7);
  - (c) remove the "none or later" condition → the later-statement case fails (domain §3);
  - (d) return `set` only when something changed → the rerun pgTAP case fails (invariant 8).

## Risks and open questions

- **Q111 (new):** one start per wallet can't show balances on both sides of a gap. A loan pack covers many months, so decide this before B26.
- Only Airtel statements exist in real data. AI-read statements with a separate fee are covered by pgTAP rows only.
- PR #38's `evals` check passes on GitHub (seen 2026-12-26). It doesn't run for this plan, which changes no AI code.

## Progress

- 2026-12-26 · session 220 · planned, approved, steps 1–5 built on the local stack. Stopped at step 6: each live part needs the user's yes.
  - `pnpm lint`, `pnpm typecheck`, api build → 0; `pnpm test` → 140 files / 2,847 passed, 6 skipped; `pnpm db:test` → 41 / 1,634 PASS; `test:api-db` (two halves side by side) → 22 files / 87 passed, 1 skipped.
  - Breaks, in rolled-back transactions: (a) 2, (b) 5, (c) 2, (d) 1 pgTAP cases FAIL; the real function 33 of 33.
  - The local database is shared with the F04 session: the migration went in with `supabase migration up`, not a reset, with 5432x changed to 5532x in `config.jsonc` for the run only.
  - **Step 6, first three parts (the user's yes):**
    - Queues before: one `wa.summary` in `notify`, nothing else.
    - Frankfurt: `20261226100001` applied, 35 migrations; both functions run as service_role only; no new advisor warnings.
    - Preview `dpl_HymFk28rgWcGSTNnFtqvKkvr48xB` (`kitabo-x2s7j1puh`, commit `6484b8e`): `/health` 200 in fra1, 302 without the bypass, no sign-in 401, unsigned webhook 401, wrong token 403, handshake 200, unsigned drain 401.
    - Meta's alias moved from B25's `dpl_FnpduDL1kFndUmAeFqiBLCHHpmfG` (the one to go back to) to it; the same checks pass through the alias.
    - First try (04:08 UTC): the owner sent another PDF, 2 KB with no payments (first sent 23 December), so the plain duplicate reply was right.
    - **December, checked in SQL (04:14 UTC):** the 67,112-byte statement was recognised as a duplicate and Airtel now starts on 2026-12-02. In the new report (`f77cc2e1`) the Airtel closing balance equals the start plus the 57 rows since, and the last printed balance (14 December); the opening is blank because the start is after the 1st; the totals are the same as before. No transaction or proof row was added or changed. Queues empty.
    - Sends: 5 of 5 used (2 duplicate replies, 1 old summary, 2 reports), all free service messages.
    - November's statement: the user chose not to send it. A last look at 04:22 UTC: no new message, Airtel's start still 2026-12-02, no transaction added, queues empty.

## Result

**Done on 2026-12-26 (s220).** An owner whose statement was read before B25 sends the same PDF again. Kitabo adds no payment, sets the wallet's starting balance from the lines it already stored, and says so. No AI call, no password.

**Live:** Frankfurt has `20261226100001`. Preview `dpl_HymFk28rgWcGSTNnFtqvKkvr48xB` serves it, and Meta's alias points there. December's statement, sent again from the owner's phone, set Airtel's start to 2 December, and the new December report's closing balance equals both a separate SQL sum and the last printed balance. Production has nothing yet.

**Not verified live:** an earlier statement moving a start back (November; the user chose not to send it), and the "can't tell me how much you started with" reply. Both are covered by pgTAP or integration tests only. AI-read statements with a separate fee are covered by pgTAP rows only.

**What this leaves for the shop:** November's report still has no Airtel balance. If the owner does resend November, December's balance is hidden until a statement for 15 November to 1 December arrives (D1, Q111).

**Spent:** USD 0 AI. 5 WhatsApp sends of the 5 allowed, all free.

## What we learned

- Two files can look the same in a chat. When a live check gives an unexpected reply, compare the file's size and hash with the stored source before looking at the code.
- Count every reply a live check causes, repeats and waiting messages included, before giving the user the steps. A wrong file and one repeated question used the spare sends.

## Next session

"Decide Q111 (a wallet's balance across a gap between two statements), then plan B26, the loan pack and share links. Start from Q111 in docs/facts.md and the Result of plans/Q110-resent-statement.md."
