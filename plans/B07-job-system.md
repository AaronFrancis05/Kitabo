# B07 · Job system (pgmq, pg_cron drain, DLQ)

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Start B07 (job system: pgmq, pg_cron drain, DLQ). Load its context-map row, write plans/B07-…md, and stop for approval before writing code."
**Builds on:** B02 (pgTAP harness), B03/B04 (roles, `private` schema, `kitabo_definer`), B06 (Hono app, `Runtime`, system client, ADR-0015 infra pattern) · **Gate:** none · **Branch:** `b07-job-system` (stacked on `b06-api-foundation`)

## Goal

Background work can't get lost. When later features (B18 webhook, B20 extraction, B24 Monday summary, B27 payments, B29 delete) need slow work done, they put a job on a pgmq queue in the same transaction as its cause. A signed drain runs it with an idempotent handler. A failing job retries with backoff and, after 3 tries, goes to a dead-letter record with an admin alert. A job that must wait (the ADR-0013 spend cap) is put back with a delay and never counts as a failure. The owner never sees any of this. What they see is that every photo they send is eventually read, and read only once.

## Out of scope

- Real job handlers (ingest, extract, notify, payments, the Monday summary, the purge): B18, B20, B24, B27, B29 and SEC-31. B07 ships a `system.ping` handler and test-only handlers.
- Sending the admin WhatsApp alert: B18 builds `Messenger`. B07 queues a `notify` job of type `admin_alert`, which stays queued until B18 registers its handler. The `job_failures` row and an error log line exist from day one.
- The VPS `worker.ts` polling loop: L6. The drain function it would call is built here.
- The admin UI or API to list and retry dead jobs: B28. B07 builds the SQL function B28 will call.
- `ai.run()` and the `CapReached` error: B08. B07 builds the generic `Defer` path that B08's cap uses.
- Pushing the migrations to Frankfurt, setting Vault secrets there and deploying: each one needs the user's yes, asked at close-out.

## Decisions

Defaults I picked. Approving the plan approves them; say so if any should change.

- **D1. New dependency `@vercel/functions`** (pinned exact; version checked at step 1) for `waitUntil` and `getDeadline()` (V32). CLAUDE.md's "ask before adding a dependency" applies, so this approval covers it. The rejected option was a `MAX_DURATION_S` env guess, which drifts from the real limit (Q17).
- **D2. Extensions `pgmq`, `pg_cron` and `pg_net`** are created by migration in schemas `pgmq`, `pg_catalog`/`cron` (fixed by the extension) and `extensions`. All three are on the hosted Free project (V65, Q7 now answered). They are part of ADR-0003, which is already accepted, so they need no new ADR.
- **D3. Queue access goes only through our SQL functions** (ADR-0003 §3):
  - `private.job_*` SECURITY DEFINER functions owned by `kitabo_definer`;
  - thin SECURITY INVOKER wrappers in `public`, so supabase-js `rpc()` can reach them;
  - `EXECUTE` goes to `service_role` only. `anon`, `authenticated` and `public` get nothing, and the `pgmq` schema stays off the Data API.
  - This is the ADR-0015 pattern, granted to `service_role` instead of `authenticated`.
- **D4. Enqueue in the cause's transaction.** `private.job_enqueue(queue, type, payload, delay_s)` is callable from other SQL functions (B18's `inbound_messages` insert will call it). A pgTAP case proves that a rollback leaves no message.
- **D5. Job payloads carry ids only** (`business_id`, `source_id`, …), never message bodies or phones (SEC-14, SEC-35). Each job type has a Zod payload schema in `apps/api/src/system/jobs/registry.ts`. It is internal, so it stays out of `packages/contracts`. A payload that fails Zod goes straight to the dead-letter path, because retrying won't fix it.
- **D6. `business_id` for a job comes from the job row**, which was written by trusted SQL. Never from anything else (invariant 1, SEC-26).
- **D7. Dead-letter** is `pgmq.archive` plus a row in `private.job_failures`:
  - columns: `id`, `queue`, `msg_id`, `job_type`, `business_id` (nullable), `read_ct`, `error_code`, `error_detail` (redacted, ≤ 500 characters), `payload` jsonb (ids only, by D5), `failed_at`, `retried_at`;
  - plus a `notify` job of type `admin_alert` that carries the `job_failures.id`.
  - It sits in `private` with deny-all RLS (ADR-0015 exception). Admin reads come in B28.
