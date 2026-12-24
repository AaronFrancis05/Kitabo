# B19 · Onboarding state machine + consent

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Then plan B19 (onboarding state machine + consent) from the B19 row of docs/context-map.md. Include Q40 in the plan: log Meta's error_data.details in MessengerError, and decide how B19 replies are addressed until BSUID sends are confirmed."
**Builds on:** B03 (businesses, profiles, memberships, consents, audit_log), B04 (accounts), B07 (jobs), B18 (webhook, `wa.ingest`, Messenger, outbound log) · **Gate:** none · **Branch:** `b19-onboarding-consent`

## Goal

A shop owner who messages Kitabo's WhatsApp number for the first time is greeted, shown the terms and privacy links, and asked to agree with a button. If they agree, Kitabo creates their account, business, owner membership and consent records, asks the shop's name, asks which wallets they use (MTN MoMo, Airtel Money, bank, all with buttons), creates those accounts plus a cash account, and asks for the first statement or receipt. If they decline, Kitabo keeps only a hashed phone and the decline, and drops what they sent. Nothing they send is processed before consent.

## Out of scope

- Processing the first document, and the `first_upload → active` move: **B20** (B19 parks media for it).
- "Delete my data" and the `deleting` state: **B29**.
- Templates outside the 24-hour window, STOP for the Monday summary: **B24** (B19 only records the opt-in, SEC-48).
- Web sign-in and attaching a phone to the Auth user: **B23** (Q41).
- Luganda copy: strings live in one module keyed by locale; only `en` is written now (Luganda review needs a speaker, Q36/Q38 pattern).
- Several businesses per phone (domain §2 list-button picker): v1 assumes one.
- The final terms and privacy text: **L4** (B19 serves a plain draft).

## Decisions

