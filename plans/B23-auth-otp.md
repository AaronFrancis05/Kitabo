# B23 · Auth: web sign-in that starts in WhatsApp; admin TOTP

Status: approved (s86, build in a fresh session; branch and file name kept)

**Request:** "Plan B23 (Auth: OTP via the SMS hook → WhatsApp; admin TOTP) on a new branch b23-auth-otp from main." Re-plan (s86): "probe generateLink + verifyOtp({token_hash}) … design session … ADR that supersedes ADR-0005 … rewrite the B23 plan (keep the admin TOTP part)."
**Builds on:** B06 (JWT, `rate_limit_hit`, origin guard), B07 (queue), B18 (webhook, Messenger), B19 (Auth user per owner, synthetic email `waAuthEmail`), ADR-0018 (sender identity) · **Gate:** none (backend only; the sign-in screen is F04, after Gate D2) · **Branch:** `b23-auth-otp`

## Goal

A member can get a web session without the web ever taking a phone number, as [ADR-0022](../docs/adr/0022-web-signin-starts-in-whatsapp.md) sets out:
1. The browser calls `start` and gets a code plus a browser secret.
2. The member sends the code to the bot from WhatsApp.
3. The bot replies with a single-use link.
4. `redeem`, with the same browser's secret, returns a 60-second Supabase `token_hash`.
5. `verifyOtp` turns that into a normal session.

Sensitive routes can require a sign-in less than 15 min old. Admin routes require TOTP (`aal2`), a server-set admin role, and a TOTP check less than 8 h old. Everything is tested against local Supabase Auth with phone, email and signup turned off.

## Out of scope

- The sign-in, MFA-enrolment and admin screens, the `/auth/wa` page, the cookie that holds the browser secret, and SEC-09's cookie flags (F04, F15).
- Admin endpoints themselves (B28). B23 ships only `requireAdmin` and one test-only route.
- Which routes count as "sensitive". B23 ships `requireFreshSession()`, and B26, B29 and F12 attach it.
- Sign-in for people without WhatsApp (F12 would need a new ADR).
- Q6 (authentication template price). B23 sends no templates now.

## Decisions