- **D8. Admin retry** (flows §11 `dead → queued`): `private.job_retry_dead(failure_id)` re-sends the archived payload as a new message (`read_ct` 0) and stamps `retried_at`. It is idempotent: a second call is a no-op. It is granted to `service_role`, for B28 to call.
- **D9. Backoff** follows ADR-0003 §7: after failed read *n* (1 or 2), `set_vt` = 30 s · 4^(n−1), so 30 s and then 120 s. The 3rd failed read goes to the dead-letter path. `backoffSeconds()` is a pure function with unit tests.
- **D10. Deferral** follows ADR-0003 §8 and ADR-0013 §3. A handler returns or throws `Defer({ untilMs })`. The drain re-sends the same payload with `delay = ceil((untilMs − now)/1000)` and deletes the original, in one SQL call (`private.job_defer`), so the two can't half-happen. B07 also adds `nextKampalaMidnightWithJitter(now, rand)` (00:00 Kampala + 0–30 min) to `packages/domain/dates`. It is pure, with the clock and the random number injected (invariant 4).
- **D11. Signed drain (SEC-36):**
  - `POST /internal/jobs/drain` with headers `X-Kitabo-Timestamp` (unix seconds), `X-Kitabo-Nonce` (≥ 16 random bytes, hex) and `X-Kitabo-Signature`;
  - the signature is hex HMAC-SHA256 over `ts + "." + nonce + "." + rawBody`, compared in constant time;
  - |now − ts| ≤ 60 s;
  - the nonce is recorded in `private.drain_nonces` through `private.drain_nonce_use(nonce)`, which inserts or reports "seen" and purges rows older than 5 min in the same call;
  - any failure gives 401 with the generic error body, and it is checked before the body is parsed.
- **D12. The secret** is `INTERNAL_DRAIN_SECRET` (≥ 32 characters), read only in `apps/api/src/system/env.ts`. In the database it lives in Vault as `kitabo_drain_secret`, next to `kitabo_drain_url`.
- **D13. pg_cron job `kitabo-drain`** runs every minute and calls `private.drain_kick()`:
  - it reads both Vault secrets, signs with `extensions.hmac` and calls `net.http_post`;
  - **if either secret is missing, it does nothing.** So local, CI and a fresh hosted push are safe until the user sets the secrets.
  - pgTAP and vitest share one test vector, which proves that SQL signing and TS verifying agree.
- **D14. The drain loop:**
  - queues are read round-robin: `notify`, `ingest`, `extract`, `payments`, `scheduled`;
  - `read(queue, vt = 120 s, qty = 5)`;
  - the loop stops when a full pass over the queues finds nothing, when `deadline − now < 5 s`, or after `DRAIN_MAX_MESSAGES = 200` (bounded even where `deadline()` is null);
  - an unknown job type counts as a handler failure (retry, then dead-letter), so a job queued before its handler is deployed waits for the deploy and isn't lost.
  - **Exception:** `notify/admin_alert` stays queued, untouched, until a handler is registered. Otherwise the alert for a dead letter would itself dead-letter before B18 exists.