- **D1 · Reply addressing (Q40), the user's choice "both 1 and 2, implemented carefully":** code sends by **BSUID only** (ADR-0018 unchanged), and every check runs on `MemoryMessenger`. A **dev-only fallback** exists for live tests on the test number: when Meta answers **131030** and the BSUID is in `WA_DEV_RECIPIENTS` (env, `BSUID=E.164` pairs), `MetaCloudMessenger` retries **once** with `to: <phone>`. Guards: the existing `KITABO_ENV` (`development | test | preview | production`, required, no default; `apps/api/src/env.ts`); boot fails if `WA_DEV_RECIPIENTS` is set while `KITABO_ENV=production`; the phone lives only in `.env.local` / the Vercel preview env, never in the database, a job payload or a log (the log line carries the mask and `dev_fallback: true`); any other error code or an unlisted BSUID gets no retry. Removed once Q40 is answered (Risks).
- **D2 · `MessengerError` keeps Meta's detail (Q40):** add `details` from `error.error_data.details` (and `error.message` when no details), cut to 300 characters with digit runs of 7 or more masked, so 131030's meaning shows up in logs without leaking a phone. `error_code` on `outbound_messages` stays as is.
- **D3 · Auth user without a phone (Q41), the user's choice, adjusted by the step-1 probe (V91):** Auth refuses a user with no phone and no email, so B19 creates it with **no phone** and a synthetic, undeliverable email `<auth_user_id>@wa.kitabo.invalid` (`email_confirm: true`, `app_metadata: { source: "wa_onboarding" }`). The `auth_user_id` is generated and stored in `wa_onboarding` **before** the call and passed as `id`, so a retry sends the same request and treats **422 `email_exists`** as "already created". No personal data reaches Auth. B23 decides how a phone is attached (Q41, second half).
- **D4 · Reply buttons, the user's choice (V90):** consent = "I agree" / "No thanks"; wallets = "MTN MoMo" / "Airtel Money" / "Both", then "Bank account too?" = "Yes" / "No". Button ids are fixed constants (`ob:agree`, `ob:decline`, `ob:w:mtn`, …), and the handler acts only on an id it knows **for the current state**; typed text that matches a button title (`yes`, `1`, `agree`, case-folded) is accepted too, because some phones and WhatsApp Web users type instead. Anything else re-asks the same question (max 3 times, then a short "reply HELP" note, no loop).
- **D5 · Terms links, the user's choice (s45: hosted on the API):** `apps/api` serves two public, plain-text pages, `GET /legal/terms` and `GET /legal/privacy`, outside `/v1` (no sign-in). The text lives in `apps/api/src/legal/{terms,privacy}.ts` as string constants (no markdown loader in the bundle), opens with "Draft, version `<CONSENT_VERSION>`" and says plainly what Kitabo keeps (hashed phone, BSUID, messages, books), who processes it (Meta, Supabase in Frankfurt, the AI provider) and how to delete it. It claims no legal compliance: L4 writes the real text and bumps the version. Response: `text/plain; charset=utf-8`, `Cache-Control: public, max-age=300`, the existing secure headers (CSP `default-src 'none'` suits plain text). Plain text is not web UI, so Gate D2 holds. `TERMS_URL` and `PRIVACY_URL` stay env settings (Zod `https://`), pointing at `https://kitabo-api.vercel.app/legal/…` (public, checked 200 without login in s45), so L4 can move them. `CONSENT_VERSION` default `2026-12-draft`. `TERMS_URL` and `PRIVACY_URL` are required only when the WhatsApp settings are set (same optional group as B18), so a production build without WhatsApp still boots; `CONSENT_VERSION` lives in `ApiEnv` with its default (s46).
- **D6 · Consents written on "I agree":** `terms`, `privacy`, `ai_processing`, plus a new kind **`wa_templates`** (the opt-in SEC-48 needs before B24 sends any template). The consent message says so in one line. Default; change at approval if you'd rather ask separately.
- **D7 · Username-only senders (no phone, V82):** `profiles.phone_hash` is `not null`, and B23 can't sign them in by phone. B19 replies once, politely, that Kitabo needs a WhatsApp account with a phone number for now, and keeps them in `new_number`. Default; avoids a schema change to `profiles`.
- **D8 · Where onboarding state lives:** a new system table `private.wa_onboarding` (ADR-0018 class: deny-all RLS, definer functions only), one row per `wa_user_id`: `state`, `profile_id`, `business_id`, `auth_user_id`, `asks` (re-ask counter), `wallets_pending`, `updated_at`. Not columns on `wa_contacts`, so the identity table stays identity-only.
- **D9 · State changes are compare-and-set:** `private.wa_onboarding_step(wa_user_id, expected_state, …)` locks the row, checks `state = expected_state`, applies the change and its rows in **one transaction**, or returns `stale`. A job that runs twice, or two messages handled at once, can't apply a step twice (invariants 8, 9).
- **D10 · Every reply's idempotency key** is `ob:<inbound wamid>:<n>`, so a retried `wa.ingest` job never sends twice (B18 `sendText` semantics).
- **D11 · Business name input** is untrusted text: trimmed, control characters removed, 1–80 characters (the `businesses.name` check), no links (`http`, `www.`) — otherwise re-ask. Stored as data, never fed to a model.

## Context

