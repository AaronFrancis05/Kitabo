# B18 · WhatsApp webhook + Messenger adapter + outbound cost log

Status: done (step 12, live Meta, optional and open)

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "merged PR #18, start B18"
**Builds on:** B03, B04 (tenancy, RLS), B06 (API, logger), B07 (pgmq, drain, `admin_alert`), ADR-0015 · **Gate:** none · **Branch:** `b18-whatsapp-webhook`

## Goal

Meta can deliver WhatsApp events to Kitabo safely. A signed delivery is checked over its raw bytes, stored once, however often Meta retries, and queued for the worker in under a second. A forged or altered delivery is refused before parsing. Delivery statuses for our own sends update a cost log and never move backwards. The worker gets a `Messenger` adapter that can reply inside the 24-hour window, addressed by the sender's business-scoped user ID (BSUID). Phone numbers are never stored raw. Nothing reads the messages yet: B19 (onboarding and consent) and B20 (media to extraction) add the `ingest` handler.

## Out of scope

- Reading or acting on messages: the `ingest` handler. Consent and onboarding are B19; media download, the SEC-08 host allowlist and extraction are B20. Until then `ingest` jobs **park**, they don't dead-letter (D7).
- Template messages and the template registry (B24); OTP through WhatsApp (B23).
- Linking a sender to a profile or business: B19, which turns phone hash or BSUID into a membership (SEC-26).
- Per-message prices (Q6 is still open). `cost_minor` stays null; B18 logs Meta's `pricing.category` and `pricing.type`.
- Buttons and interactive replies (B21).

## Decisions

