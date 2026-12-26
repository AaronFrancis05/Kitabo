# B25 · Monthly profit and cash-flow PDF

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "B25 (monthly P&L and cash-flow PDF): plan only, no code. Load the B25 row in docs/context-map.md, ask me about the PDF library, the AI comment without a paid key, and the layout before Stage D is done, then write plans/B25-monthly-pdf.md for review. Stay on branch b24-monday-summary; B24 step 11 is still open."
**Builds on:** B31 (period totals, questions, owner check), B24, B20 (statement writing), B18 (sends), B08 (AI client) · **Gate:** the PDF drawing needs the user's approval (step 2) before any layout code · **Branch:** `b25-monthly-pdf`, from `main` once B24, B31 and Stage D are merged. This plan was written on `b24-monday-summary`.

## Goal

A shop owner types "report November" on WhatsApp and gets a PDF: what the shop earned, where the money went, what moved through each wallet and what isn't counted yet. The web app's Reports screen (F09) gets the same file through the API, for the owner and the accountant. A short comment by Claude Sonnet is built and tested, but stays off until there is a paid Anthropic key.

## Out of scope

- The loan pack, share links, watermark and edited-PDF checks (B26, the rest of SEC-40).
- Any tax figure (Q1, Q3, B37).
- CSV or Excel export. SEC-15 names B25, but the export is B34's, so the row moves there.
- Sending the report without being asked. It needs a template, and Meta moved the last one to marketing (V213).
- The Reports screen (F09), and Luganda text.
- Re-reading old statements to fill in starting balances (D9).

## Decisions

Answered by the user (2026-12-24):

- **D1 PDFKit** 0.21.0 is the new dependency (V227). It has tables, embedded fonts, OpenType features and tagged PDFs, and nothing else to install on the server.
- **D2 Build the Sonnet comment now, switched off.** While it is off, the PDF has no comment section and nothing replaces it.
- **D3 The PDF is drawn in Figma first,** and approved there.
- **D4 Delivery:** the owner asks on WhatsApp, and the API serves the same file.

Defaults; change any at approval:

- **D5 "Report" with no month means the last finished month.** "Report this month" gives the month so far, and its dates say so. B31's rule for named months applies.
- **D6 On WhatsApp, only the owner gets a report.** On the API, the owner and the accountant do (domain §2). Staff get B31's refusal.
- **D7 One PDF holds both parts,** so `reports.type` is `monthly`, not `pnl` and `cashflow` as in the ERD.
- **D8 A report is a snapshot that is checked when asked for.** Kitabo recomputes the figures and hashes them. Same hash: the stored PDF. Different: a new one, and the old row stays. No trigger marks rows `stale`, so nothing can miss an edit. This changes the wording of domain §10.
- **D9 Starting balances come from reconciled statements, from now on.** domain §3 says the first statement sets them, but no code does it today. B25 adds it. A wallet without one, and cash always, shows what moved and "Not known" for the balance, never a made-up one. "All wallets" says "Not known" too, because it includes cash (approved with the frames, step 2).
- **D10 A wallet's balance is shown only if it agrees with the statement.** If Kitabo's running balance differs from the last printed one, a statement is probably missing, so the PDF says that and hides the balance.
- **D11 The comment is prepared ahead.** A batch can take up to 24 hours (V229), and an owner who asks can't wait. When on, a job on the 1st prepares last month's comments. A report asked for earlier, or whose figures have changed since, has no comment.
- **D12 The model writes no numbers.** It writes placeholders such as `{profit}`, and code fills them in. A comment containing a digit or an unknown placeholder is thrown away.
- **D13 Low profit from missing cash sales (Q62):** the PDF shows "You earned" with the warning that D6 drew, when the month has no cash income. This follows the approved screens; the final Q62 answer applies here too.
- **D14 ADR-0051** records D8, D11 and D12, plus "one Sonnet attempt, by batch" as an exception to ADR-0009's Haiku-first rule. It is written as step 1, after this plan is approved.

Made while building steps 3–8 (session 206):