- Invariants touched (CLAUDE.md #): 1 (tenant isolation), 2 (secret key in `system/**` only, Auth admin call), 8 (idempotent), 9 (state machine), 10 (untrusted input), 11 (verified inbound, unchanged), 12 (personal data), 13 (audit_log append-only).
- ADRs: 0004, 0005 (§4: accounts only from onboarding), 0015, 0018.
- Doc sections: flo §8 (onboarding machine), dom §2 (tenancy), §3 (accounts), §14 (messaging, superseded by 0018); thr SEC-03, SEC-14, SEC-26, SEC-48.
- Facts and open questions: V82, V83, V85, V89, V90, Q40, Q41 (`grep -nE "V8[2-9]|V90|Q4[01]" docs/facts.md`).
- Skills and docs: Supabase MCP `search_docs` for Auth admin `createUser` (checked 2026-12-16: examples show email or phone only → Q41); Meta reply-buttons page (V90).
- Code read: `apps/api/src/system/whatsapp/{messenger,send,store,redact,payload,identity}.ts`; `apps/api/src/system/jobs/{registry,drain}.ts` (`WA_INGEST` is parkable until B19 registers a handler); `apps/api/src/system/env.ts`; migrations `*_b03_tenancy_tables.sql`, `*_b04_books_reference.sql` (accounts), `*_b18_whatsapp.sql`.

## Design

- **Principle:** a pure state machine decides; one definer function per transition applies it atomically; side effects (Auth user, sends) are idempotent and happen around it.
- **Data** (migration `20261217100001_b19_onboarding.sql`):
  - `alter type public.consent_kind add value 'wa_templates'`.
  - `private.wa_onboarding(wa_user_id pk → wa_contacts, state text check in ('new_number','consent_pending','declined','business_name','wallets','wallets_bank','first_upload','active'), auth_user_id uuid, profile_id uuid, business_id uuid, wallets_pending text check in ('mtn','airtel','both'), asks smallint 0..3, created_at, updated_at)`; RLS on, no policies, revoked from `anon`, `authenticated`, `service_role`.
  - Definer functions (owned by `kitabo_definer`, `search_path = ''`, exposed to the system role through thin `public` wrappers like B18's): `wa_onboarding_get(wa_user_id)`, `wa_onboarding_start`, `wa_onboarding_decline` (sets `declined`, replaces the contact's inbound `payload_redacted` with `{type, dropped: true}`), `wa_onboarding_agree(wa_user_id, auth_user_id, consent_version)` (creates business with null name, profile from `wa_contacts.phone_hash/phone_masked`, owner membership, 4 consents, audit rows), `wa_onboarding_name(wa_user_id, name)`, `wa_onboarding_wallets(wa_user_id, choice, bank bool)` (accounts: cash + chosen wallets, `msisdn_hash` null until B20 reads a statement), `wa_inbound_get(id)`, `wa_inbound_set_status(id, status)`.
  - `business_id` comes only from `wa_onboarding.business_id`, set by `wa_onboarding_agree` (SEC-26).
  - SEC-03 sweep: `private.wa_drop_unconsented()` on pg_cron hourly: inbound rows `parked` for > 24 h whose contact isn't past `consent_pending` get `{type, dropped: true}` and status `failed`.
  - pgTAP `080_onboarding.test.sql`: RLS on, zero policies, no grants to the 3 roles; each transition from the wrong state → `stale`, nothing written; agree twice → 1 business, 1 membership, 4 consents; decline drops payloads; payload `business_id` never used; 4 roles × own/other tenant can read the created business/accounts/consents as RLS already allows (owner yes, other tenant no); sweep drops at 24 h, keeps at 23 h.
- **Contracts:** none (no web route; `packages/contracts` untouched).
- **Flow** (`wa.ingest` handler, `apps/api/src/system/whatsapp/onboarding/handler.ts`):
  1. Load the inbound row and the contact's onboarding row [transaction]. No row → `wa_onboarding_start`.
  2. Turn the message into an input: `button(id)`, `text(s)`, `media`, `other` (pure, `input.ts`).
  3. `machine.ts` (pure): `(state, input, contact) → { step, replies[] }`.
  4. If the step is `agree`: store a new `auth_user_id` if none [transaction], Auth admin create user with that id and the synthetic email; 200 or 422 `email_exists` both mean done [network call], then `wa_onboarding_agree` [transaction].
  5. Other steps: the matching definer function [transaction]; `stale` → do nothing, mark processed.
  6. Replies through `sendText` / new `sendButtons` with keys `ob:<wamid>:<n>` [network call].
  7. Mark the inbound row `processed`, or `parked` for media before `first_upload` is reached and for any message in `first_upload` (B20 picks those up).
- **Messenger:** `sendButtons(to, body, buttons[≤3])` (V90 limits checked before the call); `MessengerError.details` (D2); dev fallback (D1) in one private method, unit-tested.
- **Invariants:**
  - 1: new rows in `public` all carry the `business_id` from `wa_onboarding_agree`; system tables follow ADR-0018.
  - 2: the Auth admin call lives in `apps/api/src/system/auth/admin.ts`; SEC-24 lint already covers `system/**`.
  - 8: compare-and-set transitions + reply keys; agree-twice test.
  - 9: the machine is the only place states change; a table test lists every allowed edge (flo §8) and rejects the rest.
  - 10: button ids checked against a fixed set; names cleaned (D11); no model call.
  - 12: no raw phone anywhere; the fallback phone only in env (D1), masked in logs.
  - 13: audit rows for account creation, consent and decline, via `private.audit_write`.
- **Failure modes:**
  - Auth user created, then the process dies before `wa_onboarding_agree`: the id was stored first (D3), so the retry repeats the same create, gets 422 `email_exists`, and carries on. No orphan Auth user.
  - Send fails after a transition: the job retries; the transition returns `stale`, the reply key re-sends only if no wamid was recorded.
  - Outside the 24-hour window (`outside_window`): no send; the state stays; the next message the owner sends resumes the question.
  - 131030 in production: the send fails, the job retries per B07 and dead-letters with an admin alert; Q40 stays the blocker.
- **Trade-offs:** chosen: a pure machine + one definer function per transition. Rejected: one big `wa_onboarding_handle(payload)` SQL function — fewer round trips, but untestable without a database and it would have to parse untrusted payloads in SQL.

## Cost

- AI: none (no model call in B19).
- WhatsApp: service messages inside the window; free-form replies are not charged per V85/Q6 as recorded. Live step: about 8 sends on the test number to the user's own phone, which needs the user's yes at step 12.
- Session cap: USD 0 AI.

## Steps

- [x] 1. Q41 probe: on local Supabase, Auth admin create user with no phone/email, then delete it (check: refused 400 `validation_failed`; synthetic `.invalid` email + chosen id → 200, repeat → 422 `email_exists`, delete → 200, get → 404; V91, s45). D3 adjusted.
- [x] 2. `MessengerError.details` + masking (D2) (check: unit tests for details, message fallback, 300-char cut, 7+ digit mask; whatsapp tests 7 files / 74 passed, lint + typecheck 0, s46).
- [x] 3. `WA_DEV_RECIPIENTS`, `TERMS_URL`, `PRIVACY_URL`, `CONSENT_VERSION` in `system/env.ts` and `.env.example` (check: env tests; `WA_DEV_RECIPIENTS` + `KITABO_ENV=production` fails boot; the three consent settings required only with the WhatsApp group; `pnpm test` 83 / 1,186, lint + typecheck 0, s46).
- [x] 3b. `/legal/terms` and `/legal/privacy` routes + draft text (D5) (check: route tests: 200, `text/plain; charset=utf-8`, body contains the `CONSENT_VERSION`, no auth needed, `POST` → 404/405, CSP header present; text reviewed by the user before step 12; route tests 12 passed, `pnpm test` 84 / 1,194, lint + typecheck 0, s46; **text read and approved by the user 2026-12-16 (s49)**).
- [x] 4. Dev fallback in `MetaCloudMessenger` (D1) (check: 131030 + listed → one retry with `to`; unlisted, other code, or fallback absent → no retry; log has mask only; dev-fallback tests 6 passed, whatsapp 8 files / 85, lint + typecheck 0, s46).
- [x] 5. `sendButtons` on `Messenger`, `MemoryMessenger` and `send.ts` (check: V90 limits refused before the call; idempotency as `sendText`; `pnpm test` 85 / 1,217, lint + typecheck 0, s46).
- [x] 6. Migration + pgTAP `080_onboarding.test.sql` (check: `pnpm db:test` PASS; local `migration up` of 3 files, `pnpm db:test` 26 files / 866 PASS, s46). As built (s46), differing from Design: **three** migration files (`…100001_b19_consent_kind` alone, because a new enum value can't be used in the transaction that adds it; `…100002_b19_onboarding`; `…100003_b19_sweep_grant`, because `postgres` is not a superuser and the cron job's role needs EXECUTE on the sweep); rows also keep `prev_state` + `last_inbound_id`, so the same inbound message gets **`replay`** (handler re-sends the same replies with the same keys) and any other late message gets `stale`; the wallet and bank answers are two transitions (`wa_onboarding_wallets`, then `wa_onboarding_bank`); `wa_onboarding_auth_user` generates the Auth id in SQL (only in `consent_pending`); `agree` returns **`phone_taken`** (nothing written) when another profile has the phone hash; decline writes **no audit_log row** (it needs a `business_id`, and a decliner has none; the decline is on the row); the sweep also drops old **text** bodies from unconsented contacts, not only parked media.
- [x] 7. `input.ts` + `machine.ts` (pure) + `strings.ts` (en) (check: edge table test covers every flo §8 edge B19 owns; replies ≤ 600 chars; button titles ≤ 20; onboarding tests 2 files / 68 passed, `pnpm test` 87 / 1,285, lint + typecheck 0, s47). As built (s47): `decide(row, input, ctx)` returns `{step, replies, inbound}`, and each step kind names one definer function (`greet`, `decline`, `agree`, `name`, `wallets`, `bank`, `reask`, `none`). **Replay:** `replayView(row)` rebuilds the view the message was first decided from (`prev_state`, plus `asks − 1` when the state didn't change), and a test proves it gives the same step and replies. That only works because the short "reply HELP" note starts at `asks ≥ 2` (`FULL_REASKS`), which keeps the DB's cap of 3 exact. **D4:** HELP always re-sends the full question. **D7:** the phone note is sent once (`asks = 0`, through `reask`), then silence, in `new_number` and `consent_pending`. **D11:** `cleanName` also strips `\p{Cf}` (bidi and zero-width characters) and refuses our own answer words ("I agree", "yes", "1", …), so a second typed "I agree" can't become the shop's name. `declined` → step `none`, no reply, inbound `processed` (the SEC-03 sweep covers decliners). `first_upload`/`active` → `none`, `parked`. Media before setup → `parked` + a held-file line. `phoneTakenReplies()` covers agree → `phone_taken`. Longest real reply is 474 characters (consent plus the held-file line).
- [x] 8. Store functions in `store.ts` + Auth admin client in `system/auth/admin.ts` (check: `pnpm test:api-db` new cases; 5 files / 28 passed (19 + 9 new), twice; `pnpm test` 87 / 1,285, lint + typecheck 0, s48). As built (s48): the calls live in **`onboarding/store.ts`** (`OnboardingStore`), not in `whatsapp/store.ts`, so `WaStore` and its fakes stay unchanged; `apply(waUserId, inboundId, step, consentVersion)` maps each step kind to its `wa_onboarding_*` wrapper (`none` → no call, `null`) and returns `{result, row}` (`row` null only when no onboarding row exists); every answer is Zod-checked. `createAuthAdmin(db).ensureWaUser(id)` → `created`, or on 422 `email_exists` reads the user back by id before answering `exists`; a non-uuid id is refused before the call. Tenant rows made by the test stay on the local DB (audit_log is append-only); BSUIDs and phone hashes are random per run. The first `test:api-db` run straight after `db:start` timed out once in the B18 webhook test (5 s, cold start); both reruns passed.
- [x] 9. `wa.ingest` handler registered; remove it from parking (check: conversation test on local DB + `MemoryMessenger`: new → agree → name → wallets → bank → first_upload; decline path; media before consent parked then swept; job run twice → same rows, same sends; `onboarding-flow.test.ts` 6 passed; `pnpm test:api-db` 6 / 34; `pnpm test` 87 / 1,286; lint + typecheck 0, s49). As built (s49): `onboarding/handler.ts` `handleIngest` (inbound not `received` → `done_before`; row from `get` or `start`; `replaying` when `last_inbound_id` is this message, then decide from `replayView`; agree → `authUser` + `ensureWaUser` before `apply`; `replay` from a race re-decides from the returned row; `stale` sends nothing and marks media `parked`, else `processed`; `phone_taken` → `phoneTakenReplies()`; `outside_window` stops sending, logs, state kept). **Reply keys are `ob:<inbound row id>:<n>`, not the wamid** (D10): wamids may hold `=`, which the B18 key pattern refuses. **Decline replay:** the decline drops the message's own body, so a rerun reads "No thanks" off the row (`declined` + `last_inbound_id` = this message). **`wa.ingest` stays in `PARKABLE`**, differing from the step text: it parks only when no handler is registered, which now means the WhatsApp settings are missing, and waiting beats dead-lettering there. `defaultRegistry({ ingest })` takes the job (no import cycle) and refuses any other type. `system/index.ts`: one `sendDeps` (now passes `WA_DEV_RECIPIENTS` + `log` to `MetaCloudMessenger`, the admin alert too); the webhook kick drains `ingest` and `notify`; `DEFAULT_CONSENT_VERSION` exported from `env.ts`. `MemoryMessenger` takes an optional wamid prefix (default unchanged) so DB tests don't collide on `wa_message_id`.
- [x] 10. Full checks: lint, typecheck, `pnpm test`, `pnpm db:test`, `pnpm test:api-db`, bundle, docker `/health` (check, s50: lint + typecheck 0; `pnpm test` 87 / 1,286; `pnpm db:test` 26 files / 866 PASS; `pnpm test:api-db` 6 / 34; `pnpm --filter api build` exit 0; docker build 0, no-env run refused, `/health` 200 `{"env":"test","version":"local-b19"}`, `/legal/terms` 200 `text/plain; charset=utf-8`).
- [x] 11. Breaks: (a) drop the `state = expected_state` check → the double-run test fails; (b) let the handler accept a button id from another state → the machine test fails; (c) allow `WA_DEV_RECIPIENTS` in production → the env test fails. Restore each. (check, s50: (a) applied to the running local DB as `create or replace private.wa_ob_claim` without the `v_state <> p_expected` line (role `supabase_admin`, the owner; no reset) → `pnpm db:test` FAIL (080 aborts at 9 / 56: an out-of-state agree got `apply`, then "no auth user id yet") and `pnpm test:api-db` 1 failed / 34 (the walk with replay and stale answers); original re-applied → 866 PASS, 34 passed. (b) `pick` returns any known button id → onboarding tests 3 failed / 68 (allowed-set pick; wallets and wallets_bank out-of-state taps) → restored 68 passed. (c) production guard in `loadEnv` disabled → env tests 1 failed / 24 → restored; lint 0, `pnpm test` 87 / 1,286.)
- [x] 12. Live (needs the user's yes): Frankfurt push + advisors; **production deploy of `kitabo-api`** so `/legal/*` is public (open both URLs on a phone: 200 without login); preview with `KITABO_ENV=preview` and the user's own BSUID→phone in `WA_DEV_RECIPIENTS`; run the onboarding from the user's phone; read the `details` Meta returns for 131030 into V-rows (Q40). Then clear the preview's `WA_DEV_RECIPIENTS`. (check, s51: push 3 migrations, local = remote 18, advisors INFO only; production `/legal/terms` + `/legal/privacy` 200 without login; onboarding from the user's phone → `wa_onboarding.state = first_upload`, 1 business, 1 owner membership, 4 consents `2026-12-draft`, 3 accounts (cash, MTN, Airtel), 1 profile, 1 Auth user `@wa.kitabo.invalid` with no phone, 7 audit rows, 7 replies `read`, 0 job failures; a later document → `parked`; 131030 details → V92; `WA_DEV_RECIPIENTS` deleted from Preview, preview rebuilt `dpl_5ibco6QmmL2F8AU7JKJ4Z5hkF2Rz`, webhook alias moved to it, handshake 200, unsigned 401.)

## Files

- Create: `apps/api/src/system/whatsapp/onboarding/{input,machine,strings,handler}.ts`; `apps/api/src/system/auth/admin.ts`; `apps/api/src/legal/{terms,privacy}.ts`; `apps/api/src/routes/legal.ts`; `apps/api/test/routes/legal.test.ts`; `supabase/migrations/20261217100001_b19_onboarding.sql`; `supabase/tests/database/080_onboarding.test.sql`; tests under `apps/api/test/system/whatsapp/onboarding/` and `apps/api/test/system/db/onboarding.test.ts`.
- Change: `apps/api/src/system/whatsapp/{messenger,send,store}.ts`; `apps/api/src/system/env.ts`; `.env.example`; `apps/api/src/app.ts` (mount `/legal`); `apps/api/src/system/jobs/registry.ts` (+ `drain.ts` comment); `docs/security/threat-model.md` (SEC-03, SEC-26, SEC-48 status); `docs/architecture/flows.md` §8 (the `wallets_bank` sub-step and the username-only note); `docs/facts.md` (Q41, Q40 answers).

## Acceptance criteria

- WHEN an unknown sender with a phone writes anything, KITABO SHALL reply with the greeting, the two links and "I agree" / "No thanks" buttons, and process nothing else.
- WHEN the sender taps "I agree", KITABO SHALL create exactly one Auth user, profile, business, owner membership and 4 consents, even if the job runs twice.
- WHEN the sender taps "No thanks", KITABO SHALL keep only the contact's hash, mask and the decline, and drop every stored message body from them.
- WHEN media arrives before consent, KITABO SHALL park it and drop it after 24 hours unread (SEC-03).
- WHEN the onboarding finishes the wallet step, KITABO SHALL have one cash account plus one account per chosen wallet, and ask for the first statement.
- WHEN a payload carries a `business_id`, KITABO SHALL ignore it (SEC-26).
- WHEN `KITABO_ENV` is `production`, KITABO SHALL refuse to boot if `WA_DEV_RECIPIENTS` is set, and SHALL never send by phone.
- WHEN Meta refuses a send, KITABO SHALL log its `error_data.details` with any phone masked.
- WHEN anyone opens `/legal/terms` or `/legal/privacy`, KITABO SHALL return the draft text with its consent version as plain text, without sign-in.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0, counts above 83 files / 1,173 tests.
- `pnpm db:test` → PASS, 26 files.
- `pnpm test:api-db` → PASS, more than 19.
- `pnpm --filter api build` (bundle) and docker `/health` 200.
- **Proves an invariant by breaking it:** step 11 (a)–(c), each FAIL then PASS.

## Risks and open questions

- **Q40** stays open until step 12 reads 131030's details. If BSUID sends never work from the test number, B20 live checks also rely on the dev fallback. Remove the fallback (D1) in the session that answers Q40.
- **Q41** first half answered (V91); the phone-attach half belongs to B23.
- A synthetic email sits in `auth.users.email`; if the email provider stays enabled, someone could ask for a magic link to it, which goes nowhere (`.invalid`). B23 should turn email sign-in off.
- Username-only senders can't onboard yet (D7).
- `alter type … add value` can't run inside a transaction block together with use of the new value; the migration adds it in its own statement first (check on local reset).

## Progress

- 2026-12-16 · session 45 · plan written, set to review; step 1 done (V91), D3 adjusted.
- 2026-12-16 · session 46 · approved by the user; branch `b19-onboarding-consent`; steps 2, 3, 3b, 4, 5, 6 done (step 6 deviations listed on the step). `CONSENT_VERSION` moved from the WhatsApp group to `ApiEnv` (`apps/api/src/env.ts`), because `/legal/*` must show it even without WhatsApp settings; the boot-time production guard for `WA_DEV_RECIPIENTS` sits in `loadEnv` (presence only), the parsing in `system/env.ts`.
- 2026-12-16 · session 47 · step 7 done (pure machine).
- 2026-12-16 · session 48 · step 8 done (`onboarding/store.ts`, `system/auth/admin.ts`, api-db test).
- 2026-12-16 · session 49 · step 9 done (`onboarding/handler.ts`, registry + system wiring, conversation test).
- 2026-12-16 · session 50 · steps 10 (full checks) and 11 (three breaks) done. Step 12 waits for the user's yes.
- 2026-12-16 · session 51 · step 12 approved by the user. Frankfurt: `db push --remote --dry-run` listed exactly the 3 B19 migrations → `--yes` applied; `migration list --linked` local = remote (18); advisors security INFO only (`rls_enabled_no_policy`, 7 deny-all `private` tables incl. `wa_onboarding`), performance INFO `unused_index` only. Production `kitabo-api` (CLI 69.1.0 `deploy --prod`, `dpl_2xDsA7UvtyPjch6meEYuJtwQQMeK`, working tree on `229a714`): no login → `/legal/terms` + `/legal/privacy` 200 `text/plain; charset=utf-8`, `Cache-Control: public, max-age=300`, `/health` 200 `env: production`, `/v1` 401. Preview env: `TERMS_URL`, `PRIVACY_URL` (plain, the production URLs; required by the WhatsApp group) and `WA_DEV_RECIPIENTS` (sensitive, the user's BSUID=phone) added; preview `dpl_4JdsBTmcDSodHCCtHJjwfigJqoUP`: handshake 200, unsigned POST 401, no bypass 302; Meta's callback alias `kitabo-api-git-b18-whatsapp-webhook-…` moved to it (was `dpl_FsSB…`). Next: the onboarding run from the user's phone.

- 2026-12-16 · session 51 · the onboarding ran from the user's phone ("hi" → agree → name → wallets → bank → `first_upload`); rows above. The 131030 text was not in the logs (the fallback's `wa_dev_fallback` warn carries the code only, and Vercel runtime logs stream live lines only, V87), so one direct Graph send to the BSUID from the test number read it: "Recipient phone number not in allowed list" (V92); nothing delivered. `WA_DEV_RECIPIENTS` cleared (Preview env deleted, rebuilt, alias moved). Step 12 done; plan done.
- 2026-12-16 · session 52 · follow-up: the `wa_dev_fallback` warn now carries the cleaned `details` (`messenger.ts`); `dev-fallback.test.ts` asserts it; break (drop `details`) 1 FAIL → PASS; lint + typecheck 0, `pnpm test` 87 / 1,286.

## Result

B19 done. A new WhatsApp sender is walked from "hi" to `first_upload` by a compare-and-set state machine in `private.wa_onboarding`; "I agree" creates the Auth user (synthetic `.invalid` email, no phone), profile, business, owner membership and 4 consents in one step; wallet and bank answers create accounts. Proved live on Frankfurt from the user's phone (step 12) and by local checks: lint + typecheck 0, `pnpm test` 87 / 1,286, `pnpm db:test` 26 / 866, `pnpm test:api-db` 6 / 34, docker `/health` 200, breaks (a)–(c) FAIL → PASS. `/legal/terms` and `/legal/privacy` are public on production. Not committed.

## What we learned

- 131030 means "Recipient phone number not in allowed list": a test number's allowlist is checked by phone, so BSUID-only sends from it always fail (V92). The dev fallback stays until a production number is tested (Q40 second half).
- The fallback's warn should carry `MessengerError.details`: Vercel runtime logs can't be read after the fact, so the detail D2 kept was lost on the one path that hits it. Fixed in s52.
- A message received before a handler existed (s44's "hi", `received`) was answered when the first new message drained the queue ~2 h later, inside the 24-hour window. Expected by design (`wa.ingest` stays parkable), but the user got an extra consent prompt.
- `TERMS_URL` / `PRIVACY_URL` are required with the WhatsApp settings, so every environment that has WhatsApp needs them set, or the webhook fails closed.
- Moving the branch alias Meta calls (`kitabo-api-git-b18-…`) to a new CLI build avoids touching the Meta subscription.

## Next session

"Commit B19 on branch b19-onboarding-consent and open the PR (the user asks first). Then start B20 (media pipeline → extraction → summary reply): grep its context-map row, write plans/B20-….md, stop for approval. Carry over: add `details` to the `wa_dev_fallback` warn (small change), and Q40's second half (BSUID sends from a production number) waits for a real number."

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

plan approved (s46); step 1: Q41 probe (V91); steps 2–6 (s46): lint + typecheck 0, `pnpm test` 85 / 1,217, `pnpm db:test` 26 / 866 PASS (local); step 7 (s47): onboarding tests 68, `pnpm test` 87 / 1,285, lint + typecheck 0; step 8 (s48): `pnpm test:api-db` 28 (9 new); step 9 (s49): conversation test 6, `pnpm test:api-db` 6 / 34, `pnpm test` 87 / 1,286; steps 10–11 (s50): full checks green, `pnpm db:test` 26 / 866, docker `/health` 200; breaks (a) pgTAP + api-db, (b) 3, (c) 1 FAIL → PASS; step 12 (s51): Frankfurt push (18), advisors INFO only; prod `/legal/*` 200 no login; live onboarding from the user's phone → `first_upload`, 4 consents, 3 accounts, 7 replies `read`, 0 job failures; V92 (131030); `WA_DEV_RECIPIENTS` cleared; follow-up s52: fallback warn `details`; commit `9f7da94`, PR #21 merged `bb269e0`
