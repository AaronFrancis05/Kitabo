# B23 · Auth: OTP via the Send SMS hook → WhatsApp; admin TOTP

Status: draft (re-plan after the s85 decision)

**Request:** "Plan B23 (Auth: OTP via the SMS hook → WhatsApp; admin TOTP) on a new branch b23-auth-otp from main."
**Builds on:** B06 (JWT, scoped DB, `private.rate_limit_hit`), B07 (queue, `admin_alert`), B18 (Messenger, webhook), B19 (Auth user per owner, synthetic email) · **Gate:** none (backend only; no `apps/web` UI before Gate D2) · **Branch:** `b23-auth-otp`

## Goal

An owner who started on WhatsApp can get a web sign-in code. They call Supabase Auth with their phone, and the code arrives in Kitabo's WhatsApp chat as an authentication template with a copy-code button. Unknown numbers get the same neutral answer and no message. Each new web sign-in sends the owner a WhatsApp notice. The API can require a recent sign-in (< 15 min) for sensitive actions. Admin routes require TOTP (`aal2`), a server-set admin role, and a sign-in less than 8 h old. Everything is tested against local Supabase Auth. The sign-in screen is F04, after Gate D2.

## Out of scope

- The sign-in, MFA-enrolment and admin screens (F04, F15). Cookie flags and refresh rotation in the browser (SEC-09) are checked in F04's e2e.
- Admin endpoints themselves (B28). B23 ships only the `requireAdmin` guard and one test-only route.
- Which routes count as "sensitive". B23 ships `requireFreshSession()`, and B26, B29 and F12 attach it.
- Phone MFA. TOTP only.

## Decisions