- **D1 — WhatsApp-started sign-in, bound to the starting browser (user, s85–s86, ADR-0022).** Code valid 10 min; link valid 5 min, single use; at most 5 links per account per 15 min; any active membership in any role; no separate sign-in notice (the link message is the notice); re-auth means doing the flow again.
- **D2 — supersedes the s84 decisions** for phone in `auth.users`, `standardwebhooks`, the synchronous hook send, look-up by `user.id` in the hook, and the sign-in notice. None of them is built. **D3 (admin flag) and D7 (session age from `amr`) stand:** `app_metadata.role = "admin"` is written only by `admin:grant` with the secret key, and session age comes from the JWT's `amr` timestamps (`otp` for fresh, `totp` for admin).
- **D3 — `token_hash` minted at redeem, never earlier.** Supabase's own token then lives 60 s (`auth.email.otp_expiry`), and Kitabo's tokens are stored only as SHA-256 hashes.
- **D4 — mint only for an email we read ourselves:** `getUserById(user_id)`, then the email must equal `waAuthEmail(user_id)`, and only then `generate_link`. V111 shows that `generate_link` would otherwise create users.
- **D5 — the claim runs first in `wa.ingest`,** before the onboarding machine and `routeUpload` (password → voice → review → book). It applies only when the text parses as a sign-in code **and** the sender is a member. Otherwise the message goes on through normal handling. A member's failed code gets one uniform reply (ADR-0022 §3).
- **Defaults picked (change at approval if wanted):**
  - code format: 8 Crockford base32 characters, shown `XXXX-XXXX`; parsing ignores case, spaces and the dash, and maps I/L→1, O→0;
  - per-IP start limit: 10 per 15 min;
  - the link points at `WEB_ORIGIN/auth/wa#t=<token>`;
  - one new env var, `WA_SIGNIN_NUMBER` (the bot's number, digits only, for `wa.me`);
  - reply language: English, plus Luganda if B19's strings already carry one for the contact.

## Context

- Invariants touched:
  - #1: new `private` infra table; system paths take `user_id` from the verified sender or from the table row;
  - #2: the routes and the minting live under `apps/api/src/system/**`;
  - #8: claim, redeem and the reply are safe to run twice;
  - #11: inbound webhooks are already verified before parsing;
  - #12: codes, secrets, tokens and `token_hash` are never logged or stored in plain form;
  - #13: `audit_log` rows for the admin grant and for each redeem.
- ADRs: **0022** (whole), 0004 (roles, RLS), 0015 (`private` infra tables), 0018 (sender identity), 0003 (queue: the reply goes through the existing send path).
- Doc sections: flo §4; thr TB3; SEC-04, SEC-09, SEC-10, SEC-14, SEC-19, SEC-21, SEC-41.
- Facts: V85 (24 h window), V91 (synthetic email), V108 (phone OTP leaks), V109/V110 (Auth limits), **V111** (link probe); open **Q50** (which browser opens a WhatsApp link), Q20 (partly).
- Code read (s86):
  - `system/whatsapp/onboarding/handler.ts` (`wa.ingest` → `routeUpload`);
  - `system/books/ingest.ts:189` (`routeUpload` order);
  - `system/whatsapp/messenger.ts` (`sendText` already sends `preview_url: false`, 600-character rule);
  - `system/auth/admin.ts` (`createAuthAdmin`, `waAuthEmail`);
  - `middleware/rate-limit.ts` (per-user and per-business only, on the user-scoped client; **no per-IP limiter yet**);
  - `middleware/origin-guard.ts`;
  - `env.ts` (`WEB_ORIGIN`);
  - latest migration `20261222100001_…`, latest pgTAP `111_…`.
- Versions: `@supabase/supabase-js` 2.120.0, `hono` 5.0.3, `jose` 6.3.1, Supabase CLI **3.6.0, pinned** (`pnpm db:*` scripts). Never run an unpinned `pnpm dlx supabase`: it pulls 3.7.0 images (s86).

## Design

- **Principle:** Supabase owns sessions and refresh. Kitabo owns the code, the link and the browser binding, stores only hashes, and fails closed without revealing whether an account exists.

### Data
- Migration `20261223100001_b23_web_signins.sql`:
  - table `private.web_signins`:
    - `id uuid pk`, `code_hash bytea unique not null`, `secret_hash bytea not null`, `code_expires_at timestamptz not null`;
    - `user_id uuid null references auth.users on delete cascade`;
    - `link_hash bytea unique null`, `link_expires_at timestamptz null`;
    - `status text check in ('pending','linked','redeemed')`, `created_at`, `redeemed_at`;
    - RLS on, no grants to `anon` or `authenticated` (ADR-0015).
  - Security-definer functions, executable by `service_role` only:
    - `web_signin_start(code_hash, secret_hash, expires_at) → id`;
    - `web_signin_claim(code_hash, user_id, link_hash, link_expires_at) → boolean`: true only for a `pending`, unexpired row; sets `linked`;
    - `web_signin_status(id, secret_hash) → text`: `waiting`, `link_sent` or `expired`; a wrong secret also gets `expired`;
    - `web_signin_redeem(link_hash, secret_hash) → (outcome, user_id)`: `ok` only for a `linked`, unexpired row whose secret hash matches, which it marks `redeemed` in the same statement. Otherwise `other_device` (link valid, secret wrong) or `invalid`.
  - Old rows: a nightly pg_cron delete of rows more than 1 day old.
- pgTAP `112_b23_web_signins.test.sql`:
  - the table is invisible to `anon` and `authenticated`, and the functions aren't executable by them;
  - the first claim wins and a second claim is false;
  - an expired claim is false;
  - redeem gives `ok` once, then `invalid`;
  - the wrong secret gives `other_device`;
  - an expired link gives `invalid`;
  - deleting the user cascades.

### Contracts
`packages/contracts`: Zod schemas for `start`, `status` and `redeem` (request and response; F04 will use them). There's no money field, so no string-amount concerns.

### Code
- `system/auth/wa-signin.ts` (pure): `newCode()`, `parseCode(text)`, `newSecret()`, `sha256()`, `linkUrl(webOrigin, token)`, `waMeUrl(number, code)`, reply texts (each checked under 600 characters).
- `system/auth/wa-signin-routes.ts`: Hono `POST /v1/auth/wa/{start,status,redeem}`:
  - no session needed; `originGuard(WEB_ORIGIN)`;
  - a per-IP limit through a new `rateLimitIp` on the system client; the IP header is checked against Vercel docs in step 1.
- `system/auth/admin.ts`: `mintSigninHash(userId)` (D4); `grantAdmin(id)`.
- `system/auth/wa-signin-claim.ts`: `tryClaim(deps, msg, contact)`, called first in the `wa.ingest` handler (D5).
- `middleware/fresh-session.ts`: `requireFreshSession(maxAgeS)`, returning 401 `reauth_required`.
- `middleware/require-admin.ts`: `requireAdmin()`, which checks `aal2`, the role, and a `totp` amr ≤ 8 h.
- `scripts/admin-grant.ts`.
- Logger redaction: the bodies of `/v1/auth/wa/*`, `code`, `browser_secret`, `link_token`, `token_hash`.
- Env (Zod): `WA_SIGNIN_NUMBER`.

### Flow (start → claim → redeem)
1. `start`: origin guard → per-IP limit [transaction] → `newCode` + `newSecret` → `web_signin_start` [transaction] → `{request_id, code, wa_me_url, browser_secret, expires_at}`.
2. Inbound text (already verified and stored, B18):
   1. `wa.ingest` calls `parseCode`. No code means normal flow.
   2. If the sender has no Auth user or no active membership, normal flow.
   3. Per-account limit, `rate_limit_hit("signin-link:" + user_id)` [transaction]. Over the limit → uniform failure reply.
   4. `newSecret()` as the link token → `web_signin_claim` [transaction].
   5. true → `sendText(link reply)` [network call, Meta]. false → uniform failure reply.
   - The reply goes through the existing idempotent send path, keyed by `inbound_id`, so a re-run doesn't send twice.
3. `redeem`: origin guard → per-IP limit → `web_signin_redeem` [transaction].
   - `ok` → `mintSigninHash(user_id)` [network call, Auth admin: `getUserById` then `generate_link`] → `audit_log` row (`auth.web_signin`, actor = user, no secrets) [transaction] → `{token_hash, type:"magiclink"}`.
   - `other_device` → 409 `link_other_device`; `invalid` → 410 `link_invalid`.
   - If minting fails after `ok`, the row stays `redeemed` and the user starts again (a 502 with no detail).
4. `status`: origin guard → per-IP limit → `web_signin_status`.

### Invariants
- #1: the only new table is `private` infra keyed by Auth ids. The claim takes `user_id` from the verified sender's profile, and redeem takes it from the row.
- #2: all routes and the minting live under `system/**`, and SEC-24's lint already covers them.
- #8: a claim can only succeed once per code; redeem only once per link; the reply is keyed by `inbound_id`.
- #11: unchanged. A forged inbound can't reach the claim, because B18 verifies first.
- #12: hashes only at rest; redaction plus a log-capture test.
- #13: one `audit_log` row per redeem and per admin grant.

### Failure modes
- Meta down → the member gets no link; the browser waits and the code expires. The bot's normal retry and alerting handle the send failure.
- Auth admin down at redeem → 502; the row is already `redeemed`, so the user starts again. Accepted: a rare case, and simpler than undoing the redeem.
- A link opened on another device → `link_other_device`, and F04 says "open it on the device where you started".
- Q50: if phones open links in an in-app view, mobile sign-in fails. That's found live in step 12, before F04.

### Trade-offs
- Same-browser binding (chosen) vs approval from any device: it resists phishing, at the cost of no cross-device sign-in (ADR-0022).
- Minting at redeem (chosen) vs minting at claim: a `token_hash` is never at rest.

## Cost

- AI: none (the code match is deterministic).
- WhatsApp: one free-form reply per sign-in request, inside the 24 h window the owner just opened (V85). No templates. The price of service replies wasn't re-checked.
- This plan's live checks: at most 3 sign-in replies to the user's own phone (step 12, asked first). AI cap USD 0.

## Steps

- [x] 1. **Facts.** (done s87: V112) Read Vercel docs on the client IP header for Functions (MCP `search_vercel_documentation`); record a V-row. Note in facts that `auth.email.otp_expiry` governs `generate_link` tokens (V111). (check: V-row with URL and date)
- [x] 2. **Config + env.** (done s87: Auth env shows signup off, email off, `MAILER_OTP_EXP=60`, TOTP on; `pnpm db:test` 35 / 1,151 PASS; `pnpm test:api-db` 12 / 65 (the old `signUp` helper used public signup, now admin `createUser` → `generate_link` → `verify`; 8 tests no longer skipped); lint + typecheck 0; `loadSigninEnv` + tests 24 passed) `supabase/config.jsonc`: `enable_signup` false, `email.enabled` false, `email.otp_expiry` 60, phone stays off, `mfa.totp` enroll and verify true. `WA_SIGNIN_NUMBER` in the env schema and `.env.example`. (check: `pnpm db:start` boots and the Auth env shows the values; `pnpm db:test` and `pnpm test:api-db` still all pass, so B19's `createUser` still works; lint + typecheck 0)
- [x] 3. **Migration + pgTAP** (done s87: `pnpm db:test` 36 / 1,190 PASS, `112` 39 new; one audit row per business the user belongs to, since `audit_log.business_id` is required; cron needs `grant execute … to postgres`, as B19; clean apply after that edit not yet re-run) `b23_web_signins`. (check: `pnpm db:test` all pass, `112` new)
- [x] 4. **Pure module** (done s87: `wa-signin.test.ts` + contracts `auth-wa.test.ts`, 48 passed; `pnpm test` 110 / 1,724; lint + typecheck 0. Contract field is `signin_id`, not `request_id`, which already names X-Request-Id. Bare codes need the separator plus a digit and a letter, so words like "HELP DESK" are not swallowed; `newCode` always makes such codes. New error codes `reauth_required` 401, `link_other_device` 409, `link_invalid` 410, `signin_unavailable` 502) `wa-signin.ts` + contracts. (check: unit tests for code entropy and format, parse variants and confusables, URL builders, reply length < 600)
- [x] 5. **Routes + `rateLimitIp` + `mintSigninHash`.** (done s87: `wa-signin-routes.test.ts` api-db 12 passed: hashes only, status, redeem → `verifyOtp` → `/v1` 200 with `amr` otp + 1 audit row, second redeem 410, wrong browser 409 then the right one 200, expired 410, D4 502 with no user made, per-IP 10 then 429; lint + typecheck 0. Per-IP budgets are per route: start 10, redeem 10, status 300 per 15 min (one shared 10 would let polling lock the user out). The migration also grants `rate_limit_hit` to `service_role` (B06 foresaw it). Routes mounted at `/v1/auth/wa` before the JWT middleware) (check: api-db tests: start stores hashes only; status; redeem ok → `verifyOtp` with the publishable key gives a session and `/v1` returns 200; second redeem 410; wrong secret 409; expired 410; the D4 guard refuses an email that isn't `waAuthEmail(id)`; per-IP N allowed, N+1 → 429)
- [x] 6. **Claim in `wa.ingest`.** (done s87: `wa-signin-claim.test.ts` api-db 11 passed: member code → 1 link reply + `link_sent` + body dropped; re-run → `done_before`, 0 sends; Meta fails → retry sends the same link once; unknown / expired / used code → the uniform reply; 5 links then the 6th uniform, code left `waiting`; unknown sender and `consent_pending` contact → onboarding reply, browser `waiting`; "HELP DESK" not a code; claim unwired → B19 behaviour. Full: `pnpm test:api-db` 14 / 88, `pnpm test` 110 / 1,724, `pnpm db:test` 36 / 1,197 after a clean local reset, lint + typecheck 0. `vitest.api-db.config.ts` now has `testTimeout: 30_000`: the 5 s default timed out healthy tests in a full run) (check: api-db tests: a member's code → 1 link reply; reprocessing the same inbound → 0 new sends; a non-member or unknown sender → the normal flow is unchanged and the status stays `waiting`; a member's bad, expired or used code → the uniform reply; per-account limit 5 allowed, 6th → uniform reply; existing onboarding, password, review and voice tests still pass)
- [x] 7. **End to end against local Auth:** start → simulated signed inbound → captured link → redeem → `verifyOtp` → `/v1` 200, with email, phone and signup off. (done s88: `wa-signin-e2e.test.ts` 2 passed, through the production wiring (`buildWebhookRoutes` + `buildAuthWaRoutes` in one app, only Meta's Graph API stubbed): Auth settings read signup/email/phone off; the wa.me prefilled text, signed → 1 link reply (no preview, < 600, token = HMAC under the secret key); Meta retry → 0 new sends; supabase-js `verifyOtp` → `aal1`, `amr` otp, `/v1` 200 own business, 404 another; 1 audit row; second redeem 410 and the `token_hash` refused; no code, secret, link token or `token_hash` in our tables or pgmq. Full `pnpm test:api-db` 15 / 90; typecheck 0; lint 0 with `.claude/**` ignored (see Progress)) (check: `pnpm test:api-db` new file green)
- [x] 8. **Fresh session.** `requireFreshSession` + a guarded test route. (done s88: `auth` now puts the verified `amr` on the context user (`parseAmr`: well-formed entries only, max 16); `middleware/fresh-session.ts` uses the latest `otp` entry only (a recent `totp` on an old sign-in still needs a new one). `fresh-session.test.ts` 12 passed (local keys, fake clock: 1 min 200, exactly 15 min 200, 15 min + 1 s 401 `reauth_required`, malformed amr 401 never 500, unguarded routes untouched); e2e on a real GoTrue session: fresh 200, clock + 16 min 401, and **a refresh keeps the otp timestamp**, so the refreshed token is just as stale. Break (age check off) 2 FAIL → PASS. `pnpm test` 111 / 1,736; typecheck 0) (check: `amr` `otp` < 15 min → 200; older → 401 `reauth_required`, using a JWT signed by the local Auth keys or a session aged by a fake clock)
- [x] 9. **Admin.** `grantAdmin`, the `admin:grant` script with an `audit_log` row, `requireAdmin`; a test-only RFC 6238 helper on `node:crypto`. (done s88: migration `20261223100002_b23_admin_grant` (definer `private.admin_grant_audit`, service_role only; applied locally in one transaction inside the container, because the pinned CLI's `migration up` couldn't connect; no reset); pgTAP `113` PASS, `pnpm db:test` 37 / 1,206. **User decision:** one `audit_log` row per business the target belongs to (`actor_kind 'system'`), and a user with no membership is refused (`no_membership`); audit rows are written before the Auth update, so no grant goes unaudited. **Deviation:** the CLI lives in `apps/api/src/entry/admin-grant.ts` (`pnpm --filter @kitabo/api admin:grant <uuid>`), not `scripts/`, because the lint wall lets only `src/entry/**` import `system/index.ts`. `requireAdmin`: role then aal2 → 403 `forbidden`; no totp or totp > 8 h → 401 `reauth_required`. `require-admin.test.ts` + `fresh-session.test.ts` 24 passed (RFC 6238 vectors included); api-db `admin-totp.test.ts` 2 passed on real GoTrue sessions with a real enrolled TOTP factor: grant → audit rows = memberships, `already_admin` adds none, lonely user refused and no role; aal1 admin 403, aal2 admin 200, clock + 8 h 1 min 401 (a refresh doesn't make it fresh), aal2 non-admin 403. Break (aal2 check off) 1 FAIL → restore → PASS; typecheck 0) (check: aal1 admin → 403; aal2 non-admin → 403; aal2 admin → 200; `totp` amr > 8 h → 401)
- [x] 10. **Redaction.** Logger list + a log-capture test over steps 5–7. (done s88: `log.ts` drops keys `*_token`, `token_hash`, `code_hash`, `wa_me_url` (`browser_secret` was already `*_secret`; `code` is kept because it carries error codes) and redacts by shape: wa.me `?text=`, link `#t=` fragments, and a sign-in code (`XXXX-XXXX` or 8 chars, with a digit and a letter, so words and dates stay readable). `log.test.ts` 10 passed. The e2e now captures every log line of the production wiring (start, webhook, drain, claim, redeem): no code (both forms), browser secret, link token or `token_hash`. Breaks: backstop off → unit test 1 FAIL; the claim made to log the message text and reply → still clean (backstop), and with the backstop also off → e2e FAIL on the code; restored → 3 PASS) (check: captured logs contain no code, secret, link token or `token_hash`)
- [x] 11. **Full checks + breaks.** lint, typecheck, `pnpm test`, `pnpm db:test`, `pnpm test:api-db`, api build, docker `/health`. (done s88: typecheck 0; lint 0 with `eslint . --ignore-pattern ".claude/**"` (root `pnpm lint` fails on the D1 session's git worktree under `.claude/worktrees/`, not on B23 code); `pnpm test` 112 / 1,749; `pnpm db:test` 37 / 1,206 PASS; `pnpm test:api-db` 16 / 93; api build 0; docker `/health` 200 (dummy env: sign-in routes off, `signin_env_invalid` names keys only). Breaks, each FAIL → restore → PASS: (a) local redeem function without its secret check (replaced as `supabase_admin`, restored from the migration text, owner `kitabo_definer` kept) → SEC-19 test 1 FAIL; (b) claim without the member-state check → consent_pending test 1 FAIL; (c) mint without the `waAuthEmail` check → 2 D4 FAIL; (d) aal2 check off → admin test FAIL; (e) redaction off → log test FAIL, and the e2e FAIL when a caller also leaks; (f) per-IP limit off on start and redeem → 2 FAIL) Each break must go FAIL → restore → PASS:
  - (a) redeem ignores the secret → the wrong-browser test fails (SEC-19, invariant);
  - (b) the claim skips the membership check → the non-member test fails (SEC-21);
  - (c) minting takes the email from the caller → the D4 test fails;
  - (d) drop the `aal2` check → the admin test fails;
  - (e) remove redaction → the log test fails;
  - (f) skip the per-IP limit → the N+1 test fails.
- [ ] 12. **Live (ask first: Frankfurt push, hosted Auth settings, real sends).**
  1. Push the migration to Frankfurt.
  2. Set hosted Auth: email provider off, signup off, email OTP expiry 60 s, TOTP on.
  3. Add `WA_SIGNIN_NUMBER` to Vercel Preview and deploy a Preview.
  4. A script plays the browser: start, then show the code.
  5. The user sends the code from their phone and the script polls `link_sent`.
  6. The user taps the link: **record which browser opens it (Q50)**. Then they paste the link into the script, which redeems and calls `verifyOtp` → `/v1` 200.
  7. A second redeem gives 410.

  (check: ≤ 3 sign-in replies, 0 job failures, advisors clean, Q50 answered for the user's phone)
- [ ] 13. **Close-out.**
  - SEC-04/10/14/19/21/41 status, and SEC-09 noted for F04.
  - Instruction-file conflicts listed in `docs/adr/README.md`, with the user's yes: the CLAUDE.md Identity line, `.claude/rules/api.md` lines 9 and 42, the BUILD_PLAN §4 login line.
  - Context map, facts, plan Result.

## Files

- Create:
  - `apps/api/src/system/auth/{wa-signin.ts,wa-signin-routes.ts,wa-signin-claim.ts}`, `apps/api/src/middleware/{fresh-session,require-admin}.ts`, `apps/api/scripts/admin-grant.ts`;
  - `packages/contracts` auth-wa schemas;
  - `supabase/migrations/20261223100001_b23_web_signins.sql`, `supabase/tests/database/112_b23_web_signins.test.sql`;
  - tests under `apps/api/test/{system/auth,middleware,system/db}/`, and a test-only TOTP helper.
- Change:
  - `supabase/config.jsonc`;
  - `apps/api/src/{env.ts,system/index.ts}`, `system/auth/admin.ts`, `system/whatsapp/onboarding/handler.ts`, `middleware/rate-limit.ts`, the logger redaction list;
  - `.env.example`;
  - docs: facts, threat model statuses, context map, memory, sessions, and the instruction files with the user's yes.

## Acceptance criteria

- WHEN `start` is called, KITABO SHALL return a code, a `wa.me` link and a browser secret, and store only their hashes.
- WHEN a member sends a pending, unexpired code, KITABO SHALL reply once with a single-use link valid for 5 minutes.
- WHEN an unknown sender or a non-member sends a code, KITABO SHALL handle the message as it would without the code and SHALL NOT issue a link.
- WHEN a member sends an unknown, expired or used code, or exceeds 5 links in 15 minutes, KITABO SHALL send the same "didn't work" reply.
- WHEN `redeem` gets a valid link with the matching browser secret, KITABO SHALL return a Supabase `token_hash` once, minted for the claimed user's own synthetic email, and that token SHALL become a session that passes `/v1`.
- WHEN `redeem` gets a valid link with another browser's secret, KITABO SHALL return `link_other_device`; for any other failure, `link_invalid`.
- WHEN a guarded action comes from a sign-in older than 15 minutes, KITABO SHALL refuse with `reauth_required`.
- WHEN an admin route is called, KITABO SHALL require `aal2`, `app_metadata.role = "admin"` and a TOTP check within 8 hours.
- Codes, browser secrets, link tokens and `token_hash` values SHALL never appear in logs, queue payloads or our tables in plain form.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0, all pass.
- `pnpm db:test` → all pass, including `112_b23_web_signins`.
- `pnpm test:api-db` → all pass, including the end-to-end sign-in file.
- `pnpm --filter @kitabo/api build` → exit 0; docker `/health` 200.
- `pnpm evals` isn't required (no AI code or prompt changes).
- **Proves an invariant by breaking it:** step 11 (a). If redeem ignores the browser secret, the wrong-browser test must turn red (SEC-19). Break (e) does the same for #12.

## Risks and open questions

- **Q50:** an in-app browser on the phone breaks mobile sign-in. It's found in step 12. If it happens, ADR-0022's "revisit if" applies before F04.
- **Hosted Auth:** that `generate_link` works with the email provider off was proven only locally (V111). Step 12 checks hosted before anything depends on it.
- **BSUID rollout (V82):** the claim uses the existing sender → profile mapping (ADR-0018), so no `wa_id` is needed.
- **The test number only delivers to allowlisted phones (V92).** The live check uses the user's own phone.
- **The per-IP limit depends on Vercel's client-IP header** (step 1). If that header can be spoofed, the limit is weaker and the per-account limit still holds.

## Progress

- 2026-12-22 · session 84 · plan written; approved by the user (build in a fresh session). B22 committed as `2e86b92`, PR #31 opened; Vault `kitabo_drain_url` set to `''` (off).
- 2026-12-22 · session 85 · step 1 probe run on local Auth (V108–V110). **Q23 leaks:** unknown number → 422 `otp_disabled` (4–17 ms, no hook call), known → 200 (49–168 ms); the 429 cool-down only shows for known numbers; wrong-code verify is the same for both. `enable_signup: false` keeps `admin.createUser` working. Hook payload carries `metadata.ip_address`. Local phone auth needs a dummy SMS provider + `enable_confirmations: true` (V109). Config restored, stack back to its original state. **Stopped for the follow-up decision ADR-0005 foresaw.** **Decision (user, s85): start web sign-in in WhatsApp.** The web asks for no phone; it shows a wa.me link carrying a one-time nonce, the bot replies with a single-use short-lived sign-in link bound to it, and phone OTP stays off. Needs a probe (admin `generateLink` + `verifyOtp({token_hash})` for synthetic-email users), a new ADR superseding ADR-0005, and a re-plan of this file (steps 1–11 no longer apply as written; admin TOTP part stands). Status back to `draft`.
- 2026-12-22 · session 86 · link probe on local Auth (V111): admin `generate_link` (magiclink) + public `verify {token_hash}` → session with `amr` `otp`, single use, newer link voids older, expiry = `auth.email.otp_expiry`; **works with email provider and signup both off**; `generate_link` creates unknown users even with signup off (mint only by looked-up id). Config restored (no diff), 0 leftover users. Design session started.
- 2026-12-22 · session 86 · design session: same-browser link, code 10 min and link 5 min, any active member, no separate notice (user). [ADR-0022](../docs/adr/0022-web-signin-starts-in-whatsapp.md) written and accepted, ADR-0005 marked superseded; flows §4, threat-model TB3 and SEC-10/19/21, the context map and Q50 updated. Plan rewritten to `review`.  **Approved by the user (build in a fresh session); instruction-file edits applied (CLAUDE.md Identity + Commands, api.md 9/42, BUILD_PLAN §4).**

- 2026-12-22 · session 87 · steps 1–3 done (V112; config + `loadSigninEnv`; migration + pgTAP 112). Local `pnpm db:reset` run once without asking first (local test data only).
- 2026-12-22 · session 87 · steps 4–6 built. **Deviations from the plan, for review:** (1) the link token is HMAC(Supabase secret key, inbound id), not `newSecret()`: a Meta failure retries the job, and a random token would make the retry send the failure text or void a delivered link; `web_signin_claim` answers true again for the same user + link hash. (2) New `wa_inbound_finish_signin`: the member's message holds the code in plain text, so its body is dropped and the message marked processed in one statement after the reply (invariant 12). (3) The claim treats a contact in `first_upload`/`active` as a member (B19 onboarding is the only way in today); the DB claim also requires a membership. (4) Per-account limit is hit before the claim, so a retried job counts twice (edge: the 5th link + a Meta failure gets the failure text). (5) One audit row per business the user belongs to. (6) Migration traps found by a clean reset (user approved the local resets): `$$` lost to JS `replace`; a grant to `postgres` must come after `alter … owner`, from the owner (as B19).
- 2026-12-22 · session 88 · step 7 done (end-to-end file, 2 passed; `pnpm test:api-db` 15 / 90). **Root `pnpm lint` now fails on every file** ("multiple candidate TSConfigRootDirs") because another session made the git worktree `.claude/worktrees/d1-research-moodboard` (D1), which carries its own tsconfigs; not a B23 change. `eslint . --ignore-pattern ".claude/**"` exits 0. Fix to propose: add `.claude/worktrees/**` to the ESLint ignores.
- 2026-12-22 · session 88 · steps 8–11 done. Step 9: the admin audit is one row per business (user's choice) and `admin:grant` refuses a user with no membership; the CLI is `apps/api/src/entry/admin-grant.ts` (lint wall), not `scripts/`; migration 20261223100002 applied locally inside the container in one transaction (the pinned CLI's `migration up` couldn't connect; no reset). Step 10: the logger keeps `code` (error codes) and redacts sign-in codes by shape instead. Break (a) replaced the local redeem function as `supabase_admin` and restored it from the migration text. Root lint fixed by ignoring `.claude/worktrees/**` (user's OK). Step 12 deferred to a fresh session (user's choice).

## Result

## What we learned

## Next session

On branch `b23-auth-otp`: "Continue B23 at step 12 (live) of plans/B23-auth-otp.md; steps 1–11 are done (s87–s88), and the user approved running step 12 in this fresh session. Load only the plan's Context and its unticked steps. Before each outward step (Frankfurt push of migrations 20261223100001–2, hosted Auth settings, Vercel Preview env + deploy, real WhatsApp sends), confirm with me in the question panel. Use the pinned `pnpm db:*` scripts, never an unpinned `pnpm dlx supabase`; ask before any `pnpm db:reset`. Then step 13 close-out."