- **Agreement check (D10):** the last statement line with a printed balance, compared at the end of that line or that day. After that line, a balance comes only from payments Kitabo knows about.
- **"Statements that balance"** means the payment was first read from a statement whose lines add up (`balance_reconciled`).
- **Last month's column** appears only for a whole month, and only if the shop has records from the 1st of the month before or earlier.
- **"Made on"** is the Kampala date of the row's `created_at`, so a file served again keeps its date.
- **Order and rounding:** costs biggest first, ties in the category pack's order; shares by largest remainder, so they add up to 100.
- **Wallet names:** MTN, Airtel, Bank, Cash; numbered if a shop has two of one kind.
- **Long data:** an amount too wide for its column shrinks; more than four wallets go to a second table; a Profit table taller than a sheet continues on the next. Nothing is cut.
- **Literata Medium** was missing from the font list; the frames' headings use it.
- **Digits of equal width** in amounts only. This is the one visible difference from the frames, where the digits are proportional.
- **One new sentence, not on an approved frame,** for a wallet no statement has reached: "Kitabo doesn’t know how much was in MTN. Send a statement that covers this month." Approved by the user on 2026-12-24.
- **No comment is passed to a report yet;** step 11 connects it.

## Context

- Invariants touched: 1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 14, 15.
- ADRs: 0002, 0003, 0008, 0009, 0012, 0013, 0016, 0018, 0024 (visual direction, Stage D branch), 0050.
- Doc sections: dom §2, §3, §8, §10, §16.8; flo §2, §14; aip §5.1–5.3, §9; SEC-05, SEC-14, SEC-26, SEC-30, SEC-33, SEC-40.
- Facts: V08, V93, V95, V122, V201, V213, V218, V227–V230; Q1, Q33, Q62, Q63, Q108, Q109.
- Read by hand for the Figma step: `.claude/rules/design.md` and `DESIGN.md`. Skills: `figma-use`, `dataviz` only if a chart is added. For the comment: `claude-api` (batches).
- B31's plan: `periodTotals`, `resolvePeriod`, `matchQuestion`, `private.period_facts`, `private.owner_facts`. **Check their final shape before step 4.**
- Code read on `b24-monday-summary`:
  - `books/ingest.ts` `routeUpload`; `books/plan.ts` `planBooks`, `statementDrafts` (`reconciled`); `private.books_write_batch` (last replaced in `20261219100002`).
  - `whatsapp/{messenger,send}.ts`; `files/file-store.ts`; `jobs/{registry,drain}.ts` (`Defer` re-sends with the read count reset).
  - `packages/ai/src/{run,caps,cost,anthropic-llm}.ts`; `UsageRow.batch` exists and is always false.
  - `routes/transactions.ts` (role check, then query); `scripts/bundle-vercel.mjs` (third-party packages stay external); `infra/docker/api.Dockerfile`.

## Design

- **Principle:** one snapshot of figures feeds everything. The PDF, the API, the caption and the comment all print from the same stored row, so they can't disagree.

### What the PDF says (A4, one page for a normal month)

1. Shop name, "November 2026", the exact dates, and the day it was made.
2. **You earned UGX …**, or "Your costs were more than your sales: UGX …".
3. The comment, when there is one, labelled "Written by AI from the figures on this page".
4. **Profit:** sales, other income, each cost category, total costs, you earned. A second column shows the month before, only when that whole month has confirmed records. A month so far has no second column.
5. **Cash flow** per wallet and in total, in D6's words: money on the 1st, from the shop, your own money and loans, moved between your wallets, waiting (in and out), money on the last day. The total shows balances only when every wallet has one.
6. "3 items still need your answer (UGX 143,000), so they aren't in the profit."
7. **Where the sales come from:** the share backed by reconciled statements, by receipts, and by messages the owner sent.
8. Footer: "Stock is counted when you pay for it. Made by Kitabo from records the shop sent. Not checked by MTN, Airtel or an accountant."

No phone number, customer name or tax figure appears.

### Domain (`packages/domain`, pure)

- `periodCashFlow(wallets, sums, currency)` in `cash-flow.ts` → per wallet and total `{opening, operating, financing, transfers, waitingIn, waitingOut, closing}`. `opening` and `closing` are `null` when unknown.
- Rules: `opening + operating + financing + transfers + waitingIn − waitingOut = closing`; transfers add up to 0 across wallets; total operating equals `periodTotals.profit`.

### Data (migration `*_b25_monthly_reports.sql`)