- **D1 — raw phone in `auth.users.phone` (user, s84).** Supabase phone OTP only works for a user whose `phone` is set. New owners get it at onboarding `agree` (`auth.admin.updateUserById(id, { phone, phone_confirm: true })`). Existing owners get it the next time they message the bot, taken from the webhook's `wa_id` when present. The raw number lives **only** in Supabase Auth's table, never in our tables, logs or queue payloads. ADR-0005 gets a one-line consequence and SEC-14 a note (amending an accepted ADR's wording needs the user's yes at step 12; the decision itself doesn't change).
- **D2 — `standardwebhooks@1.4.2` (user, s84).** MIT, no dependencies. ADR-0005 already names it. Pinned exact.
- **D3 — admin flag = `app_metadata.role = "admin"` (user, s84).** Only the secret key can write it, through a system script `pnpm --filter @kitabo/api admin:grant <user-id>`. No Custom Access Token hook, so no code runs on every sign-in.
- **D4 — the hook sends synchronously** with a 3 s Meta timeout, because Supabase gives HTTP hooks a 5 s budget in total (V-new-2). Queuing instead would put the OTP into a pgmq payload, which breaks "the code is never stored or logged" (ADR-0005 §6).
- **D5 — look up by `user.id`, not phone HMAC.** The hook payload carries the Auth user. `profiles.id = auth.users.id`, so an active membership check by id is enough, and the raw phone is only used as the send address.
- **D6 — sign-in notice on the first API request of a new `session_id`** (SEC-10). Recorded in `private.web_sessions_seen`, and the notice goes through the queue (`auth.signin_notice`). The notice is free-form text inside the 24 h window, otherwise a utility template (`kitabo_signin_notice`). The queue payload holds `user_id` and `session_id` only.
- **D7 — session age comes from the JWT's `amr` timestamps** (`otp` for fresh, `totp` for admin). There's no extra table, and Free has no time-boxed sessions.
- **Defaults picked (change at approval if wanted):** OTP length 6, expiry 300 s, Auth `sms.max_frequency` 60 s. Per-phone limit in the hook: 5 sends / 15 min and 10 / 24 h. Email sign-in off (B19 risk note); `enable_signup` off if step 1 shows the admin API still creates users.

## Context

- Invariants touched: #1 (new `private` infra table; system path takes `user_id` from the verified hook payload), #2 (hook and grant script under `apps/api/src/system/**`), #8 (hook and notice job safe to run twice), #11 (hook signature before parsing), #12 (raw phone, OTP redaction), #13 (`audit_log` rows for admin grant and new sign-in).
- ADRs: 0005 (whole), 0004 (roles, RLS), 0003 (queue), 0015 (`private` infra tables), 0018 (WhatsApp system tables).
- Doc sections: flo §4; thr TB3; SEC-04, SEC-09, SEC-10, SEC-14, SEC-19, SEC-21, SEC-41.
- Facts: V82 (BSUID), V85 (24 h window), V89/V92 (`to: <phone>` works; 131030 = test allowlist), V91 (createUser needs email or phone). Open: **Q6** (auth template price, approval time), **Q20** (OTP settings), **Q23** (unknown-number response).
- Found in s84, to record in docs/facts.md in step 1 (Supabase docs via MCP `search_docs`, 2026-12-22):
  - Send SMS and Custom Access Token hooks are available on Free; MFA/Password verification hooks are Teams+ (supabase.com/docs/guides/auth/auth-hooks).
  - HTTP hooks: Standard Webhooks headers, secret `v1,whsec_<base64>`, 20 KB payload cap, 5 s total budget incl. retries, every response needs `Content-Type: application/json`; 429/503 with `retry-after` are retried, 400/403 become 500 (same page).
  - TOTP MFA is free and enabled on all projects by default; codes valid one 30 s interval ± one (supabase.com/docs/guides/auth/auth-mfa/totp).
  - SMS OTP expiry defaults to 60 s, length 6–10, max frequency 60 s; global SMS rate limit default 30/hour (supabase.com/docs/guides/self-hosting/self-hosted-phone-mfa). The hosted equivalent must be checked in step 1.
- Code read: `apps/api/src/system/auth/admin.ts` (`createAuthAdmin`, `waAuthEmail`), `system/whatsapp/onboarding/handler.ts:116` (`ensureWaUser`), `system/whatsapp/messenger.ts` (`Messenger`: `sendText`, `sendButtons`, BSUID only), `system/whatsapp/identity.ts` (`toE164`, `phoneHash`, `phoneMask`), `middleware/auth.ts` (`auth()`, JWKS), `middleware/require-role.ts`, `system/jobs/registry.ts` (`ADMIN_ALERT`), migration `20261214170001_b06_rate_limits.sql` (`private.rate_limit_hit`), `supabase/config.jsonc` (`auth`, `mfa.totp` currently **false**).
- Versions: `@supabase/supabase-js` 2.120.0, `hono` 5.0.3 (Dependabot #27), `jose` 6.3.1, Supabase CLI 3.6.0.

## Design

- **Principle:** Supabase owns codes, expiry, attempts and sessions. We own only delivery and the checks around it, and every check fails closed without revealing who has an account.

### Data
- Migration `2026122x100001_b23_auth.sql`:
  - `private.web_sessions_seen (session_id uuid pk, user_id uuid not null references auth.users on delete cascade, first_seen timestamptz not null default now())`, RLS on, no grants to `anon`/`authenticated` (ADR-0015).
  - `private.web_session_first_seen(p_session uuid, p_user uuid) returns boolean`: insert … on conflict do nothing; true only the first time. Security definer, executable by the API's system role only.
- pgTAP `112_b23_auth.test.sql`: table invisible to `anon`/`authenticated`; function not executable by them; first call true, second false; cascade on user delete.

### Contracts
None in `packages/contracts` (no web call yet). Hook payload Zod schema stays inside `system/hooks/send-sms.ts`.

### Code
- `system/hooks/send-sms.ts`: Hono route `POST /hooks/send-sms`.
- `system/auth/admin.ts`: `setPhone(id, e164)`, `grantAdmin(id)`.
- `system/whatsapp/messenger.ts`: `sendAuthCode(toPhoneE164, code)` (authentication template + copy-code button, `to: <phone>`) and `sendTemplate(...)` for the notice.
- `middleware/fresh-session.ts` (`requireFreshSession(maxAgeS)`), `middleware/require-admin.ts` (`requireAdmin()`: `aal === "aal2"`, `app_metadata.role === "admin"`, `totp` amr ≤ 8 h).
- `middleware/session-notice.ts`: after `auth()`, calls `web_session_first_seen` and, if true, queues `auth.signin_notice`.
- `system/jobs` handler `auth.signin_notice`.
- `scripts/admin-grant.ts`.
- Env (Zod, `system/env.ts`): `SEND_SMS_HOOK_SECRET` (`v1,whsec_…`), `WA_AUTH_TEMPLATE_NAME`, `WA_AUTH_TEMPLATE_LANG`, `WA_SIGNIN_TEMPLATE_NAME`.

### Flow (hook)
1. Read raw body; `Webhook.verify(raw, headers)`; any failure → 401 `{}` (JSON), nothing parsed, nothing sent.
2. Zod-parse `{ user: { id, phone }, sms: { otp } }`; malformed → 200 `{}` + warn (no OTP in the log).
3. Per-phone limit: `rate_limit_hit("otp:" + phoneHash, …)` [transaction]; over → 200 `{}`, nothing sent.
4. Active membership for `user.id`? [transaction]. No → 200 `{}`, nothing sent (SEC-21).
5. `sendAuthCode(user.phone, otp)` [network call, Meta, 3 s timeout]. Error/timeout → queue `admin_alert` with `{kind: "otp_send_failed", user_id, meta_code}` [queue], still 200.
6. 200 `{}`.

### Flow (phone link)
- Onboarding `agree`: after `ensureWaUser`, `setPhone(uid, e164)` [network call, Auth admin]; idempotent.
- Inbound webhook: for a profile whose Auth user has no phone and a message carrying `wa_id`, `setPhone` once. A per-user marker in the existing onboarding state avoids repeat calls.

### Invariants
- #1: the only new table is `private` infra, keyed by Auth ids; the hook takes `user.id` from a signed payload; the notice job takes `user_id` from its job row.
- #2: hook, grant script and phone link live under `system/**`; SEC-24 lint already covers them.
- #8: hook replay sends at most again within Auth's own 60 s frequency plus our per-phone limit; `web_session_first_seen` makes the notice once per session; `setPhone` is idempotent.
- #11: verify before parse is step 1, and a break test proves it.
- #12: the OTP and raw phone are never logged. Logger redaction gets `sms.otp`, `otp`, template parameters and `phone`, and a test captures logs and greps for the code and the number. Queue payloads carry ids only.
- #13: `admin:grant` and each new web session write an `audit_log` row (actor, action, no phone).

### Failure modes
- Meta down or slow → owner gets no code, sees the neutral screen, taps resend after 60 s; admin alert queued. Accepted risk in ADR-0005.
- Hook crashes after send but before 200 → Auth reports an error to the browser; the code was still delivered, so verify works. Auth won't retry on 500, so there's no duplicate.
- `setPhone` fails at onboarding → onboarding still completes; the next inbound retries the link.
- Notice job fails → normal job retry → `job_failures` + `admin_alert`; sign-in itself is unaffected.

### Trade-offs
- Synchronous send (chosen) vs queued send: the queue would make the hook fast and retryable, but it stores the OTP at rest. Synchronous keeps the code in memory only.
- `amr` timestamps (chosen) vs our own session table for age: `amr` is signed by Auth and needs no writes.

## Cost

- AI: none.
- WhatsApp: one **authentication** template per code requested, plus one notice per new web session (free inside 24 h, else **utility**). Uganda prices unknown (Q6).
- This plan's live checks: at most 3 code sends and 2 notices to the user's own phone (step 11, asked first). AI cap USD 0.

## Steps

- [ ] 1. **Probes, local Supabase.** Enable phone auth plus a dummy `send_sms` hook to `host.docker.internal`, and capture: the hook payload shape; `signInWithOtp({phone, shouldCreateUser:false})` for a known vs unknown number (status, body, timing) → **Q23**; config keys for OTP expiry, length, frequency and verify-attempt limits → **Q20**; whether `enable_signup: false` still lets `auth.admin.createUser` work. Record V-rows plus the s84 doc facts. (check: facts.md rows with URL/date; if Q23 leaks, **stop** and bring the follow-up decision ADR-0005 foresaw.)
- [ ] 2. **Config.** `supabase/config.jsonc`: phone on, email sign-in off, OTP 6 / 300 s, `send_sms` hook (secret from env), `mfa.totp` enroll+verify on. Env schema + `.env.example`. Add `standardwebhooks@1.4.2`. (check: `pnpm db:start` boots; env tests pass; lint + typecheck 0)
- [ ] 3. **Migration + pgTAP** `b23_auth` (`web_sessions_seen`, `web_session_first_seen`). (check: `pnpm db:test` all pass, `112` new)
- [ ] 4. **Phone link.** `setPhone` in `auth/admin.ts`; onboarding `agree`; inbound link-once. (check: unit + api-db tests: new owner has `auth.users.phone`, existing owner linked on next inbound, second inbound makes no Auth call)
- [ ] 5. **Messenger.** `sendAuthCode` + `sendTemplate` with Meta's template body shape (read Meta docs first, record a V-row). (check: unit tests on the request body with fetch mocked; code appears only in the template parameters)
- [ ] 6. **Send SMS hook route.** Flow steps 1–6 plus logger redaction. (check: tests for each ADR-0005 Verification line: unsigned/bad/stale → 401 and 0 sends; member → exactly 1 send; unknown → 200, 0 sends; Meta error → 200 + `admin_alert`; limit allows N, blocks N+1; captured logs contain neither the code nor the number)
- [ ] 7. **End-to-end against local Auth.** `signInWithOtp` → local hook (API on host) → mocked Messenger captures the code → `verifyOtp` → session → `/v1` call 200. Unknown number: same client response, 0 sends. (check: `pnpm test:api-db` new file green)
- [ ] 8. **Sign-in notice + fresh session.** Middleware, job handler and `requireFreshSession`. (check: first request of a session queues exactly 1 notice, second request 0; a session older than 15 min → 401 `reauth_required` on a guarded test route)
- [ ] 9. **Admin.** `grantAdmin` + `admin:grant` script, with an `audit_log` row; `requireAdmin`. TOTP enrolment in the test uses a small RFC 6238 helper on `node:crypto` (test-only, no dependency). (check: aal1 admin → 403; aal2 non-admin → 403; aal2 admin → 200; admin with `totp` amr > 8 h → 401)
- [ ] 10. **Full checks + breaks.** lint, typecheck, `pnpm test`, `pnpm db:test`, `pnpm test:api-db`, api build, docker `/health`. Breaks: (a) parse before verify → the unsigned test fails; (b) remove the membership check → the SEC-21 test fails; (c) drop the `aal2` check → the admin test fails; (d) skip the rate limit → the N+1 test fails; (e) remove redaction → the log test fails. Each FAIL → restore → PASS.
- [ ] 11. **Live (ask first: Frankfurt push, Auth settings, real sends).** The user creates and gets approval for the Meta authentication template (and the notice template). Push the migration to Frankfurt; set the hook URL and secret in Supabase (dashboard or Management API) and the Vercel Preview env; Preview deploy. From the user's phone: request a code → WhatsApp copy-code → `verifyOtp` (script) → `/v1` 200 → notice arrives; unknown test number → nothing. (check: ≤ 3 auth sends, 0 job failures, advisors clean)
- [ ] 12. **Close-out.** SEC-10/14/19/21/41 status, SEC-04 per-phone part, ADR-0005 consequence line (D1, with the user's yes), context map, facts Q6/Q20/Q23, plan Result.

## Files

- Create: `apps/api/src/system/hooks/send-sms.ts`, `apps/api/src/middleware/{fresh-session,require-admin,session-notice}.ts`, `apps/api/src/system/jobs/handlers/signin-notice.ts` (or the registry's pattern), `apps/api/scripts/admin-grant.ts`, `supabase/migrations/2026122x100001_b23_auth.sql`, `supabase/tests/database/112_b23_auth.test.sql`, tests under `apps/api/test/{system/hooks,middleware,system/db}/`, a test-only TOTP helper.
- Change: `supabase/config.jsonc`, `apps/api/src/system/{env.ts,index.ts}`, `system/auth/admin.ts`, `system/whatsapp/{messenger.ts,routes.ts,onboarding/handler.ts}`, the logger redaction list, `apps/api/package.json`, `.env.example`, docs (facts, threat model, ADR-0005 line, context map, memory, sessions).

## Acceptance criteria

- WHEN Supabase Auth calls the hook without a valid Standard Webhooks signature, or with a stale one, KITABO SHALL return 401 and send nothing.
- WHEN a signed call names a user with an active membership, KITABO SHALL send exactly one WhatsApp authentication template carrying the code and return 200.
- WHEN a signed call names a user with no active membership, KITABO SHALL send nothing and return 200.
- WHEN Meta rejects or times out, KITABO SHALL return 200 and queue an admin alert without the code.
- WHEN a phone exceeds the per-phone limit, KITABO SHALL send nothing and return 200.
- WHEN a web session makes its first API request, KITABO SHALL queue one sign-in notice; on later requests, none.
- WHEN a guarded action arrives from a session whose OTP sign-in is older than 15 minutes, KITABO SHALL refuse with `reauth_required`.
- WHEN an admin route is called, KITABO SHALL require `aal2`, `app_metadata.role = "admin"` and a TOTP verification within 8 hours.
- The OTP and the raw phone SHALL never appear in logs, queue payloads or our tables.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0, all pass.
- `pnpm db:test` → all pass, incl. `112_b23_auth`.
- `pnpm test:api-db` → all pass, incl. the e2e sign-in file.
- `pnpm --filter @kitabo/api build` → exit 0; docker `/health` 200.
- `pnpm evals` not required (no AI code or prompts change).
- **Proves an invariant by breaking it:** step 10 (a), parsing before verifying, must turn the unsigned-call test red (#11). (e), removing redaction, must turn the log test red (#12).

## Risks and open questions

- **Q23:** if Auth's answer differs for unknown numbers, the hook's neutrality isn't enough. Step 1 stops for a decision.
- **Q6:** authentication template price and approval time; approval can block step 11 for days. Create the templates early.
- **Q20:** whether hosted Auth lets us cap verify attempts; if not, record it as an accepted risk (6 digits, 300 s, Auth's own limits).
- BSUID rollout (V82): later inbounds may carry no `wa_id`, so existing owners might never get linked. Fallback: re-onboard. Track it as a new Q at step 4 if seen.
- The test number only delivers to allowlisted phones (V92). The live check uses the user's own phone.
- Hosted SMS rate limit (default 30/hour project-wide, self-hosted docs) may cap sign-ins at launch; check the hosted value in step 1.

## Progress

- 2026-12-22 · session 84 · plan written; approved by the user (build in a fresh session). B22 committed as `2e86b92`, PR #31 opened; Vault `kitabo_drain_url` set to `''` (off).
- 2026-12-22 · session 85 · step 1 probe run on local Auth (V108–V110). **Q23 leaks:** unknown number → 422 `otp_disabled` (4–17 ms, no hook call), known → 200 (49–168 ms); the 429 cool-down only shows for known numbers; wrong-code verify is the same for both. `enable_signup: false` keeps `admin.createUser` working. Hook payload carries `metadata.ip_address`. Local phone auth needs a dummy SMS provider + `enable_confirmations: true` (V109). Config restored, stack back to its original state. **Stopped for the follow-up decision ADR-0005 foresaw.** **Decision (user, s85): start web sign-in in WhatsApp.** The web asks for no phone; it shows a wa.me link carrying a one-time nonce, the bot replies with a single-use short-lived sign-in link bound to it, and phone OTP stays off. Needs a probe (admin `generateLink` + `verifyOtp({token_hash})` for synthetic-email users), a new ADR superseding ADR-0005, and a re-plan of this file (steps 1–11 no longer apply as written; admin TOTP part stands). Status back to `draft`.

## Result

## What we learned

## Next session

On branch `b23-auth-otp` (from main `4ec7586`): "Build B23 from step 1 of plans/B23-auth-otp.md (approved s84). Load only the plan's Context. Step 1 is the Q23 probe on local Supabase: stop and bring me a decision if Auth answers differently for unknown numbers."