- **D15. `Queue` adapter** (ADR-0002): `send`, `read`, `delete`, `retryLater`, `deadLetter` and `defer`. `PgmqQueue` (system client → rpc) and `MemoryQueue` (unit tests) implement it. The handlers and the drain see only `Queue`.
- **D16. Fast path helper.** `kickDrain(runtime, drain)` calls `runtime.waitUntil(drain())`. B18 calls it after the webhook's 200. Until then, pg_cron is the only trigger.
- **D17. Entry → system facade** (user's choice, session 20). Lint stopped `app.ts` and `src/entry/**` from importing `system/**`, and the plan didn't cover the wiring. Now `src/system/index.ts` exports `buildInternalRoutes()`, and only `src/entry/**` may import that one file (lint regex plus 1 pass and 2 fail fixtures). `createApp` takes an optional `internal` sub-app and mounts it at `/internal`. If the system env is bad, only `/internal` fails closed (500 `misconfigured`, with the keys logged); `/v1` and `/health` keep working. The rejected option was a separate Vercel function.

**Changes made at build time** (session 20):
- The route sits at `system/internal-routes.ts`, not `routes/internal.ts` (D17).
- The drain answers **202 `{status:"accepted"}`** and runs through `runtime.waitUntil`, because `drain_kick` gives pg_net a 10 s timeout. The counts go to the `drain_done` log line.
- The domain helper is `nextLocalMidnightWithJitter(now, timeZone, rand)`, because `dates.ts` never hard-codes a zone. Callers pass `"Africa/Kampala"`.
- A parked `admin_alert` is re-sent with `job_defer` (900 s, `read_ct` 0), not left alone, so its read count can't climb toward the dead-letter limit.
- The integration test sits at `apps/api/test/system/db/jobs.test.ts`, because only `test/system/**` may import system code. It runs under `test:api-db`.

## Context

- **Invariants touched (CLAUDE.md #):** 1 (`job_failures` and the nonces are infra in `private`, with deny-all RLS; a job's tenant comes from the job row), 2 (the drain uses the system client, under `system/**`), 4 (the deferral date maths is pure), 8 (idempotent handlers, at-least-once), 9 (the job state machine, flows §11), 11 (the drain is verified before parsing), 12 (payloads carry ids only; logs redact), 15 (the deferral path).
- **ADRs:** 0003 (all of it), 0013 §3, 0015 (the infra-table pattern), 0002 (adapters).
- **Doc sections:** flo §7 (lines 190–212), flo §11 (269–280), aip §9.3, thr TB9, SEC-36, SEC-02 (the idempotency pattern), SEC-29 (definer rules).
- **Facts:** V01, V18, V23, V32, V60, V65 (Q7 answered); **Q17** is still open, and the drain doesn't need it because it uses `getDeadline()`.
- **Area rules:** `.claude/rules/database.md` and `.claude/rules/api.md` (they load by path).
- **Skills and docs to check at build time:** Supabase MCP `search_docs` for pgmq 1.5 function signatures (`send`, `read`, `set_vt`, `archive`, `delete`, `create`), pg_net `http_post`, `vault.create_secret`/`decrypted_secrets` and `cron.schedule`; then `\df pgmq.*` on the local stack to confirm. Also `@vercel/functions` exports, checked against the installed version.
- **Code read:** `apps/api/src/runtime.ts` (the `Runtime` interface); `entry/vercel.ts` (the stub runtime to replace); `entry/node.ts`; `app.ts` (`createApp` deps); `system/db.ts` (`createSystemDb`); `system/env.ts` (`loadSystemEnv`); `supabase/migrations/20261214170001_b06_rate_limits.sql` (the grants and owner pattern to copy); `supabase/tests/database/030_rate_limits.test.sql`.

## Design

- **Principle:** a transactional outbox on the database we already run, with at-least-once delivery made safe by idempotent handlers, and every external trigger authenticated before parsing.
- **Data.** Three migrations:
  1. `20261214180001_b07_extensions.sql`: `create extension if not exists pgmq; pg_cron; pg_net` (with `schema extensions` where the extension allows it).
  2. `20261214180002_b07_queues.sql`:
     - `pgmq.create` for `ingest`, `extract`, `notify`, `payments` and `scheduled`;
     - the `private` definer functions `job_enqueue`, `job_read`, `job_ack` (delete), `job_retry_later`, `job_dead_letter`, `job_defer` and `job_retry_dead`;
     - the `public` invoker wrappers, with grants to `service_role` only;
     - the table `private.job_failures` (RLS on, no policies; `unique (queue, msg_id)`, so recording the same dead letter twice is a no-op; an index on `business_id`);
     - revoke `pgmq` schema usage from `anon` and `authenticated`.
  3. `20261214180003_b07_drain.sql`:
     - `private.drain_nonces (nonce text primary key, seen_at timestamptz)`, with deny-all RLS;
     - `private.drain_nonce_use(text) returns boolean` and its `public` invoker wrapper for `service_role`;
     - `private.drain_sign(ts, nonce, body, secret)` and `private.drain_kick()`;
     - `cron.schedule('kitabo-drain', '* * * * *', 'select private.drain_kick()')`.
- **pgTAP** (`040_jobs.test.sql`, `041_drain.test.sql`):
  - `anon` and `authenticated` can't execute any `job_*`/`drain_*` function or read `pgmq.*`, `private.job_failures` or `private.drain_nonces`;
  - `service_role` can execute the wrappers;
  - enqueue then rollback leaves 0 messages;
  - `job_defer` gives a new msg with `read_ct` 0 and a vt ≥ the delay, and the original is gone;
  - `job_dead_letter` archives, writes 1 `job_failures` row and 1 `notify/admin_alert` job, and calling it again stays at 1 row;
  - `job_retry_dead` re-queues once;
  - `drain_nonce_use`: first call true, second false, rows older than 5 min purged;
  - `drain_sign` matches the shared test vector;
  - `drain_kick` without Vault secrets makes no `net.http_request_queue` row;
  - the cron job `kitabo-drain` exists with schedule `* * * * *`;
  - the matrix for the two infra tables: all 4 roles × read, insert, update and delete are denied.
- **Contracts:** none in `packages/contracts`, because the drain isn't part of the web↔api contract. The internal schemas are the `DrainBody` Zod (`{}` or `{queues?: QueueName[]}`) and the job payload schemas in `system/jobs/registry.ts`.
- **Flow (one drain call):**
  1. [network call] pg_cron → `drain_kick` → pg_net POST, or `kickDrain` from a webhook.
  2. `internalAuth` middleware: it reads the raw body (≤ 16 KiB), checks the headers, the timestamp and the constant-time HMAC, then [transaction] `drain_nonce_use`. Any failure → 401. Only then does it parse `DrainBody`.
  3. The loop, per message:
     - [transaction] `job_read`;
     - Zod-parse the payload (on failure → `job_dead_letter` with `invalid_payload`);
     - look up the handler (unknown → failure path, except the `admin_alert` rule in D14);
     - run it. ok → [transaction] `job_ack`. `Defer` → [transaction] `job_defer`. Error with `read_ct` < 3 → [transaction] `job_retry_later(backoff)`. Error with `read_ct` ≥ 3 → [transaction] `job_dead_letter` + an error log line.
  4. It returns `{processed, deferred, retried, dead, stopped_by}` as JSON with counts only, and logs the same line.
- **Invariants:**
  - #1: `job_failures` and `drain_nonces` are `private`, with deny-all RLS (ADR-0015), proved by the pgTAP matrix. Handlers get `business_id` from the parsed payload, which only trusted SQL wrote.
  - #2: every new TS file that touches the system client sits under `system/**`. The SEC-24 lint fixtures still pass.
  - #4: `nextKampalaMidnightWithJitter` takes `now` and `rand` as arguments.
  - #8: handlers are keyed by natural ids, and a "run twice → one effect" test uses the ping handler's idempotency table stub (the MemoryQueue test asserts one effect).
  - #9: the transitions are exactly flows §11, with one test per edge.
  - #11: verification comes before the parse, with a test for each of: bad signature, stale ts, future ts, reused nonce, missing header.
  - #12: the logger already redacts. Payloads hold ids only, and `error_detail` is truncated and passed through the B06 redactor.
  - #15: `Defer` resets `read_ct`, as proved in pgTAP and in a unit test.
- **Failure modes:**
  - The process dies after `read` and before `ack`: the message becomes visible again after the 120 s vt, the handler runs again, and that is safe by #8.
  - The process dies after the handler and before `ack`: same as above.
  - `job_defer` is one function call: a failure rolls back both halves, and the original reappears.
  - `job_dead_letter` fails: the message reappears with `read_ct` 4 and the dead-letter path runs again. The `unique (queue, msg_id)` stops a duplicate row.
  - pg_net POST fails or the API is down: the next minute tries again. Jobs wait and are not lost.
  - The secret leaks: rotate it in Vault and in env. Replays are limited by the ts window plus the nonce.
  - Too many cron runs pile up: each drain is bounded by the deadline or 200 messages. pg_cron runs one job per minute, well under 8 concurrent (V18). Overlapping drains are safe because the vt hides messages that are in flight.
- **Trade-offs:**
  - Chosen: definer functions + invoker wrappers, called through supabase-js rpc. Rejected: a direct Postgres connection (`postgres`/`pg`) from the API. That needs a new dependency, pooler config and a second credential, and loses the B06 pattern.
  - Chosen: the dead-letter record in our own table plus `pgmq.archive`. Rejected: relying on `pgmq.a_<queue>` alone. It has no error reason and no tenant column, and B28 would have to query the pgmq internals.

## Cost

- AI: none. WhatsApp: none (the alert is only queued, and sending is B18's job).
- Checks: local only. Hosted reads through MCP (advisors after a push, if approved) cost nothing.
- The session's cap is USD 0 for AI and 0 sends.

## Steps

The plan has 12 steps, more than about 6, so I recommend building it in a fresh session.

- [x] 1. Branch `b07-job-system` from `b06-api-foundation`. Check the `@vercel/functions` latest version (`pnpm view`) and add it pinned to `apps/api` `dependencies`. Read the pgmq/pg_net/vault/cron docs through MCP. (check: `pnpm install` ok; `pnpm typecheck` 0.)
- [x] 2. Migration 1 (extensions), `pnpm db:start`/reset locally, and confirm the signatures with `\df pgmq.*`. Record any shape that differs from ADR-0003 in facts.md as a V-row. (check: `select extname from pg_extension` lists all three.)
- [x] 3. Migration 2 (queues, `job_*` functions, `job_failures`) + `040_jobs.test.sql`. (check: `pnpm db:test` PASS, with the new file included.)
- [x] 4. Migration 3 (nonces, sign, kick, cron) + `041_drain.test.sql`, with the shared test vector in `supabase/tests/helpers/drain-vector.psql` mirrored in `apps/api/test/system/drain-vector.ts`. (check: `pnpm db:test` PASS.)
- [x] 5. `packages/domain`: `nextKampalaMidnightWithJitter` + tests (cases: before and after 21:00 UTC, jitter 0 and max, around a year boundary). (check: `pnpm test` for domain is green.)
- [x] 6. `system/env.ts`: `INTERNAL_DRAIN_SECRET`; `.env.example` line; env tests. (check: the tests pass, and a missing or short secret → `EnvError` naming the key only.)
- [x] 7. `system/jobs/queue.ts` (`Queue` interface, `PgmqQueue`, `MemoryQueue`), `backoff.ts` and `registry.ts` (job types, Zod payloads, `system.ping`). (check: the unit tests pass.)
- [x] 8. `system/jobs/drain.ts`: the loop, with a unit test for each flows §11 edge: ok, retry with 30/120 s, dead at the 3rd failure (1 failure row and 1 alert job), defer with `read_ct` 0, invalid payload → dead, unknown type → retry, `admin_alert` left queued, stop at deadline − 5 s, stop at 200, twice-delivered → one effect. (check: `pnpm test` green.)
- [x] 9. `system/internal-auth.ts` middleware + `routes/internal.ts` (`POST /internal/jobs/drain`) mounted in `createApp` (outside `/v1`, so it skips JWT auth and has its own 16 KiB body limit). Tests: valid → 200; bad signature, stale (61 s), future (61 s), reused nonce, missing header and body tampered after signing → 401 with the generic body. The shared vector verifies. (check: `pnpm test` green.)
- [x] 10. Entries: `entry/vercel.ts` uses `@vercel/functions` `waitUntil`/`getDeadline`; `entry/node.ts` keeps the tracked promise; `kickDrain` helper. Build the bundle. (check: `pnpm --filter @kitabo/api build` ok; `pnpm lint` 0, including the SEC-24 fixtures.)
- [x] 11. Integration test `apps/api/test/db/jobs.test.ts` (`pnpm test:api-db`): enqueue through SQL → signed POST to the in-process app → message processed against the local stack; a failing handler three times → a `job_failures` row; replaying the same signed request → 401. (check: `pnpm test:api-db` green.)
- [x] 12. Breaks and the full suite (see Verification). Then update the docs: database.md/api.md lines, the context-map row, and SEC-36 status (proposed edits, asked before saving). (check: all commands below green, breaks FAIL→PASS.)

## Files

- **Create:**
  - `supabase/migrations/20261214180001_b07_extensions.sql`, `…180002_b07_queues.sql`, `…180003_b07_drain.sql`;
  - `supabase/tests/database/040_jobs.test.sql`, `041_drain.test.sql`, `supabase/tests/helpers/drain-vector.psql`;
  - `apps/api/src/system/jobs/{queue,backoff,registry,drain,kick}.ts`, `apps/api/src/system/internal-auth.ts`, `apps/api/src/routes/internal.ts`;
  - `apps/api/test/system/{drain,backoff,internal-auth,queue}.test.ts`, `apps/api/test/system/drain-vector.ts`, `apps/api/test/db/jobs.test.ts`;
  - `packages/domain/src/dates/defer.ts` (or added to the existing dates module) + its test.
- **Change:**
  - `apps/api/package.json`, `pnpm-lock.yaml`;
  - `apps/api/src/app.ts` (mount `/internal`; optional `drain` dep), `entry/vercel.ts`, `entry/node.ts`, `system/env.ts`, `system/README.md`;
  - `.env.example`, `docs/facts.md` (V65 already added; more V-rows if the pgmq shapes surprise us);
  - `docs/security/threat-model.md` (the SEC-36 status), `memory.md`, `docs/history/sessions.md`.

## Acceptance criteria

- WHEN a job is enqueued inside a transaction that rolls back, KITABO SHALL leave no message on the queue.
- WHEN the drain is called without a valid signature, with a timestamp more than 60 s off, or with a nonce already used in the last 5 minutes, KITABO SHALL return 401 before parsing the body and run no job.
- WHEN a handler succeeds, KITABO SHALL delete the message.
- WHEN a handler fails on read 1 or 2, KITABO SHALL make the message visible again after 30 s or 120 s.
- WHEN a handler fails on read 3, KITABO SHALL archive the message, write exactly one `job_failures` row and queue exactly one `admin_alert` job.
- WHEN a handler defers, KITABO SHALL re-send the payload with the requested delay and `read_ct` 0, delete the original, and never count it towards the dead-letter limit.
- WHEN the same message is delivered twice, KITABO SHALL produce one effect.
- WHEN less than 5 s remains before the deadline, KITABO SHALL stop taking new messages.
- WHEN `anon` or `authenticated` call any queue or drain function, KITABO SHALL refuse.
- WHEN the Vault drain secrets are absent, the cron job SHALL make no HTTP call.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test`: exit 0, with every new unit test listed in the summary line.
- `pnpm db:test`: PASS, with 21 files (19 + 2).
- `pnpm test:api-db`: PASS, including `jobs.test.ts`.
- `pnpm --filter @kitabo/api build`: the bundle builds. A docker `/health` 200 is still the regression check.
- **Proves an invariant by breaking it (four breaks, each restored):**
  1. Swap the constant-time compare for `===` on a truncated signature, or skip the nonce check: the replay test FAILS (#11, SEC-36).
  2. Grant `EXECUTE` on `public.job_enqueue` to `authenticated`: pgTAP FAILS (ADR-0003 §3).
  3. Make `job_defer` use `set_vt` instead of re-send + delete: the `read_ct = 0` test FAILS (#15, ADR-0003 §8).
  4. Drop `unique (queue, msg_id)` on `job_failures`: the "dead-letter twice → 1 row" test FAILS (#8).

## Risks and open questions

- **pgmq 1.5.1 signatures** may differ from what ADR-0003 assumes (for example, `send` with a delay, or the `read` columns). Step 2 confirms them before any function is written. A surprise becomes a V-row.
- **pg_net from local Docker to the host API** isn't exercised. The local cron path is proved by pgTAP (the kick makes no call without secrets; the signature vector matches), and the integration test posts directly. A real cron → Vercel round trip waits for a hosted push plus Vault secrets, which needs the user's yes.
- **Q17** (Vercel max duration on the current plan) stays open. It is harmless because the loop reads `getDeadline()`.
- **Vercel preview protection** may block pg_net calls to preview URLs. If so, hosted cron targets production only, which still lacks `KITABO_ENV` (memory.md). That is a close-out question, not a build blocker.
- **Stacked branches:** this branch sits on B06, which is uncommitted. Step 1 needs B06 committed first, or B07 continues on the same working tree. I'll ask at build start.

## Progress

- 2026-12-14 · session 19 · plan written; Q7 answered (V65) · stopped for approval.
- 2026-12-14 · session 20 · built steps 1–12 on `b07-job-system`. D17 (the entry facade) was approved mid-build. V66 recorded.

## Result

Done locally on 2026-12-14 (session 20). Nothing is committed, pushed or deployed. The 3 migrations are not on Frankfurt.
- `pnpm lint` exit 0. `pnpm typecheck` exit 0. `pnpm test` 29 files / 367 passed. `node scripts/check-service-role.mjs`: 238 files, no key outside `system/**`.
- `pnpm db:test`: 21 files / 676 tests, PASS (the plan expected 21 files).
- `pnpm test:api-db`: 2 files / 11 passed, including `system/db/jobs.test.ts`: real enqueue → signed drain → ping processed; fail ×3 → 1 `job_failures` row + 1 `admin_alert`; replay → 401.
- `pnpm --filter @kitabo/api build` succeeds. The Docker image `kitabo-api:b07` serves `/health` 200. With no system env, `/internal/jobs/drain` → 500, and the log names the 2 keys only.
- Breaks, each restored and rerun green:
  1. Skip the nonce check → replay test FAIL.
  2. Grant `public.job_enqueue` to `authenticated` → pgTAP #9 FAIL.
  3. `job_defer` via `set_vt` → 5 pgTAP FAIL (`read_ct 0` among them).
  4. Drop `unique (queue, msg_id)` → `040_jobs` errors (`ON CONFLICT` has no matching constraint) FAIL.

## What we learned

- pgmq 1.5.1 functions are SECURITY INVOKER. The definer role needs explicit rights on the `pgmq` schema, its functions and its `q_`/`a_` tables (V66).
- Supabase lets `anon` and `authenticated` EXECUTE `net.http_post` by default. That's harmless while `net` is off the Data API, but worth knowing (V66).
- pg_net's body is jsonb, so the signer must sign the jsonb's exact text form. Use a constant `'{}'`.
- psql `-c "a; b; c"` runs as one transaction. An error at the end rolls back the whole smoke test.
- The SEC-24 lint wall needs a deliberate seam where entries compose the app (D17).

## Next session

```
Start B08 (packages/ai client: structured output, cost log, caching). Load its context-map row, write plans/B08-…md, and stop for approval before writing code.
```

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

lint + typecheck 0; `pnpm test` 29 files / 367; `pnpm db:test` 21 files / 676 PASS; `pnpm test:api-db` 11/11; 4 breaks FAIL→PASS; bundle builds; docker `/health` 200 (s20); PR #9 CI green, run 49310620559 (s21); migrations on Frankfurt (s24)