| Object | Contents |
|---|---|
| `public.reports` | `id`, `business_id`, `type` (`monthly`), `period_start`, `period_end`, `figures jsonb` (money as strings), `inputs_hash`, `domain_version`, `layout_version`, `status` (`rendering` → `ready`), `storage_path`, `generated_at`. Unique on business, type, period and `inputs_hash` |
| `public.report_comments` | `business_id`, `month_start`, `facts_hash`, `status` (`submitting` → `submitted` → `ready`, `rejected` or `failed`), `batch_id`, `prompt_version`, `sentences jsonb`. Primary key: business and month |
| bucket `reports` | private; path `<business_id>/<report id>.pdf` |
| `private.report_facts(business, start, end)` | `period_facts`, plus per wallet: sums before and inside the period, waiting sums, starting balance and date, the last printed balance next to the computed one; plus sales by kind of proof |
| `private.report_begin`, `report_ready` | insert or return the row for this hash; mark it ready |
| `private.report_comment_begin`, `_submitted`, `_finish` | move one comment along its states |
| `private.report_sender(wa_user, inbound)` | the sender's own shop, or `not_owner` (B31's check, no figures) |
| `books_write_batch` (replaced) | a new op `{op: "opening", account_id, balance_minor, date}`. It sets the wallet's starting balance only if none is set or the new date is earlier |

- **RLS:** `select` on both tables and the bucket for owner and accountant only. All writes go through definer functions granted to `service_role`. A `sacco_viewer` sees nothing until B26.
- **pgTAP `140_b25_monthly_reports`:** 4 roles × read, insert, update, delete × own and other shop, on both tables and the bucket; illegal status moves; the opening op with an earlier, later and equal date.
- `inputs_hash` = SHA-256 of the canonical figures, the shop name, the comment and `layout_version`.

### Contracts (`packages/contracts/src/reports.ts`)

`POST /v1/businesses/:businessId/reports/monthly` with `{month: "2026-11"}` → `{id, period: {start, end}, generated_at, url, url_expires_in_s: 60}`. No confirmed records: 404 with code `no_records`. A future month: 400. Limits: the user write limit, plus 10 new PDFs an hour per shop.

### Flow

1. **WhatsApp.** `matchQuestion` gets a new `report` type ("report", "report november", "send me my report for last month"). `routeUpload` → `report_sender` → `resolvePeriod` → **make** → `sendDocument` with key `rp:<inbound id>`.
2. **API.** JWT → role check as the user → **make** → a 60 s signed URL created **as the user**, so Storage's own policy is checked too.
3. **Make** (`reports/make.ts`): facts [read] → figures → hash → `report_begin` [transaction] → if not `ready`: render, upload [network], `report_ready` [transaction].
4. **`sendDocument`:** check the window and write the outbound row → upload the PDF to Meta → send it by media id with a caption and file name (V228) → save the message id. A retry uploads again, but the key stops a second send.
   - Caption: "Your November report. You earned UGX 652,000." File name: `Kitabo report 2026-11.pdf`.
   - Nothing confirmed: B31's "I have no confirmed records for …", with no PDF.
5. **Comment, when switched on.** On the 1st at 06:00 Kampala, cron queues `reports.comment_submit {business_id, month_start}` for each shop with confirmed records → cap check → **one batch per shop** → `reports.comment_collect` looks every 30 minutes through `Defer` → checks the text → saves it and writes the `ai_usage` row.

### The comment

- **Switch:** `REPORT_COMMENT_ENABLED`, default `false`; `true` also needs `AI_PROVIDER=anthropic`. **The cron job isn't created by this feature's migration,** so nothing queues while it is off. Turning it on is a later, separate step.
- **Prompt** `packages/ai/prompts/report_comment/v1.md`; output `{sentences: string[1..3]}`, each 160 characters or less.
- **What the model sees:** totals, last month's totals, and Kitabo's own category codes. A category the owner named becomes "another cost", because its name is text a person typed. No shop name, phone, customer or note (ADR-0012).
- **What it writes:** sentences with placeholders from a fixed list. Comparisons are placeholders too: `{sales_change}` becomes "UGX 41,000 more than October", so the model never decides whether something rose or fell.
- **Refused by code:** any digit, an unknown placeholder, or words from a short list (tax, loan, guarantee). Refused, truncated, invalid or expired all end the same way: a report with no comment. No second attempt.
- `packages/ai` gets `submitBatch` and `collectBatch` next to `run()`, sharing its prompt lookup, output check and usage row. `costMicroUsd` gets a batch rate of 50% (V08). A batch can't use the refusal fallback (V229), so that field is left off.

