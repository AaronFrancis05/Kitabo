# Q44 · Reply latency: upload → first reply under 45 s

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "pick up Q44 (reply latency ~2.5–3 min)." Answers (s72): target **under 45 s**; approach **guarded fast cron + kick**; debounce **shorten to 20 s**.
**Builds on:** B07 (drain), B18 (webhook kick), B20 (summary, D5) · **Gate:** none · **Branch:** `q44-reply-latency` (from `main` after PR #24 merges)

## Goal

A shop owner who sends a statement, photo or typed line gets the summary reply in under 45 s (s68 measured ~2.5–3 min). A burst of uploads within 20 s still gets one reply. An idle system makes no calls to the API.

## Out of scope

- The VPS worker (L6), which polls continuously and doesn't need this.
- Faster extraction itself (model or parser speed). The s68 timeline shows extraction takes seconds; the waits are the cron tick and the debounce.
- Button-tap replies (already 1–10 s, s68).

## Decisions

- **D1 Target (user, s72):** upload → summary sent < 45 s, measured live from `inbound_messages.created_at` to the `sum:` send's `created_at`.
- **D2 Guarded fast tick (user, s72):** pg_cron job `kitabo-drain` moves from `* * * * *` to `'5 seconds'` and calls a new `private.drain_kick_if_ready()`, which calls `private.drain_kick()` only when some queue holds a message with `vt <= now()`. Idle → 0 pg_net requests → 0 Vercel invocations. Fact: Supabase Cron accepts `[1-59] seconds` on Postgres ≥ 15.1.1.61 (V99, to record in step 1); Frankfurt runs pg_cron 1.6.4 (MCP, s72).
- **D3 Webhook kick drains `extract` too (default):** [index.ts:164](../apps/api/src/system/index.ts#L164) kicks `["ingest", "notify"]`, so `books.extract` waits for cron (hop 1, ~43 s). No doc gives a reason for leaving `extract` out. Adding it lets the same invocation run ingest → extract, because the drain loop re-reads until empty ([drain.ts:117](../apps/api/src/system/jobs/drain.ts#L117)). The drain still stops 5 s before the platform deadline (V32), and the AI spend cap still applies inside the handler (ADR-0013).
- **D4 Debounce 20 s (user, s72):** `SUMMARY_QUIET_S` 60 → 20. This amends B20 D5. `SUMMARY_DELAY_S` follows it.
- **D5 Cron history purge (default):** a 5 s tick writes ~17,280 `cron.job_run_details` rows a day, and Supabase never cleans them (Cron quickstart docs). A daily job `kitabo-cron-purge` deletes rows older than 2 days.
- **D6 ADR-0020** records D2–D4 and amends ADR-0003 §Decision item 4 and B20 D5. Approving this plan approves the ADR's content; it is written in step 1.

## Context

- Invariants touched: 8 (idempotent: concurrent drains become more likely), 11 (drain request still signed), 15 (spend cap on the webhook path).
- ADRs: ADR-0003 §Decision items 4–8; ADR-0013.
- Docs: flo §7 (job flow); B20 plan D5; B07 plan D11–D14.
- Facts: Q44, V18 (8 concurrent cron jobs), V32 (deadline), V66.
- Area rules: `.claude/rules/database.md`, `.claude/rules/api.md` (load on file open).
- Code: [b07_drain.sql](../supabase/migrations/20261214180003_b07_drain.sql) (`drain_kick`, schedule); [kick.ts](../apps/api/src/system/jobs/kick.ts); [drain.ts](../apps/api/src/system/jobs/drain.ts) (loop); [system/index.ts:164](../apps/api/src/system/index.ts#L164); [summary.ts:18](../apps/api/src/system/books/summary.ts#L18); [books/jobs.ts:27](../apps/api/src/system/books/jobs.ts#L27); pgTAP [041_drain.test.sql](../supabase/tests/database/041_drain.test.sql).

## Design

- **Principle:** poll the database cheaply and often, and wake the expensive tier (Vercel) only when there is work.
- **Data:** migration `2026121810000x_q44_fast_drain`:
  - `private.jobs_ready() returns boolean`: `exists` over each queue table (`pgmq.q_ingest`, `q_extract`, `q_notify`, `q_payments`, `q_scheduled`) `where vt <= clock_timestamp()`. Security invoker; execute revoked from `public, anon, authenticated, service_role`.
  - `private.drain_kick_if_ready() returns bigint`: `if private.jobs_ready() then return private.drain_kick(); end if; return null;`, with the same grants.
  - `cron.schedule('kitabo-drain', '5 seconds', 'select private.drain_kick_if_ready()')`, which replaces the job by name.
  - `cron.schedule('kitabo-cron-purge', '17 3 * * *', $$delete from cron.job_run_details where end_time < now() - interval '2 days'$$)`.
  - pgTAP `103_q44_fast_drain.test.sql`: empty queues → `jobs_ready` false, `drain_kick_if_ready` null; visible message → true; message with future `vt` only → false; schedule of `kitabo-drain` = `5 seconds` and command calls `drain_kick_if_ready`; purge job exists; `anon`/`authenticated`/`service_role` cannot execute either function. Existing 041 tests that assert the `* * * * *` schedule get updated.
- **Contracts:** none.
- **Flow (after):** webhook 200 → kick `[ingest, notify, extract]` [queue] → ingest → `books.extract` enqueued → same drain reads it → extract [network call: model, Storage] → `wa.summary` enqueued, `vt` +20 s → ≤ 5 s after it becomes visible, the guarded tick kicks a drain [network call: pg_net → API] → summary [network call: Meta]. Expected: ~0 s + extract (~5–15 s) + 20 s + ≤ 5 s + cold start (≤ 5 s, V97) ≈ 30–45 s.
- **Invariants:**
  - 8: two drains can now overlap more often. pgmq `vt` hides a read message from the other drain, and every handler is already idempotent by natural key (ADR-0003 item 6). Nothing new.
  - 11: `drain_kick` is unchanged (HMAC + timestamp + nonce). The guard only decides whether to call it.
  - 15: the spend-cap check lives in the handler, so it runs the same way whichever trigger starts the drain.
- **Failure modes:** the guard query fails → the cron run errors, and the next tick 5 s later retries. A kick is lost (pg_net drops it) → messages stay visible, so the next tick kicks again. Vercel times out mid-extract → the message reappears after `DRAIN_VT_S`, as today. A dead-lettered or deferred message has a future `vt`, so it doesn't wake the drain (no hot loop).
- **Trade-offs:** chosen: a guarded 5 s tick. Rejected: an unguarded 10 s tick (~8,640 Vercel invocations a day while idle, and keeps Supabase awake). Rejected: in-process kick only (hop 3 stays ~60 s, so ~70–80 s total, which misses the target).

## Cost

No AI change: the same calls, only sooner. Checks: no model calls locally. Live (step 8): 1 phone upload ≈ the s71 profile (≤ 25 Groq calls, ≤ USD 0.02), about 1–3 replies, inside the 24-hour window. Session cap USD 0.05.

## Steps

- [x] 1. ADR-0020 from the template (D2–D4; amends ADR-0003 item 4 and B20 D5) + docs/adr/README.md index; facts V99 (Supabase Cron seconds, URL https://supabase.com/docs/guides/cron/quickstart, checked 2026-12-18). (check: headings and links resolve, `grep -c "0020" docs/adr/README.md` ≥ 1)
- [x] 2. Check that the local stack accepts a seconds schedule: `pnpm db:start`, then `select cron.schedule('t','5 seconds','select 1'); select cron.unschedule('t');` in local psql. If it's refused, stop and ask. (check: both statements succeed)
- [x] 3. Migration `q44_fast_drain` + pgTAP 103; update 041's schedule assertion. (check: `pnpm db:test` PASS, file count +1)
- [x] 4. Webhook kick adds `extract` (D3); wiring test asserts the queue list. (check: wiring test passes)
- [x] 5. `SUMMARY_QUIET_S` = 20 (D4); update the summary unit and api-db tests that assume 60. (check: `pnpm test` and `pnpm test:api-db` green)
- [x] 6. Breaks: (a) guard removed (`drain_kick_if_ready` always kicks) → pgTAP "empty → null" FAIL → restore → PASS; (b) `extract` dropped from the kick → wiring test FAIL → PASS. (check: both FAIL → PASS)
- [x] 7. Full checks: `pnpm lint && pnpm typecheck && pnpm test`, `pnpm db:test`, `pnpm test:api-db`, api bundle, docker `/health` 200. (check: all green)
- [x] 8. Live (ask first): Frankfurt `db push` (dry-run lists exactly 1 migration) + advisors; preview deploy, Meta's alias moved to it; Vault `kitabo_drain_url` → alias + bypass; idle 10 min → 0 new `net._http_response` rows from the drain; phone upload → hop timestamps (inbound, extract start/end, summary visible, summary sent); total < 45 s; then Vault restored to the placeholder. (check: total < 45 s, idle 0 requests, 0 job failures)
- [x] 9. Close out: Q44 answered in docs/facts.md; plan Result; propose CLAUDE.md / rules / context-map lines. (check: `wc -l` budgets)

## Files

- Create: `docs/adr/0020-fast-guarded-drain-tick.md`, `supabase/migrations/2026121810000x_q44_fast_drain.sql`, `supabase/tests/database/103_q44_fast_drain.test.sql`.
- Change: `docs/adr/README.md`, `docs/facts.md` (V99, Q44), `apps/api/src/system/index.ts`, `apps/api/src/system/books/summary.ts`, `supabase/tests/database/041_drain.test.sql`, the summary and wiring tests, memory.md.

## Acceptance criteria

- WHEN an owner uploads one document inside the 24-hour window, KITABO SHALL send the summary within 45 s.
- WHEN two uploads arrive within 20 s, KITABO SHALL send one summary.
- WHEN no queue holds a visible message, KITABO SHALL make no drain request.
- WHEN a message's `vt` is in the future (deferred or backing off), KITABO SHALL NOT kick a drain for it.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0; `pnpm db:test` → PASS (+1 file); `pnpm test:api-db` → green; docker `/health` 200.
- **Proves an invariant by breaking it:** step 6 (a) shows the idle guard is what prevents wasted calls; (b) shows extract runs on the fast path.
- Live: hop table in the plan's Progress section.

## Risks and open questions

- Concurrent Vercel invocations rise during a burst (a 5 s tick while a long extract runs). Bounded by visible messages, and V18 keeps cron at 8 concurrent jobs. To watch live.
- Whether pg_cron runs count as "activity" for the Supabase Free 7-day pause (V17): not claimed either way.
- Cold start (~4–5 s, V97) is part of the budget. If the live total lands at 45–50 s, the next lever is the debounce, not the tick.

## Progress

- 2026-12-18 · session 72 · plan written; approved by the user, build in a fresh session. Vault drain URL restored to the placeholder; PR #24 docs commit `979851b` pushed, PR still open (the user merges).
- 2026-12-18 · session 73 · PR #24 merged (`5c75c33`), branch `q44-reply-latency` from main, nothing committed. Steps 1–4 and 6 done: pgTAP 103 14/14, `pnpm db:test` 33 / 1,094 PASS; break (a) fails assertions 9, 10, 12, break (b) fails kick.test.ts, both restored. The migration is `20261220100001` (must sort after B21's `20261219…`). Step 5: code done, `pnpm test` 103 / 1,470, but `test:api-db` failed 2 of 6 finished runs, a different test each time, cause not shown yet. Step 7 first pass: lint, typecheck, bundle 0; `pnpm test` 1 timeout (check-service-role, 5 s); `db:test` 040 #21 FAIL from 5 leftover local jobs of a killed books-password api-db run.
- 2026-12-18 · session 73 · five leftover jobs deleted (user's yes). Step 7 clean rerun NOT green, machine starved (under 1 GB of 8 GB free): `db:test` could not connect (timeout), `pnpm test` 2 timeouts of 1,470, `test:api-db` 18 of 60 failed (17 timeouts; 1 assertion saw an extra message from another test's business). lint 0, typecheck 0, docker build 0, `/health` 200. Test timeouts raised to 30 s in onboarding, whatsapp and transactions api-db tests. flows.md and ADR-0003 wording updated. Steps 5 and 7 stay open until a clean run.
- 2026-12-18 · session 73 · commit `cab9cc6`, PR #25, CI green (run 50265815546): unit 99 files passed + 4 skipped (need local samples), `db:test` 33 / 1,094 PASS, api-db 11 of 11 files, docker `/health` ok, gitleaks pass. Steps 5 and 7 done. Next: step 8, ask first.
- 2026-12-18 · session 73 · **step 8 approved by the user, to run in a fresh session.** Approved scope: dry-run then push the one migration to Frankfurt + advisors; move Meta's alias (`kitabo-api-git-b18-whatsapp-webhook-aaron-francis`) to the PR #25 preview; Vault `kitabo_drain_url` → alias + bypass, then back to the placeholder; 10 min idle check; one phone upload (a statement not sent before), 1–3 replies, cap USD 0.05. Also check Frankfurt's `cron.job_run_details` for `job startup timeout`.
- 2026-12-18 · session 74 · step 8, part 1. `db push --remote --dry-run` = exactly `20261220100001`; applied. Frankfurt cron: `kitabo-drain` `5 seconds`, runs `succeeded` ~5 s apart, `kitabo-cron-purge` present. Advisors: security INFO ×10 + the existing Auth WARN, performance INFO `unused_index` only. Meta's alias moved from `dpl_5KuiEqGTmz5GJaUPNU8SUKYYBDSP` to the PR #25 preview `dpl_5JzGwnG5RTFfGMmL6TFS3RW5tTdf`: `/health` 302 without the bypass, 200 `fra1` `cab9cc6` with it; unsigned POST 401. **Vault `kitabo_drain_url` = alias + bypass (must go back to the placeholder `https://<api-domain>/internal/jobs/drain`)**; signed `drain_kick()` → 202. Idle window from 09:51:59 UTC.
- 2026-12-18 · session 74 · step 8, idle check PASS: 09:51:59 → 10:02:31 UTC, 124 `kitabo-drain` runs, all `succeeded`, max gap 5.4 s, 0 `net._http_response` rows, 0 inbound; 0 `job startup timeout` in the retained cron history. `job_failures` baseline before the phone test: 3. Waiting for the phone upload. Note: D1's inbound timestamp is `received_at` (the table has no `created_at`).
- 2026-12-18 · session 74 · step 8, phone test: one PDF (source `e9f64fbe`), 33.5 s from `received_at` to the `sum:` row (D1's measure); 41.2 s from the phone's own timestamp to Meta accepting the summary. 1 drain request, 202; 0 failed cron runs; `job_failures` still 3. Vault `kitabo_drain_url` back to the placeholder at 10:15:20 UTC (length 40, equality checked).

## Result

**Target met on one live upload: 33.5 s (was ~2.5–3 min).** Frankfurt, preview `cab9cc6`, 2026-12-18, UTC:

| Hop | Time | Since received |
|---|---|---|
| Phone timestamp (whole seconds) | 10:12:39 | −6.0 s |
| Webhook stores the message (`received_at`, cold start before it) | 10:12:45.04 | 0 |
| Source stored, `books.extract` queued | 10:12:47.51 | 2.5 s |
| Extraction done, summary queued with 20 s delay (same drain, D3) | 10:12:52.73 | 7.7 s |
| Summary send starts (`created_at`; 5 s tick + a second cold start) | 10:13:18.53 | **33.5 s** |
| Meta accepts the summary (`sent_at`) | 10:13:20.21 | 35.2 s |

Idle: 10.5 min, 124 ticks, 0 API requests. Cost: 3 Groq calls, USD 0.0025. Sends: 21 (1 summary, 10 review questions, 10 answer replies), more than the 1–3 approved, because B21 asked about rows left over from the s71 statement.

**Not shown live:** a full statement. The PDF was a typed copy of an app's purchase history with 5 payments, which the model wrongly classed as `not_bookkeeping` (Q46), so 0 transactions were written and no categoriser ran. In s71 a 71-row Airtel PDF took at most 11.6 s from source stored to parsed (5.2 s here), so a full statement is estimated at about 40 s, not measured. Two uploads → one summary is covered by the api-db tests only.

## What we learned

- `supabase db push --dry-run` without `--remote` targets the **local** stack (CLI 3.6.0).
- The debounce is the largest hop (20 of 33.5 s). Cold starts happen twice: at the webhook and again at the summary drain.
- While Vault holds the placeholder, a due message makes every 5 s tick fail with `invalid URL` until something else drains it.

## Next session

Merge PR #25, then pick the next feature from memory.md.