- **D1 · Address = BSUID; phones hashed** (the user's choice, s42). Store the raw BSUID (`messages[].from_user_id` or `contacts[].user_id`, V82) and send to it with `recipient`. Phones are kept only as `phone_hash = HMAC-SHA256(PHONE_HASH_PEPPER, "phone:" + E.164)` plus `2567XXXXX123`, so domain §9's "raw phone never stored" holds. Reason: the phone can be absent for username users (V82), and a BSUID is useless outside our WhatsApp account. Recorded as **ADR-0018**.
- **D2 · Messaging tables live in `private`.** `private.wa_contacts`, `private.inbound_messages` and `private.outbound_messages` are system-only: RLS on with no policies, privileges revoked from `anon`, `authenticated` and `service_role`, and access only through `SECURITY DEFINER` functions. ADR-0018 adds this as a **second class to ADR-0015**: system identity and audit tables may hold a raw BSUID (never a phone) and are not disposable (kept until delete-my-data, B29). It supersedes domain §14's `public` placement and its `business_id null` rows, which invariant 1 forbids in `public`. Reason: the web app doesn't read these tables, so no Data API exposure is the safest default. B28 (admin) adds definer read functions.
- **D3 · One SQL call per delivery.** `private.wa_store_batch(jsonb)` runs in one transaction. It inserts inbound rows (`on conflict (wa_message_id) do nothing`), enqueues one `ingest` job per **new** row via `private.job_enqueue`, upserts contacts, applies statuses forward-only and handles BSUID changes. Storing and queueing commit together, so there is never a row without a job, or a job without a row (invariant 8, SEC-02).
- **D4 · Response codes.** Bad, missing or malformed signature → 401 and stop (SEC-01, flo §2). Valid signature but a shape we don't use (another `field`, or no messages or statuses) → 200 and log `wa_ignored`, so Meta doesn't retry garbage for 7 days (V80). DB failure → 500, so Meta retries (V80); the retry is harmless (D3). Body over 4 MB → 413 (Meta sends at most 3 MB, V80). Bad `hub.verify_token` → 403 (V78).
- **D5 · Stored payload is redacted, not dropped.** `wa_id`, `from` and `recipient_id` become `phone_hash` + `phone_masked`; `profile.name` and `profile.username` are dropped. Text bodies, captions and media IDs stay, because the worker needs them (B13, B20) and SEC-20 needs the record. Nothing from the payload is ever logged (SEC-14).
- **D6 · Statuses only move forward.** The rank is `pending` < `sent` < `delivered` < `read`/`played`, and `failed` is terminal. A late webhook never moves a status back (V80).
- **D7 · `ingest` parks until B19.** The drain's park rule (today `admin_alert` only, B07) is widened to a `PARKABLE` set {`admin_alert`, `wa.ingest`}. B19 adds the handler, and the parked messages then run; none are lost.
- **D8 · Sending.** `sendText` goes through a system function. It (1) checks the 24-hour window from `wa_contacts.last_inbound_at` (V85); outside it, returns `outside_window` and doesn't send. (2) Inserts `outbound_messages(idempotency_key unique, status pending)`; if the key already exists with a `wa_message_id`, it returns that and doesn't send again (invariant 8). (3) POSTs to Graph `v27.0` (V83), with the version in env. (4) Stores the `wamid`. Bodies over 600 chars are refused by the adapter (product rule).
- **D9 · `admin_alert` handler (owed since B07).** It sends a ≤ 600-char alert to `ADMIN_WA_USER_ID` (a BSUID, optional env) when the window is open. Otherwise it logs `admin_alert_undelivered` at error level, and Sentry picks that up in B30. Either way the job completes.
- **D10 · Verify order.** Read raw bytes (`arrayBuffer`) → length cap → HMAC with `timingSafeEqual` over equal-length buffers → `JSON.parse` → Zod. Meta gives no unicode-escaping rule (V79), so raw bytes are the only safe input.
- **D11 · Phone-hash scope prefix.** The HMAC input is `"phone:" + E.164`, matching ADR-0015's `"<scope>:<id>"` form. B23 and B19 must hash the same way, so the helper lives in `apps/api/src/system/whatsapp/identity.ts` and its tests pin a vector.
- **D12 · Live check is optional** (the user's choice, s42). Steps 1–11 prove everything locally with signed fixture payloads and a fake Messenger. Step 12 (a real webhook on a Vercel preview plus one reply) runs once the user adds the Meta keys.

## Context

- Invariants touched: **1** (new tables: RLS, no tenant leak), **2** (new secrets read only under `system/**`), **8** (idempotent store and send), **11** (verify before parse), **12** (phones hashed and masked; logger redacts).
- ADRs: 0002 (adapters), 0003 (pgmq, `waitUntil`), 0015 (private tables, amended by 0018), **0018 (new)**.
- Doc sections: flo §2; dom §9 (phone_hash), §14; thr TB1; SEC-01, SEC-02, SEC-06, SEC-14, SEC-20, SEC-26.
- Facts: **V78–V85** (Meta, checked 2026-12-16), V32 (`waitUntil` deadline), V60 (secret key); Q6 (prices still open).
- Area rules: `.claude/rules/api.md`, `.claude/rules/database.md` (they load when you open those files).
- Code read: `apps/api/src/system/index.ts` (`buildInternalRoutes`), `system/env.ts` (`loadSystemEnv`), `system/jobs/{registry,drain,kick,queue}.ts` (`ADMIN_ALERT`, `PARK_S`, `kickDrain`), `log.ts` (`maskPhone`, `scrub`), `app.ts` (route mount), migration `20261214180003_b07_drain.sql` (`private.job_enqueue`).

## Design

- **Principle:** the edge does only verify → store-and-enqueue (one transaction) → 200. Everything else is at-least-once work keyed by natural IDs.
- **Data:** migration `2026121?_b18_whatsapp.sql`:
  - `private.wa_contacts(wa_user_id text pk check ^[A-Z]{2}\.[A-Za-z0-9]{1,128}$, phone_hash text null check hex64, phone_masked text null, first_seen_at, last_inbound_at timestamptz, previous_user_id text null)`.
  - `private.inbound_messages(id uuid pk, wa_message_id text unique not null, wa_user_id text not null → wa_contacts, phone_number_id text, type text, sent_at timestamptz, received_at default now(), payload_redacted jsonb, status text check in (received, parked, processed, failed))`. No `business_id` yet; B19 adds `business_id null` + the link.
  - `private.outbound_messages(id uuid pk, idempotency_key text unique, business_id uuid null, wa_user_id text, category text null, pricing_type text null, template_name text null, wa_message_id text unique null, status text check (pending, sent, delivered, read, played, failed), status_rank smallint, error_code text null, cost_minor bigint null, cost_currency char(3) null, created_at, sent_at, updated_at)`.
  - Functions: `private.wa_store_batch(p jsonb) returns jsonb {inserted, duplicate, statuses}`, `private.wa_outbound_begin(key, wa_user_id, body_len)`, `private.wa_outbound_finish(key, wamid)` and `private.wa_window_open(wa_user_id)`. All are definer, `search_path = ''`, owned by `kitabo_definer`, with arguments bounds-checked; `execute` is granted to the system role only.
  - pgTAP `070_whatsapp.test.sql`:
    - RLS on, no policies, privileges revoked for 3 roles × 3 tables.
    - The same batch twice → 1 inbound row and 1 `ingest` job.
    - Status `read` then a late `delivered` → still `read`.
    - A `system` user-changed message re-keys the contact.
    - A `business_id` in the payload lands nowhere (SEC-26).
    - A phone digit string in `wa_user_id` is refused.
- **Contracts:** none in `packages/contracts`, because Meta's payload is internal to `system/**`. The Zod schema lives in `system/whatsapp/payload.ts`. It is strict on the fields we read and lets unknown keys through, because Meta adds fields.
- **Flow (POST `/webhooks/whatsapp`):**
  1. Raw bytes; reject over 4 MB.
  2. Verify HMAC (constant time) → 401.
  3. `JSON.parse` + Zod → invalid shape gives 200 and `wa_ignored`.
  4. Redact (hash and mask phones, drop names).
  5. [transaction] `wa_store_batch` → 500 on error.
  6. 200.
  7. `kickDrain(['notify'])` and not `ingest`, because ingest parks; B19 flips that.
  8. Log `wa_webhook` with counts and duration (SEC-06 metric).
- **Flow (send):** `sendText(addr, body, idemKey)`:
  1. [transaction] window check + `wa_outbound_begin`.
  2. [network call, Graph] POST `/messages` with `recipient` = BSUID.
  3. [transaction] `wa_outbound_finish`.
  - Status webhooks then advance the row (D6).
- **Invariants:**
  - 1: the new tables sit in `private`, deny-all, proved by pgTAP; the payload never supplies `business_id`.
  - 2: `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN` and `PHONE_HASH_PEPPER` are read in `system/env.ts` only; SEC-24 lint unchanged.
  - 8: unique `wa_message_id`, unique `idempotency_key`, store + enqueue in one transaction.
  - 11: verify before parse; break test in Verification.
  - 12: hash + mask, names dropped, logger never gets the payload.
- **Failure modes:**
  - Crash after the store commits but before the 200: Meta retries, the duplicate is a no-op, 200.
  - Crash before the commit: nothing stored, Meta retries.
  - Graph send fails: the outbound row stays `pending` and the job retries with the same key. A send that succeeded but wasn't recorded may duplicate one message. That's accepted, since Meta has no idempotency key; noted in ADR-0018.
  - Drain kick lost: pg_cron's 1-minute drain catches up (B07).
- **Trade-offs:**
  - Chosen: BSUID stored raw in `private`. Strongest rejected option: encrypt the phone. Breaks "raw phone never stored", adds a key to rotate, and still can't reach username-only users.
  - Chosen: one SQL function per delivery. Rejected: per-message inserts from TypeScript. They lose the atomic store + enqueue, and cost N round trips against the < 1 s budget.

## Cost

- AI: 0 calls.
- WhatsApp: 0 sends in steps 1–11, which use the fake Messenger and signed fixtures. Step 12: at most 1 service reply inside the window, sent only after the user says yes (CLAUDE.md "Ask before … sending a real WhatsApp message").
- Session cap: USD 0.

## Steps

- [x] 1. Write ADR-0018 (proposed → accepted when this plan is approved), index it, and amend dom §14 and the ADR-0015 table with a pointer, not a copy. (check: heading grep plus a link check of the touched docs)
- [x] 2. Migration and functions (D2, D3, D6), then `pnpm db:test` with `070_whatsapp.test.sql`. (check: PASS, prior 776 + new)
- [x] 3. `system/whatsapp/signature.ts` + `identity.ts` (phone hash and mask, BSUID check) with unit tests: valid, invalid, missing, body modified, wrong length, and a pinned hash vector. (check: tests pass)
- [x] 4. `system/whatsapp/payload.ts` (Zod) + `redact.ts`, with fixtures for text, image, document, audio, status sent/read/failed, `system` user-changed, username-only (no `from`) and unknown field. (check: tests pass; a fixture with a phone in it → no raw digits in the output)
- [x] 5. Env: `loadWhatsAppEnv` (`WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_GRAPH_VERSION` default `v27.0`, `PHONE_HASH_PEPPER` ≥ 32 chars, `ADMIN_WA_USER_ID` optional) + `.env.example` names. Missing keys → `/webhooks/whatsapp` fails closed with 500 and the log names the keys (SEC-47). (check: env tests)
- [x] 6. Route `GET` + `POST /webhooks/whatsapp`, built in `system/index.ts` and mounted in the entries (D4, D10). Route tests with a fake store cover every D4 code. (check: tests pass)
- [x] 7. `Messenger` interface + `MetaCloudMessenger` (fetch, 10 s timeout, fixed `graph.facebook.com` base) + `MemoryMessenger`; `sendText` service (D8). Tests with stubbed fetch check the request shape against V83/V82, that the 600-char limit refuses, that the same key twice gives 1 send, and that a closed window gives no send. (check: tests pass)
- [x] 8. Jobs: `wa.ingest` definition (no handler, parkable, D7); `admin_alert` handler (D9); widen the drain park rule. (check: registry and drain tests)
- [x] 9. `pnpm test:api-db`: a signed fixture POSTed twice to the real local stack → 1 row and 1 job; a status update; a bad signature → 401 with 0 rows; duration logged. (check: all pass)
- [x] 10. Full checks + breaks: (a) make `verifySignature` return true → the signature and route tests FAIL; (b) drop the `wa_message_id` unique in a scratch migration → pgTAP FAILs; restore both → PASS. Then `pnpm --filter @kitabo/api build`, docker `/health` 200. (check: evidence lines)
- [x] 11. Close-out docs: SEC-01, 02, 06 and 26 statuses in the threat model; plan Result. Propose CLAUDE.md, rules and context-map lines (ask first). Push the migration to Frankfurt (ask first). (check: advisors show INFO only)
- [x] 12. *(Optional, needs the user's Meta keys.)* Keys in `.env.local` and the Vercel preview env → register the webhook URL in Meta → `GET` verify succeeds → one message from the test phone gives 1 inbound row → with the user's yes, one reply → status rows advance. (check: row counts + the `wamid`)

## Files

- Create:
  - `docs/adr/0018-whatsapp-identity-bsuid.md`
  - `supabase/migrations/2026121?_b18_whatsapp.sql`
  - `supabase/tests/database/070_whatsapp.test.sql`
  - `apps/api/src/system/whatsapp/{signature,identity,payload,redact,store,messenger,send,routes}.ts`
  - tests under `apps/api/test/system/whatsapp/`
  - fixtures under `apps/api/test/fixtures/whatsapp/`
- Change:
  - `apps/api/src/system/{env,index}.ts`
  - `system/jobs/{registry,drain}.ts`
  - `src/entry/{node,vercel}.ts` (mount)
  - `.env.example`
  - `docs/adr/README.md`, `docs/adr/0015-*.md` (table row → pointer), `docs/architecture/domain.md` §14
  - `docs/security/threat-model.md` (statuses)
  - `memory.md`

## Acceptance criteria

- WHEN a POST's `X-Hub-Signature-256` is missing, malformed or wrong, or the body was altered, KITABO SHALL answer 401 without parsing the body and store nothing.
- WHEN Meta delivers the same message twice, KITABO SHALL keep 1 `inbound_messages` row and 1 `ingest` job.
- WHEN a status webhook arrives later than a further-along one, KITABO SHALL keep the further-along status.
- WHEN a message comes from a username-only user (no `from`), KITABO SHALL store it keyed by BSUID.
- WHEN a payload contains a phone number, KITABO SHALL store only its HMAC and `2567XXXXX123` mask, and log neither.
- WHEN `sendText` is called twice with one idempotency key, KITABO SHALL call Graph at most once after the first success.
- WHEN the 24-hour window is closed, KITABO SHALL not send free-form text.
- WHEN `hub.verify_token` matches on GET, KITABO SHALL echo `hub.challenge` with 200; otherwise 403.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0, prior 76 files / 1,106 tests + new.
- `pnpm db:test` → PASS, 776 + new. `pnpm test:api-db` → 14 + new, all pass.
- `pnpm --filter @kitabo/api build` → bundle builds; docker `/health` 200.
- **Proves an invariant by breaking it:**
  - (a) invariant 11: `verifySignature` → `return true`, and the signature + route tests FAIL;
  - (b) invariant 8: drop the `wa_message_id` unique, and pgTAP's twice-delivered case FAILs.
  - Restore both → PASS.

## Risks and open questions

- Meta documents no response-time limit (V80). SEC-06's < 1 s is our own target, measured in step 9 locally and in step 12 live.
- The full list of message `type` values wasn't captured (V81). Unknown types are stored with their `type` and handled later (B19/B20), never rejected.
- Per-message prices: Q6 (open). `cost_minor` stays null.
- A send that succeeds at Meta but whose `wamid` isn't recorded may repeat once on retry (D8). Accepted for the prototype; ADR-0018 records it.
- Admin alerts outside the 24-hour window aren't delivered by WhatsApp until a utility template exists (B24); they stay error logs.

## Progress

- 2026-12-16 · session 42 · plan written (review). Meta facts V78–V85 recorded; D1 and D12 chosen by the user. Approved by the user: build in a fresh session.
- 2026-12-16 · session 43 · steps 1–11 done. Frankfurt push and rule lines approved by the user; commit + PR approved.
- 2026-12-16 · session 44 · step 12 in progress. Vercel protection solved (V86): the user approved a `kitabo-api` bypass secret (note `meta-webhook`, kept in `.env.local` as `VERCEL_PROTECTION_BYPASS`) and preview redeploys; the user added `INTERNAL_DRAIN_SECRET` to Preview. Preview `dpl_FsSBLgEcivgnCZUnpsg3KCwCKG6V` (commit `8705c25`), alias `kitabo-api-git-b18-whatsapp-webhook-aaron-francis.vercel.app`: handshake 200 echoing the challenge, wrong token 403, unsigned POST 401, no bypass 302. Next: the user registers the callback URL in Meta. Then 2 test messages from the user: rows stay 0/0/0; a live runtime-log stream shows no POST from Meta; Graph `GET /{app-id}/subscriptions` → `[]` (no webhook saved on the app; the app secret is valid). Next: save the callback URL + subscribe the `messages` field, then resend. With the user's yes, `POST /{app-id}/subscriptions` → `{success:true}`, read back active + `messages` (V88). 11:21 UTC: 2 signed POSTs → 200, each 1 `status` (`statuses_unmatched` 1: a dashboard-sent business → phone message, no outbound row of ours), `wa_contacts` 1 (`last_inbound_at` null), `inbound_messages` 0. Next: a message from the phone to the test number. 11:23:27 UTC: the user's "hi" → signed POST 200, `inserted 1`; rows contacts 1 / inbound 1 (`text`, `received`, wamid …`F17CMA`) / outbound 0; contact `last_inbound_at` 11:23:26; regex check finds no raw `256…` phone in the payload, `wa_user_id` or the contact row. Note: a `wamid` base64-encodes the sender's phone, so treat it as personal data in logs and docs. Next: the 1 reply, with the user's yes. 11:26 UTC, with the user's yes: `sendText` via the real path → `wa_outbound_begin` row (`pending`) → Graph 400, Meta code `131030` → `MessengerError`; nothing sent, row stays `pending` for a same-key retry, as D8 intends (V89, Q40). `MessengerError` keeps only the code, not Meta's `error_data.details`. 11:30 UTC, user's choice: one retry with the same key, `to: <phone>` from `.env.local` `B18_TEST_TO` (window + row still on the BSUID) → `sent`, wamid …`RBAA==`; 3 signed status POSTs → `statuses_applied` 1 each; row `pending` → `read`; rerun → `already_sent`, no Graph call (invariant 8). **Step 12 done.**

## Result

Steps 1–11 done; step 12 (live Meta) is open.
- `pnpm lint` and `pnpm typecheck` exit 0. `pnpm test` → 83 files / 1,173 passed (was 76 / 1,106).
- `pnpm db:test` → PASS, 25 files / 810 (776 + 34 in `070_whatsapp.test.sql`). Frankfurt: `db push --remote --dry-run` listed only `20261216120001`; pushed; `migration list --remote` local = remote (15); `get_advisors` security INFO only (`rls_enabled_no_policy` on the 6 deny-all `private` tables, 3 new), performance INFO `unused_index` only, no WARN.
- `pnpm test:api-db` → 4 files / 19 passed (14 + 5). A signed fixture POSTed twice gives 1 row and 1 job, a bad signature gives 401 and 0 rows, and `wa_webhook` logs `ms` < 1000.
- Break (a): `verifySignature` → `return true` → signature + route tests 10 FAIL; restored → 26 pass.
- Break (b): dropped `inbound_messages_wa_message_id_key` → `pnpm db:test` FAIL; re-added → PASS 810.
- `pnpm --filter @kitabo/api build` exit 0. Docker `kitabo-api:b18` `/health` 200. With no WhatsApp keys, `GET /webhooks/whatsapp` → 500 `misconfigured`, and the log names keys only.
- Threat model: SEC-01 and SEC-02 done; SEC-06 and SEC-26 in-progress (live p95 needs step 12; the rest of SEC-26 is B19–B21).
- Spent: USD 0 AI, 0 WhatsApp sends.
- Not verified: the `system.previous_user_id` shape for a number change is assumed from V82, not seen in a real payload; the Graph request shape is checked against the docs (V83), not against Meta.

## What we learned

- `admin_alert` must never throw: a failed alert dead-letters, and a dead letter enqueues another alert, so it would loop. It logs `admin_alert_undelivered` instead.
- A pending `outbound_messages` row means "send again", not "sent". Tests whose fake deleted the row hid this.
- The global 1 MB body limit ran before the route's 4 MB limit (Design step 1), so `/webhooks/*` now skips it and the route sets its own.
- `previous_user_id` must come from the input, not a left-joined row, or it is null when the old contact is unknown.
- `erasableSyntaxOnly` forbids constructor parameter properties; use plain fields.

## Next session

> Plan B19 (onboarding state machine + consent) from the B19 row of docs/context-map.md. B18 is done; its optional step 12 (live Meta test) waits for the user's Meta keys.

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

plan approved (s42); Meta facts V78–V85; steps 1–10 (s43): ADR-0018; lint + typecheck 0; `pnpm test` 83 / 1,173; `pnpm db:test` 25 / 810 PASS (local); `pnpm test:api-db` 19/19; breaks (a) 10, (b) FAIL → PASS; bundle 0; docker `/health` 200; SEC-01, SEC-02 done; Frankfurt push (15), advisors INFO only; PR #19 CI green (run 49764962437), merged `bd25e74` (s43); step 12 live (s44): Meta POSTs 200, inbound 1 (`text`), reply sent (to phone, V89) → `read` via 3 applied statuses, rerun `already_sent`