### Rendering

- `reports/pdf.ts` turns figures into PDFKit calls: tagged, language `en`, Literata embedded, `tnum` and `lnum` on for amounts. Colours and sizes sit in one `layout.ts`, copied from the approved frames, until F01's tokens replace them.
- **Fonts:** Literata Regular and SemiBold as static files from `@fontsource/literata` 5.3.1 (OFL, V230), stored as a generated TypeScript module with their licence, like `prompts.generated.ts`. That way Vercel's bundle, Docker and tests load them the same way.
- Names are cleaned of control characters and wrapped, never cut.

### Invariants

- **1:** the shop comes from the sender's link or from a role-checked path; RLS and Storage policies stand behind it. One batch per shop means a comment can't land in another shop's report.
- **2:** system code stays under `apps/api/src/system/reports/`.
- **3, 4:** sums travel as strings, domain functions add them up, and "today" is passed in.
- **5, 6:** profit counts confirmed rows only; transfers net to 0.
- **8:** one row per hash, one document per message, one comment per shop and month.
- **9:** new states go into flows.md §15 before the code.
- **10:** no document text or owner-typed text reaches the model, and it can't produce a figure.
- **12:** logs hold ids, month and outcome. The PDF goes to Meta, which keeps it for 30 days (V228), so the privacy notice gets a line.
- **14:** no tax figure. **15:** the cap is checked before each batch.

### Failure modes

| Fails at | What happens |
|---|---|
| Rendering or upload | The row stays `rendering`; the retry finds the same row and path and finishes it |
| Crash after the upload, before `ready` | The object exists for these exact inputs, so the retry accepts it |
| Two requests at once | One row wins on the unique key; both serve it |
| Crash after Meta accepted, before the id is saved | One duplicate PDF is possible, the risk ADR-0018 accepted |
| Crash after a batch is created, before its id is saved | The retry creates a second one, about USD 0.01 more; only one is saved |
| Batch expired or refused, or the key ran out | The comment ends `failed` or `rejected`, and reports go out without it |
| Fonts missing from the Vercel bundle | Caught by the Preview check in step 13, before Meta's alias moves |

- **Trade-off:** making the PDF when asked keeps it correct after late edits, but adds a moment to the reply. Making them all on the 1st would be faster to serve, but would create files nobody opens and go stale with each correction.

## Cost

- **PDF:** no AI and no service to pay. WhatsApp: one service message each; 1,000 a month free across all shops, then USD 0.004 (V201).
- **Comment, once on:** about USD 0.011 per shop a month (3,000 tokens in, 1,500 out, Sonnet at batch price; a planning figure, aip §9.2).
- **Session cap:** USD 0 of AI. Up to 5 documents to the owner's own phone, each live part with the user's yes.

## Steps

**Session 1: design (stops for approval)**
- [x] 1. ADR-0051, flows §15, domain §10 and §3 wording (check: links resolve; the ADR index has it)
- [x] 2. Figma page `18 Report PDF`, A4, four frames from the sample shop: a full month with last month beside it; a month so far with waiting items; a first month with unknown balances; a loss with the longest shop name and 9-digit amounts. The comment appears on one frame (check: figures agree with `design/d6`; text contrast ≥ 4.5:1; **the user approves**)

**Session 2: figures and PDF**
- [x] 3. PDFKit and fonts, as a throwaway test first (check: `tnum` gives every digit the same width; ŋ prints; pdfjs reads the text back; it runs in the built bundle and in Docker; the added bundle size is recorded) → digits all 6.111 pt wide at 10.5 pt; ŋ and every amount read back; the bundled renderer gives the same 31,171 bytes on Windows and, offline, in the API's Linux image; adds 200 kB of fonts to the bundle and 11.1 MB of packages
- [x] 4. `periodCashFlow` (check: dom §4 examples; the three rules above as property tests; unknown balances stay `null`) → `packages/domain` 332 tests pass, 300 random months
- [x] 5. Migration and pgTAP `140` (check: `pnpm db:test` PASS) → `pnpm db:test`: 40 files, 1,601 tests, PASS (`140`: 191)
- [x] 6. Starting balance from a reconciled statement (check: airtel-01 sets it, locally; an unreconciled statement doesn't; an older statement moves it back; a resend changes nothing) → `books-extract.test.ts` 12 of 12 on the local stack, airtel-01 included: its last printed balance agrees
- [x] 7. `reports/figures.ts`, `make.ts` (check: same data → same row; one corrected payment → a new row; two at once → one row) → 4 approved frames word for word, 28 unit tests; `reports.test.ts` 3 of 3 on the local stack
- [x] 8. `reports/pdf.ts` from the approved frames (check: pdfjs reads the PDF back and every amount equals the stored figures; the four sample PDFs are shown to the user next to the frames) → `pdf.test.ts` 11 of 11; [frames and PDFs side by side](../design/b25/pdf-s206.png)

**Session 3: delivery and comment**
- [x] 9. API route and contract (check: owner and accountant get a URL; staff 403; another shop 404; the URL is refused after 60 s) → `routes.test.ts` 6 of 6; `reports-route.test.ts` 1 of 1 on the local stack with real Storage: the link opens the PDF, and is refused after 61.5 s
- [x] 10. `sendDocument` and "report …" in `routeUpload` (check: a replay sends nothing; "report of sales 300k" is still read as a record; staff refused; `test:api-db` from an SMS to a PDF with the same figure) → `reply.test.ts` 9 of 9, `document.test.ts` 5 of 5, 12 report questions and 11 near-misses in `match.test.ts`; `questions-e2e.test.ts` on the local stack: SMS → "report this month", delivered twice → one PDF whose page says the SMS's UGX 35,000; staff get the refusal
- [x] 11. Comment: batch calls, prompt, checks, jobs, all with a fake client (check: ready, refused, expired, a digit, an unknown placeholder, over the cap, and a crash at each point; with the switch off no job exists and no call is made; 6 eval cases written, not run) → `comment.test.ts` 38 of 38, `batch.test.ts` and `report-comment.test.ts` in `packages/ai`; `reports.test.ts` 4 of 4 on the local stack: submitted twice → one batch, paid at half price, printed in the report; with the switch off the jobs have no handler and a ready comment isn't printed; the 6 cases load and were scored only on a fake model
- [x] 12. Full checks and the breaks below; privacy notice, threat model (SEC-15 → B34, SEC-40 in part) and context map → all checks pass, breaks (a)–(e) proven; see Progress, session 208

**Live and close-out**
- [x] 13. Ask before each part: migration to Frankfurt; Preview; then "report" for two months from the owner's phone and one API download, compared with a hand sum → all four parts done, every figure equal (Progress, 2026-12-26)
- [x] 14. Close-out

## Files

- Create: `docs/adr/0051-monthly-report-snapshots-and-comment.md`; the migration; `supabase/tests/database/140_b25_monthly_reports.test.sql`; `packages/domain/src/cash-flow.ts`; `packages/contracts/src/reports.ts`; `packages/ai/src/batch.ts`; `packages/ai/prompts/report_comment/v1.md`; `evals/report_comment/`; `apps/api/src/system/reports/{figures,make,layout,pdf,store,routes,reply,comment}.ts`, `fonts.generated.ts`; tests beside each.
- Change: `packages/ai/src/{cost,anthropic-llm,index}.ts`, `pricing.json`; `books/{plan,ingest,wiring}.ts`; `whatsapp/{messenger,send}.ts`; `jobs/registry.ts`; `system/{env,index}.ts`; `app.ts`, `limits.ts`; `packages/country-packs/ug/questions.json`; `legal/privacy.ts`; docs.
- New dependency: `pdfkit` 0.21.0 in `apps/api` (approved, D1). Dev only: `@types/pdfkit` (0.17.7, older than the library, so step 3 checks it fits), and `@fontsource/literata` for the font script.

## Acceptance criteria

- WHEN the owner asks for a month with confirmed records, KITABO SHALL send one PDF with that month's exact dates.
- WHEN nothing is confirmed in the month, KITABO SHALL say so and send no PDF.
- WHEN the same report is asked for twice and nothing changed, KITABO SHALL serve the same file.
- WHEN a payment in the month was corrected, KITABO SHALL make a new report with the new figures.
- WHEN items still need an answer, KITABO SHALL leave them out of the profit and give their number and total.
- WHEN a wallet's starting balance isn't known, or disagrees with its statement, KITABO SHALL say so and show no balance for it.
- WHEN a staff member asks, KITABO SHALL refuse without a figure.
- WHEN B31's answer and the report cover the same dates and records, KITABO SHALL show the same figures.
- WHEN the comment is off, missing or rejected, KITABO SHALL send the report without one.

## Verification

- `pnpm lint`, `pnpm typecheck`, api build → exit 0; `pnpm test`, `pnpm db:test`, `pnpm test:api-db` → all pass; docker `/health` → 200. Independent suites run side by side.
- `pnpm evals` for `report_comment` can't run without a paid key. **The comment stays off until it has passed.**
- **Proves an invariant by breaking it,** then restore:
  - (a) drop the reports select policy's role list → the staff pgTAP case fails (invariant 1);
  - (b) count `needs_review` rows in the profit → the figures test fails (invariant 5);
  - (c) treat a transfer leg as operating → the cash-flow property test fails (invariant 6);
  - (d) use a random send key → the replay test finds two documents (invariant 8);
  - (e) let a digit through the comment check → the "made-up amount" test fails (invariant 10).

## Risks and open questions

- **B31 isn't built yet.** If its function names or shapes change, steps 4, 7 and 10 change with them.
- **The comment is untested against the real model.** Code guarantees its numbers, not its judgement. The evals must judge the prose before it is switched on.
- **Q108:** does a free-form document follow the same 24-hour window as text? Meta's document and media pages don't say (V228). It doesn't block B25, because the owner has just written when the PDF goes out.
- **Q109:** does an A4 page read well on a phone, where most owners will open it? Ask the pilot shops; a second, phone-shaped layout would be its own feature.
- **Q62:** missing cash sales make profit too low (D13).
- Statements read before B25 set no starting balance, so those wallets show movements only until the next statement arrives.
- `V227`–`V230`, `Q108`–`Q109` and ADR-0051 were free on 2026-12-24. The B31 session could take the same numbers, so check at merge.

## Progress

- 2026-12-24 · planned on `b24-monday-summary`, in the worktree `.claude/worktrees/b25-plan`; no code written. Waiting for the user's review.
- 2026-12-24 · session 203 · The start check failed: nothing was on `main`. The user chose to merge B24 (#33) and Stage D (#34) and to start without B31, whose code is first needed at step 4. `b25-monthly-pdf` starts from `55e464b`. **B31 must be on `main` before step 4.**
- Step 1 done: ADR-0051 and its index row; flows §15 (report and comment); domain §3, §10 and the ERD; a note in aip §5.1. Links: 436 checked, 1 broken, the eval baseline B17 deferred.
- Step 2 done, **approved by the user on 2026-12-24:** Figma page [`18 Report PDF`](https://www.figma.com/design/NzSyyzAwgFzot9Ou5fzCCA?node-id=218-541), four frames on five sheets (the loss runs over two). [Screenshot](../design/b25/report-s203.png). Versions: before `2436466348343204043`, for approval `2436462362614373964`, approved `2436462362075330907`.
  - `node design/b25/check-report.mjs` exit 0: the figures add up and equal D5 and D6; 333 texts on the frames equal the data. Breaks: UGX 500 in October's costs, UGX 1,000 moved between wallets, one changed word: each fails, then restored. Audit in Figma: 0 faults, lowest contrast 6.16.
  - **Layout for step 8:** A4 is 794 × 1123 px, so 1 px = 0.75 pt. Side margins 64, top and bottom 48. Rows are 14 px (10.5 pt), 24 high. White page, because it is printed. The notice and the comment sit beside the answer. Amounts carry no "UGX"; the column name says it. A line that is 0 in every wallet, or a cost that is 0 in both months, is left out. A section is never split: if it doesn't fit, it moves whole to the next sheet, which repeats the shop and the month.
  - **Choices the user confirmed:** (1) D9 means cash, and so "All wallets", never shows a balance, unlike the approved Reports screens (`12 Reports`), which show both; (2) a month so far has no column for the month before, because 20 days beside 30 would look like a fall; (3) a loss reads "Your costs were more than your sales", because D6's "More went out than came in" is wrong in a month with a large loan. The user then had it changed everywhere (2026-12-24): B24's message, the D6 and D7 screens and their checks on this branch; B31's answer has to change on its own branch. After the change, `check-report.mjs` exits 0 again (333 texts, 0 wrong).
  - With the comment on **and** items waiting, a busy month can run onto a second sheet.

- 2026-12-24 · session 206 · **Steps 3–8 built.** B31 was on `main` with the right loss wording; `main` merged in (`e0c2b38`). Nothing pushed; nothing on the hosted database.
  - Breaks: (a) reports policy open to every role → pgTAP 2 not ok (staff, viewer); (b) waiting rows in the profit → 10 tests fail; (c) a transfer counted as trade → 6 fail. Each restored, all pass. Break (c) first slipped past the property test, whose random months rarely held a transfer; it now checks each wallet and requires every kind.
  - Full checks: lint, typecheck, api build, `compile-fonts --check` 0; `pnpm db:test` 40 / 1,601 PASS; `pnpm test:api-db` 21 / 83 passed, 1 skipped; `pnpm test` 2,141 passed.
  - `pnpm test` timed out in 1 to 6 file-reading tests in 8 of 9 full runs on this laptop (under 1 GB of memory free). The same stalls came in the 3 runs without B25's tests, which passed. The whole-repo key check now has 30 s; `packages/ai/test/evals/load.test.ts` can still time out.
  - Docker image builds; `/health` 200, exit 1 without `KITABO_ENV`, and the report module loads in it.

- 2026-12-24 · session 208 · **Steps 9–12 built.** Nothing pushed; nothing on the hosted database; USD 0 of AI.
  - Breaks: (d) a random send key → 2 tests fail, two documents instead of one; (e) a digit let through the comment check → 5 tests fail, "a made-up amount" among them. Each restored, all pass.
  - Full checks: lint, typecheck, api build, `compile-fonts --check` 0; `pnpm test` 134 files / 2,276 passed; `pnpm db:test` 40 / 1,601 PASS; `test:api-db` 22 files / 85 passed, 1 skipped (5 tests in 3 files first hit the 30 and 60 s limits on a slow laptop; those files passed when run again alone); Docker image builds, `/health` 200.
  - The comment has never run on a model. Before switching it on: a paid Claude key, a pass on `pnpm evals --purpose report_comment` with a person reading the sentences, a job on the 1st that queues `reports.comment_submit`, a line in the privacy notice, and the user's yes.

Made while building steps 9–12 (session 208):

- **Direction words are code's too.** A comment is also thrown away for a number in words ("half"), for saying itself that a figure rose or fell, or for naming tax, loans or guarantees. The model writes `{sales_change}` and code writes "UGX 390,000 less than October". Sentences may hold only letters, spaces and ordinary punctuation.
- **The model never sees a category name the shop typed** (ADR-0012). It sees Kitabo's own name, or "another cost"; code prints the shop's name.
- **No `{waiting}` placeholder.** The report's own notice already says what is waiting.
- **A corrected payment drops the comment.** The hash covers everything the model was shown.
- **While off, the two job types stay known and wait** (`PARKABLE`), so switching off with batches in flight loses nothing. A bad `REPORT_COMMENT_ENABLED` means off, with a warning. Nothing queues the first job yet (ADR-0051 §5): switching on needs that, a Claude key and a pass on the evals.
- **`batch_percent`** sits beside each dated price. A model without one is counted in full.
- **The comment's evals run alone** (`pnpm evals --purpose report_comment`), on Claude only; CI's Groq run skips them.
- **"pdf" alone doesn't ask for a report,** because owners send that word about statements.

- **Privacy notice:** says what a report holds, that Kitabo keeps a copy, and that Meta keeps the upload for 30 days (V228). The consent version moves to `2026-12-draft-5`, as B24 did. It says nothing about the comment, which is off: add a line before switching it on.

- 2026-12-24 · session 208 · **Step 13 under way; the user approved all four parts** (the migration, the Preview with Meta's alias, "report" for two months with at most 5 PDFs, one API download).
  - Part 1, Frankfurt: `20261224140001` applied, 34 migrations local = remote. RLS on `reports` and `report_comments`, bucket private, the 7 report functions run as service_role only (anon 0, authenticated 0), no new advisor warnings.
  - Part 2, Preview: the first deploy answered 500 to everything. Vercel sends `VERCEL_GIT_COMMIT_SHA` as an empty string when the CLI deploys from a git worktree, and the boot check refused it. Fixed with a test (`65fddb3`). `dpl_FnpduDL1kFndUmAeFqiBLCHHpmfG` is healthy: `/health` 200 in fra1, draft-5 served, no sign-in 401, unsigned webhook 401, wrong token 403, handshake 200, unsigned drain 401.
  - Meta's alias stays on the B31 preview until one PDF made on Vercel has been checked (part 4 first).
  - Part 4, the API: the owner signed in from their own terminal. November → 200 in 5.7 s; again → 0.8 s and the same id; a shop that isn't theirs → 404. The PDF equals a sum made in SQL before it was opened: sales, costs, profit and all three wallets. Meta's alias then moved to the new preview, and every outside check passed through it.
- 2026-12-26 · session 208 · **Step 13 done.** Part 3, WhatsApp: "report November" and "report December" from the owner's phone, both `read`, free service replies, 0 send errors. The PDF left 11 s after the first message (cold start) and 6 s after the second. November reused the API's report; December was new, "up to the 26th". December's stored PDF equals a fresh SQL sum: sales, other income, three costs, profit and all three wallets. The owner says both are easy to read on the phone.
  - **A side effect I didn't foresee.** Every WhatsApp message also runs the waiting jobs, even with the drain off (`WEBHOOK_KICK_QUEUES`). The first "report" gave B31's old voice note its third and last try: Sunbird timed out after 20 s (Q48), so the note is now `failed`, with no payment recorded (the user chose to leave it), and USD 0.00097 was logged. Its "couldn't read" reply waits in `notify` for the next message. The admin alert had no address on Preview (`no_admin_address`).

## Result

**Done on 2026-12-26 (s208).** An owner writes "report November" and gets that month's PDF on WhatsApp in 6 to 11 s. The same report downloads through `POST /v1/businesses/:businessId/reports/monthly` for F09. It shows profit, money in each wallet, and what each sale is proved by. Staff and other shops are refused. Asking again with nothing changed gives the same file.

**Live:** Frankfurt has `20261224140001`. Preview `dpl_FnpduDL1kFndUmAeFqiBLCHHpmfG` serves it, and Meta's alias points there. Two WhatsApp PDFs and one API download equal separate SQL sums. Production has nothing yet, and nothing is pushed.

**Switched off:** the AI comment. It has never run on a model. Progress (session 208) lists what it needs first.

**Not verified:** a document outside the 24-hour window (Q108); reading on other shops' phones (Q109); a staff member's refusal on the live system (tests only).

**Left for later:** F09 builds the web screen. **Before B26 (Q110, decided by the user 2026-12-26): an old statement sent again sets its wallet's starting balance.** What it needs, from reading the code:
- `ingest.ts` stops at `created.duplicate`. For a statement already `extracted` whose wallet has no starting date, it would read the resent bytes again for the opening balance only.
- `books_write_batch` returns `already` for an `extracted` source and writes nothing, so this takes a new SQL function that only sets the opening (none set, or an earlier date), and so a migration on Frankfurt.
- It must add no payments, work only for a statement that balances, make no AI call, and give an honest reply in place of "I haven't added anything again". Password-locked files need a decision.

**Spent:** USD 0.00097, one Sunbird retry of an older voice note, against a plan of USD 0. B25's own code called no model. 2 WhatsApp PDFs of the 5 allowed, both free.

## What we learned

- Vercel sends `VERCEL_GIT_COMMIT_SHA` as an empty string when the CLI deploys from a git worktree. Treat an empty variable as missing, and pass `--env GIT_SHA=$(git rev-parse HEAD)` so `/health` still names the commit.
- "Drain off" stops only the timer. Every WhatsApp message runs whatever waits in `ingest`, `notify` and `extract`, so look in the queues before a live test and say what will run.
- Make the comparison sums before opening the PDF, or the PDF teaches you what to expect.
- A database test that writes `ai_usage` must delete its rows, because pgTAP `050` adds up today's spend.

## Next session

"Open B25's PR: on branch `b25-monthly-pdf`, merge `main` in (conflicts: facts, sessions, memory, `package.json`, the lockfile and `check-service-role.test.ts`), rerun the full checks, then push and open the PR."

After that, B26 (loan pack + share links) builds on this report. Settle Q110 first.
