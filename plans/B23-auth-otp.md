# B23 · Auth: web accounts (email + password, Google), web setup, Connect WhatsApp; admin TOTP

Status: done (s103; approved s90, re-planned for ADR-0023; steps 1–11 of the ADR-0022 plan were built in s87–s88 and are partly reused, see "Reuse")

**Request (s89–s90):** "Accounts start on the web (email + password, Google); WhatsApp is connected afterwards with a code; unknown numbers get only a signup link … write ADR-0023 superseding ADR-0022 … re-plan B23 (reuse code/claim for Connect WhatsApp; keep admin TOTP)."
**Builds on:**
- B06 (JWT, `rate_limit_hit`, origin guard);
- B07 (queue);
- B18 (webhook, Messenger, `sendButtons`);
- B19 (`private.wa_onboarding`, consent kinds, wallet accounts);
- B20 (upload routing for `first_upload`/`active` contacts);
- ADR-0018 (sender identity);
- the s87–s88 B23 code (admin TOTP, fresh-session guard, redaction, code generator).

**Gate:** none. This is backend only; the screens are F04, F05 and F13, after Gate D2. **Branch:** `b23-auth-otp`, kept so the s87–s88 history stays in one PR.

## Goal

A person can make a Kitabo account on the web, set up their shop, and connect their WhatsApp number, as [ADR-0023](../docs/adr/0023-web-accounts-connect-whatsapp.md) sets out:
1. They sign up with email + password (confirmed by email) or Google, through Supabase Auth from the browser.
2. `POST /v1/account/setup` records consent, the shop name and the wallets in one transaction.
3. `POST /v1/whatsapp/connect` returns a code; the person sends it from their phone; the bot asks Yes/No, naming the masked account email and the shop; Yes links the number.
4. A number that isn't connected gets only a signup link (at most once per 24 h). Its text is dropped and its media never fetched, and it is forgotten after 7 days.

Sensitive routes need a sign-in under 15 minutes old. Admin routes need TOTP (`aal2`), the server-set admin role, and a TOTP check under 8 hours old. Everything is tested against local Supabase Auth, with Confirm email on and mail caught by Mailpit.

## Out of scope

- All screens: sign-up, sign-in, reset, setup, Connect, and the connected-number view (F04, F05, F13). Also SEC-09's cookie flags (F04).
- CAPTCHA (a new service; before public launch, F04/L1).
- Custom SMTP: it waits for a Kitabo domain (Q51) and must be in place before the first outside email sign-up (L5). Google brand verification.
- Staff invitations (F12). Magic-link or email-OTP sign-in.
- Dropping B19's chat-setup SQL functions (left unused, then a cleanup migration; see Risks).
- Admin endpoints themselves (B28). Which routes count as sensitive beyond Connect: B26, B29 and F12 attach the guard.

## Decisions

- **D1 — ADR-0023 as approved (user, s90):**
  - setup on the web (consent, shop name, wallets in one call);
  - Connect by a code sent from the phone, then a Yes/No naming the masked email and shop;
  - one number per person, one person per number;
  - an unknown number gets the signup link at most once per 24 h, its text dropped, no media, purged after 7 days.
- **D2 — services (user, s90):**
  - Supabase's built-in mailer for B23 (team addresses only, 2 per hour, V113); Resend on a Kitabo domain later (Q51);
  - the user creates the Google OAuth client during B23;
  - the Frankfurt account is migrated by attaching the user's real email (data and phone link kept);
  - a new migration drops the unused `web_signins` objects.
- **D3 — kept from s84–s88:** admin flag `app_metadata.role = "admin"`, written only by `admin:grant` with the secret key; one audit row per business; users with no membership are refused. Session age comes from the JWT's `amr` timestamps; TOTP age for admin.
- **Defaults picked (change at approval if wanted):**
  - **Link table:** `private.wa_onboarding` stays the number ↔ person ↔ shop link.
    - State `new_number` means unknown. `first_upload` or `active` with `business_id` means connected.
    - So B20's routing (`uploadBusiness`) and the books test fixtures stay as they are.
    - B19's other states become unreachable, and its SQL functions stay in the database, unused.
  - **Codes:**
    - format: 8 Crockford base32 characters, shown `XXXX-XXXX`, parsed as in s87 (`newCode`, `parseCode`);
    - the `wa.me` text is `Connect XXXX-XXXX`;
    - button ids `cx:<code id>:y` and `cx:<code id>:n`;
    - limits: 10 min validity, 5 codes per person per 15 min, 5 failed codes per number per hour, then no reply to codes.
  - **Masked email in the bot message:** first character + `•••` + `@` + domain, read with Auth admin `getUserById` at send time and never stored.
  - **Setup:**
    - one owned shop per person;
    - wallets are a subset of `mtn`, `airtel`, `bank`; cash is always created;
    - consent kinds `terms`, `privacy`, `ai_processing`, `wa_templates`, with `CONSENT_VERSION`.
  - **Fresh sign-in:** the newest `amr` entry among `password`, `oauth`, `otp` and `magiclink`. The exact methods for confirm-signup and recovery are checked in step 1.
  - **Env:** `WA_SIGNIN_NUMBER` is renamed `WA_BOT_NUMBER` (never deployed, so nothing to migrate).
  - **Per-IP limiter:** `rateLimitIp` stays in `middleware/rate-limit.ts` for B26/F16's public routes; B23 mounts none.
  - **Legal:** the privacy page and terms are updated, because Kitabo now holds an email (in Auth) and maybe a Google identity, a connected number, and a 7-day purge for unknown numbers. `CONSENT_VERSION` is bumped.

## Context

- **Invariants touched:**
  - #1: setup and Connect take the person from the verified JWT; the claim takes them from the code row. New `private` tables follow ADR-0015 and ADR-0018;
  - #2: all routes and the Auth admin calls live under `system/**`;
  - #8: claim, decide, setup and the purge are safe to run twice;
  - #11: inbound is already verified before parsing;
  - #12: codes are stored only as hashes and messages holding codes are dropped; emails stay in `auth.users`, are masked in the chat and redacted in logs; an unknown number's text is never stored;
  - #13: audit rows for setup, connect, disconnect and admin grant.
- **ADRs:** **0023** (whole), 0004 (roles, RLS), 0015 (`private` infra tables), 0018 (sender identity, `private` messaging tables), 0003 (queue: replies go through the existing send path).
- **Doc sections:** flo §4, §8; thr TB3; SEC-04, SEC-09, SEC-10, SEC-14, SEC-19, SEC-21, SEC-41.
- **Facts:** V85 (24 h window), V90 (reply buttons), V112 (client IP), **V113–V119** (mailer, Auth limits, identity linking, passwords, `amr`, Google, email prices); open **Q51** (domain).
- **Code to read** (start of the build session):
  - `system/whatsapp/onboarding/{handler,store,machine,input,strings}.ts`;
  - `system/auth/{admin,wa-signin,wa-signin-claim,wa-signin-routes}.ts`;
  - `system/books/ingest.ts` (`routeUpload` order);
  - `system/whatsapp/messenger.ts` (`sendText`, `sendButtons`);
  - `middleware/{fresh-session,require-admin,rate-limit}.ts`, `log.ts`, `env.ts`;
  - `legal/privacy.ts`;
  - B19 migration `20261217100002` (functions `wa_onboarding_agree`, `wa_onboarding_wallets`, `wa_onboarding_bank` to copy for setup);
  - B23 migrations `20261223100001–2`;
  - pgTAP `011_profiles`, `080_onboarding`, `112`, `113`.
- **Versions:** `@supabase/supabase-js` 2.120.0 (auth-js 2.120.0), `hono` 5.0.3, `jose` 6.3.1, Supabase CLI **3.6.0, pinned** (`pnpm db:*` scripts). Never run an unpinned `pnpm dlx supabase`.
- **Frankfurt (s90 count):** 1 Auth user (synthetic email), 1 shop, 1 membership, 148 transactions, 1 contact `active`, `web_signins` 0 rows; remote migrations 30.

## Reuse (from s87–s88)

| Keep | Change | Remove |
|---|---|---|
| `requireAdmin`, `admin:grant`, migration `…100002`, pgTAP `113`, the RFC 6238 test helper | `requireFreshSession`: accept `password`/`oauth`/`otp`/`magiclink` | routes `/v1/auth/wa/{start,status,redeem}`, `createWebSigninStore` |
| `newCode`, `formatCode`, `parseCode`, `sha256`, `waMeUrl` (moved to `system/whatsapp/connect/code.ts`) | `log.ts`: also redact email addresses by shape; keep code redaction | `newSecret`, `linkUrl`, `linkReply`, `mintSigninHash`, the link-token HMAC |
| `rateLimitIp`, `clientIp` (moved to middleware, unmounted) | the claim hook in `wa.ingest` becomes `tryConnect` (codes + `cx:` buttons) | contracts `auth-wa`, tests `wa-signin-{routes,claim,e2e}` (api-db), `wa-signin.test.ts` parts for removed helpers |
| `wa_inbound_finish_signin` idea (drop the body + mark processed in one statement) | recreated as `private.wa_inbound_discard` in the new migration (B20 already owns `wa_inbound_drop_body`: text only, status unchanged, s92) | `private.web_signins`, its functions and its cron job (dropped by the new migration), pgTAP `112` |
| — | B19 handler: an unconnected sender takes the unknown-number path | B19 chat setup in the API (`decide` steps for consent, name, wallets), `ensureWaUser`, `waAuthEmail` and their tests |

## Design

- **Principle:** Supabase owns accounts, sessions, passwords and Google. Kitabo owns the shop, the Connect code, and the number ↔ person link. It stores only hashes of codes and never copies an email address into its own tables.

### Data

Migration `20261224100001_b23_web_accounts.sql`:
- **Drop:**
  - `cron.unschedule('kitabo-web-signins-purge')`;
  - the functions `private|public.web_signin_{start,claim,status,redeem}`, `private|public.wa_inbound_finish_signin` and `private.web_signins_purge`;
  - the table `private.web_signins`.
- **`public.profiles`:**
  - `phone_hash` and `phone_masked` drop `not null`;
  - add the check `(phone_hash is null) = (phone_masked is null)`;
  - `unique (phone_hash)` stays, so one number belongs to one person.
- **`private.wa_connect_codes`:**
  - `id uuid pk`, `code_hash bytea unique not null`;
  - `user_id uuid not null references auth.users on delete cascade`;
  - `business_id uuid not null` (no FK to public, as B19; B29 deletes by `business_id`);
  - `wa_user_id text null` (BSUID check as ADR-0018), the bound sender;
  - `status text check in ('pending','confirming','connected','declined','void')`;
  - `expires_at`, `created_at`, `decided_at`;
  - RLS on, no grants to `anon`, `authenticated` or `service_role` on the table;
  - a partial unique index: one `pending`/`confirming` row per `user_id`.
- **`private.wa_onboarding`:** add `signup_link_sent_at timestamptz`, and a partial unique index on `profile_id` (one number per person by key, s92).
- **Security-definer functions**, owner `kitabo_definer`, `search_path = ''`, executable by `service_role` only, with `public.*` wrappers as in B19:
  - `account_setup(user_id, consent_version, name, wallets text[], category_pack jsonb)` (wallets among `mtn`, `airtel`, `bank`; the pack seeds categories as B20 did for agree, s92) → `{result: ok | already_set_up, business_id}`:
    - in one statement, creates the profile (no phone), the shop (name), the owner membership, 4 consents, cash plus the chosen wallets, and audit rows (`business.created`, `membership.created`, `consent.granted`, `account.created`);
    - `already_set_up` if the person already owns a shop.
  - `wa_connect_start(user_id, business_id, code_hash, expires_at)` → `{result: ok | not_member | already_connected | code_taken, id}` (`code_taken`: the API draws again, s92):
    - requires the role owner or staff (`memberships`), and no number on the profile;
    - voids the person's older open codes.
  - `wa_connect_claim(code_hash, wa_user_id)` → `{result: confirm | already_same | already_other | invalid, id, user_id, business_id}`:
    - `confirm` only for a `pending`, unexpired row while the number is linked to nobody; it binds `wa_user_id` and sets `confirming`;
    - the same number sending the same code while `confirming` → `confirm` again (re-ask, idempotent).
  - `wa_connect_decide(id, wa_user_id, yes boolean)` → `{result: connected | declined | invalid | already_other}`:
    - only for a `confirming`, unexpired row whose `wa_user_id` matches;
    - yes: copy `phone_hash` and `phone_masked` from `wa_contacts` onto the profile; upsert `wa_onboarding` to `state 'first_upload'` with `auth_user_id`, `profile_id` and `business_id`; `connected`; audit `whatsapp.connected`;
    - no: `declined`;
    - repeating the same decision returns the same result.
  - `wa_connect_status(id, user_id)` → `waiting | confirming | connected | declined | expired`. A row of another user → `expired`.
  - `wa_disconnect(user_id)` → `{result: ok | not_connected}`: resets the link row to `new_number` (ids null), nulls the profile's phone, drops a pending PDF-password row for the number (s92), closes its uploads whose reply hasn't gone out (s100), audit `whatsapp.disconnected`.
  - `wa_source_link(source)` (B20, replaced here, s100): null too once the number no longer keeps that shop's books, so a job still running writes to no one.
  - `wa_unknown_reply_due(wa_user_id)` → boolean: true at most once per 24 h, and sets `signup_link_sent_at`.
  - `wa_inbound_discard(inbound_id)` (named so in s92: B20 has `wa_inbound_drop_body`): drops `payload_redacted`'s text and media fields and marks the message `processed`.
  - `wa_unknown_purge()`: deletes contacts that were never connected and first seen more than 7 days ago, with their inbound and outbound rows and link rows. It also deletes expired code rows more than 1 day old. A nightly pg_cron job runs it. "Never connected" = no link ids, upload, PDF password, review question or shop reply; a number with an unexpired `confirming` code is kept; returns `{contacts, codes}` (s92).
- **pgTAP `114_b23_web_accounts.test.sql`:**
  - `web_signins` objects gone;
  - new table invisible to `anon` and `authenticated`; functions not executable by them;
  - setup creates exactly the expected rows; a second call gives `already_set_up`;
  - start refuses non-members and `accountant`;
  - claim then decide(yes) links the number;
  - decide from another `wa_user_id` → `invalid`;
  - an expired code → `invalid`;
  - a number linked to someone else → `already_other`;
  - one-to-one holds by unique keys;
  - disconnect resets, and closes only that number's waiting replies (s100);
  - reply-due is true once per 24 h;
  - the purge removes only never-connected contacts older than 7 days.
- Delete `112`. Update `011_profiles` for nullable phone (both-or-neither).

### Contracts
`packages/contracts`: Zod request and response schemas for `account/setup`, `whatsapp/connect` (start), `whatsapp/connect/{id}` (status) and `whatsapp/connection` (disconnect). Delete the `auth-wa` schemas.

### Code
- `system/account/setup-routes.ts`: `POST /v1/account/setup` (JWT). It calls `account_setup` with `user.id` from the context only, and answers 201 or 409 `already_set_up`.
- `system/whatsapp/connect/`:
  - `code.ts`, moved from `auth/wa-signin.ts`: `newCode`, `formatCode`, `parseCode`, `sha256`, `waMeUrl`, `maskEmail`, and the reply texts (each under 600 characters);
  - `routes.ts`:
    - `POST /v1/whatsapp/connect`: JWT + `requireFreshSession(15 min)` + per-person limit; returns `{connect_id, code, wa_me_url, expires_at}`;
    - `GET /v1/whatsapp/connect/:id`;
    - `DELETE /v1/whatsapp/connection`;
  - `claim.ts`: `tryConnect(deps, msg, contact)`, called first in `wa.ingest`. It handles a text holding a code, and a button reply `cx:<id>:y|n`.
- `system/whatsapp/onboarding/handler.ts`:
  - after `tryConnect`, a connected contact goes to B20 routing as today;
  - any other contact takes `unknownSender`: drop the body, never fetch media, send the signup link if `wa_unknown_reply_due`;
  - the B19 `decide` steps for consent, name and wallets, and the `auth.ensureWaUser` call, are removed.
- `system/auth/admin.ts`: keep `grantAdmin`; add `emailOf(userId)` for the mask; remove `waAuthEmail`, `ensureWaUser` and `mintSigninHash`.
- `middleware/fresh-session.ts`: newest of `password`, `oauth`, `otp`, `magiclink`.
- `log.ts`: redact email addresses by shape (`x•••@domain` is fine in replies, never in logs).
- `legal/privacy.ts` and terms text; `CONSENT_VERSION` bumped.
- Env (Zod): `WA_BOT_NUMBER` (renamed). `.env.example` gets `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` (local Auth only; never in the API env).

### Flow (setup → connect → claim → decide)
1. **Setup:** JWT → `account_setup(user.id, …)` [transaction] → 201 `{business_id}`.
2. **Start:**
   1. JWT → fresh sign-in under 15 min → `rate_limit_hit("wa-connect:" + user_id)` [transaction];
   2. `newCode` → `wa_connect_start` [transaction];
   3. → `{connect_id, code, wa_me_url, expires_at}`.
3. **Inbound text** (already verified and stored, B18):
   1. `parseCode` finds nothing → step 5.
   2. `wa_connect_claim` [transaction]:
      - `confirm` → `emailOf(user_id)` [network call, Auth admin] → `sendButtons` (masked email and shop name) [network call, Meta, keyed `cx:<inbound id>`];
      - `already_same`, `already_other` or `invalid` → `sendText` with the matching reply;
      - `invalid` also counts `rate_limit_hit("wa-connect-fail:" + wa_user_id)`. Over the limit → no reply.
   3. `wa_inbound_discard` [transaction]: the code text is never kept.
4. **Button `cx:<id>:y|n`:**
   1. `wa_connect_decide(id, sender, yes)` [transaction];
   2. `sendText` with "Connected …", "OK, not connected" or the uniform failure [network call, Meta]. A refused No from a number that is connected (No after Yes) gets "This WhatsApp is already connected. You can disconnect it on the Kitabo web page." (user, s96);
   3. `wa_inbound_discard`.
5. **Not connected** (no link row at `first_upload`/`active`):
   1. `wa_inbound_discard` [transaction];
   2. if `wa_unknown_reply_due` [transaction] → `sendText(signup link)` [network call, Meta];
   3. no media download, no extraction, no AI.
6. **Status and disconnect:** JWT → the function → JSON.
- All replies go through the existing idempotent send path, keyed by the inbound id, so a re-run sends nothing new.

### Invariants
- #1: the person comes from the JWT (setup, start, status, disconnect) or from the code row (claim, decide). A button tap counts only from the bound `wa_user_id`. The shop must be one where the person is owner or staff.
- #2: all new code lives under `system/**`, and SEC-24's lint already covers it.
- #8: setup, claim and decide are idempotent per input; replies are keyed by the inbound id; the purge deletes only what matches.
- #11: unchanged; a forged inbound can't reach the claim.
- #12: codes stored only as hashes and their message bodies dropped; unknown numbers' bodies are never kept; no email in Kitabo's tables or logs.
- #13: audit rows for setup, connect, disconnect and admin grant.

### Failure modes
- **Meta down:** no buttons; the code expires and the web shows `expired`; the person starts again.
- **Auth admin down when masking the email:** the job retries (B07). After the retries, a uniform "try again" reply, and the code stays `confirming` until it expires.
- **Built-in mailer limit (2 per hour):** a second confirmation or reset mail in the hour fails with 429. Only the live check hits it; the plan spaces those mails out.
- **Unknown number sends media:** no download, so no cost and no file is kept. The signup link at most once per 24 h.

### Trade-offs
- Reusing `wa_onboarding` as the link table (chosen) vs a new link table: no change to B20 or its fixtures, at the cost of a table name that no longer fits. A rename belongs to the cleanup migration.
- Yes/No after the code (chosen) vs linking at once: resists Connect phishing (SEC-19) for one tap.

## Cost

- **AI:** none; codes are matched by code, not by a model.
- **WhatsApp:** each Connect costs 2–3 free-form replies inside the 24 h window the person just opened (V85); an unknown number costs at most 1 per 24 h. No templates.
- **Email:** the built-in mailer, free, team addresses only, 2 per hour.
- **This plan's live checks:** at most 8 WhatsApp replies to the user's own phone, and at most 2 emails to the user's own address (step 14, asked first). AI cap USD 0.

## Steps

Build in a fresh session. Ticked boxes from the ADR-0022 plan are not carried over; what s87–s88 left behind is listed under "Reuse".

- [x] 1. **Facts probe (local Auth).** Done s91: V120, Q52. Confirm-signup and recovery both give `amr` `otp`; timing gap 5 ms vs 78 ms; local Google callback uses the `localhost` form.
  - Turn on, locally only: email + confirmations + signup.
  - Record in a V-row: the confirm-signup and recovery `amr` methods; the sign-up response for an existing email; the password sign-in error and timing for an unknown email vs a wrong password (5 + 5 calls); the config keys for Google (`external.google`, `skip_nonce_check` note in the config template); whether Google accepts `http://127.0.0.1:54321/auth/v1/callback` (else `localhost`).
  - (check: V-row with statuses, method names and the timing gap; config restored afterwards)
- [x] 2. **User action: Google OAuth client.** Done s91 in **Testing** status: client created, both keys in `.env.local` (shape checked: `…apps.googleusercontent.com`, `GOCSPX-…`). Publishing **In production** needs Branding completed first (console, s91), which needs Kitabo's domain and legal links (Q51); until then only listed test users can sign in with Google (step 14 uses the user's own account as a test user). The user, in their own Google Cloud account:
  1. creates a project and an **External** consent screen (app name "Kitabo", support email of their choice, scopes `openid`, `email`, `profile`);
  2. creates an OAuth client of type **Web application** with these redirect URIs: `http://localhost:54321/auth/v1/callback` (V120) and `https://bqmskqgomarrtlgrxjmi.supabase.co/auth/v1/callback`;
  3. publishes the app **In production** (no verification needed, V118).
  - The client id and secret go into `.env.local` only (`SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID`, `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`), never into chat.
  - (check: `.env.local` has both keys by name; local Auth `/auth/v1/settings` shows `external.google: true` after step 3)
- [x] 3. **Config + env.** Done s91 (V121): lint + typecheck 0, `pnpm db:test` 37 / 1,206 PASS, `pnpm test:api-db` 16 / 93; Auth settings signup on, email on, autoconfirm off, Google on, phone and anonymous off; the Auth container got the Google id and secret from `.env.local` (shape checked). Also: `db:start` now runs Mailpit (confirmations need it); CI `db` job has placeholder Google values; the old e2e settings assertion now checks the ADR-0023 settings (step 12 takes it over). In `supabase/config.jsonc`:
  - `enable_signup` true, `email.enabled` true, `email.enable_confirmations` true, `email.otp_expiry` 3600;
  - `minimum_password_length` 8, `password_requirements` `lower_upper_letters_digits_symbols` (`letters_digits` until s102);
  - `external.google` enabled with `env(…)` id and secret, and `redirect_uri` `http://localhost:54321/auth/v1/callback` (local GoTrue would derive `127.0.0.1`, V120);
  - phone off, anonymous off, manual linking off;
  - `site_url` and `additional_redirect_urls` for the local web.
  - Env: `WA_SIGNIN_NUMBER` → `WA_BOT_NUMBER`; update `.env.example`.
  - (check: `pnpm db:start` boots, and Auth settings show signup on, email on, confirmations on, Google on; `pnpm db:test` and `pnpm test:api-db` still pass; lint + typecheck 0)
- [x] 4. **Migration + pgTAP** `b23_web_accounts` (Data section): delete pgTAP `112`, update `011`, add `114`. **Done s92:** `pnpm db:reset` clean apply from zero (all migrations incl. `20261224100001`); `pnpm db:test` 37 files / 1,256 PASS (`114` 93 tests, `011` +3). `test:api-db` 13 / 16 files pass; the 3 failing are `wa-signin-{claim,routes,e2e}` (19 tests on the dropped functions), removed in step 5; the real-GoTrue `requireFreshSession` test in `wa-signin-e2e` must be rebuilt in step 10 or 12. **Local `pnpm db:reset` approved by the user (s91) for this step's clean apply;** Frankfurt is untouched.
  - (check: `pnpm db:test` all pass, `114` new; a clean apply from zero)
- [x] 5. **Remove the ADR-0022 sign-in code** (Reuse table), and move the code helpers to `system/whatsapp/connect/code.ts`. **Done s93:** lint + typecheck 0; `pnpm test` 111 files / 1,748 passed; the grep finds none in `apps packages` (api bundle rebuilt, 0); `pnpm test:api-db` 14 files / 68 passed (local stack). Removed: `auth/wa-signin{,-claim,-routes}.ts`, `buildAuthWaRoutes` + the `/v1/auth/wa` mount + `authWa` in the entries, the claim hook and `SigninWiring`, `mintSigninHash`, contracts `auth-wa` (+ its test), error codes `link_other_device`/`link_invalid`/`signin_unavailable`, limits `signin*`, `systemRateLimitHit` (step 7 re-adds a system `rate_limit_hit`). `code.ts` keeps the five helpers + `CODE_TTL_S`/`REPLY_MAX`; the wa.me text is now `Connect XXXX-XXXX` (ADR-0023 §2) and the hash label `kitabo.wa-connect.code`; `failReply` dropped (step 8 writes the uniform reply). `clientIp` + `rateLimitIp(secret, scope, limit, hitFn)` moved to `middleware/rate-limit.ts`, unmounted, with 3 unit tests. The real-GoTrue `requireFreshSession` test kept as `test/db/fresh-session.test.ts` (session from new helpers `authUser` + `signInClient`, amr `otp`); admin-totp uses the same helpers instead of `ensureWaUser`/`mintSigninHash`. `ensureWaUser`/`waAuthEmail` stay until step 9 (the B19 handler still calls them).
  - (check: lint + typecheck 0; `pnpm test` green; no import of the removed names: `grep -rn "web_signin\|mintSigninHash\|newSecret\|linkReply" apps packages` → none)
- [x] 6. **Setup route + contracts.** **Done s94:** `account-setup` api-db 4 passed, `pnpm test:api-db` 15 files / 72; unit suite 113 files / 1,774 (two shards); lint, typecheck, api build 0; break (user id from the body) 3 FAIL → restore → PASS.
  - (check: api-db tests: 201 creates profile, shop, owner, 4 consents, cash + wallets, audit rows for the JWT user; second call 409; a body naming another user changes nothing; unauthenticated 401)
- [x] 7. **Connect routes** (start, status, disconnect) + contracts. **Done s95:** `connect-routes` api-db 6 passed, `pnpm test:api-db` 16 files / 78; unit suite 115 files / 1,797 (two shards); lint, typecheck, api build 0; breaks (person from the body; no fresh-session guard) 1 FAIL each → restore → PASS.
  - (check: api-db tests: start stores a hash only; needs a fresh sign-in (16 min → 401 `reauth_required`); `accountant` → 403; already connected → 409; 5 starts allowed, the 6th → 429; status for another user → `expired`; disconnect → the number is unknown again)
- [x] 8. **Claim + decide in `wa.ingest`** (`tryConnect`, masked email, buttons, body drop). **Done s96:** `connect-claim` api-db 5 passed, `pnpm test:api-db` 17 files / 83; unit suite 116 files / 1,813 (two shards); lint, typecheck, api build 0; 4 breaks (a tap from any number counts; the code text kept; book entries taken as codes; no give-up on the last read) FAIL → restore → PASS.
  - (check: api-db tests:
    - a code from a free number → 1 button message naming `a•••@domain` and the shop; the text is not kept;
    - Yes → connected, the profile has the hash and mask, the link row is `first_upload`, 1 audit row;
    - No → declined, no link;
    - a Yes tap from another number → nothing changes;
    - re-running the same inbound → 0 new sends;
    - a number linked to the same or another person → the matching message, no change;
    - expired, used or unknown code → the uniform reply; the 6th failure in an hour → no reply)
- [x] 9. **Unknown-number path; retire B19 chat setup.** **Done s97:** `onboarding-flow` + `onboarding` api-db 10 passed, `pnpm test:api-db` 17 files / 76; unit suite 117 files / 1,765 (two shards); lint, typecheck, api build 0; 3 breaks (body kept; no 24 h limit; unknown treated as connected) FAIL → restore → PASS. Three `books-ingest` cases tested the retired chat setup: two removed, one rewritten; the other `books-*` assertions are unchanged. The handler change, `ensureWaUser`/`waAuthEmail` removed, B19 machine and input tests rewritten for the new states, `wa_unknown_purge` cron.
  - (check: api-db tests: an unconnected number's text → the signup link once, a second message within 24 h → no reply, the body dropped, media never requested (fake Graph port records 0 calls); purge after 7 days (clock in SQL); B20 books tests (`books-*`) still pass unchanged)
- [x] 10. **Fresh-session guard** for `password`/`oauth`/`otp`/`magiclink` (method list from step 1). **Done s98:** `fresh-session` unit 22 passed; on real GoTrue sessions (password and mailed link) 2 passed; `pnpm test:api-db` 17 files / 77; unit suite 117 files / 1,778 (two shards); lint, typecheck, api build 0; 3 breaks (`otp` only; any method counts; no age limit) FAIL → restore → PASS. Google (`oauth`) is unit-tested only; the live check is step 14.
  - (check: unit tests with a fake clock; e2e on a real GoTrue password session: fresh 200, + 16 min 401; a refresh keeps the sign-in time)
- [x] 11. **Redaction** of email addresses; legal text and `CONSENT_VERSION`. **Done s99:** `log.test.ts` 20 passed, break (redaction off) 9 FAIL → restore → PASS; `legal.test.ts` names the email, Google, the connected number and the 7-day purge; version `2026-12-draft-3`; unit suite 117 files / 1,789 (two shards); lint, typecheck, api build 0; `pnpm test:api-db` 17 files / 77 (run alone; beside four other suites a webhook timing limit failed once). The log capture in `connect-claim` holds no email or code; the full e2e capture is step 12.
  - (check: `log.test.ts` email cases; the e2e log capture holds no email, code or password; `/legal/privacy` names email, Google, the connected number and the 7-day purge)
- [x] 12. **End to end against local Auth**, through the production wiring with only Meta's Graph API stubbed (and Storage, which `pnpm db:start` leaves out). **Done s100:** `web-accounts-e2e` 1 passed; `pnpm test:api-db` 18 files / 78 (two halves, 6 / 32 + 12 / 46); `pnpm db:test` 37 / 1,260; unit suite 117 files / 1,790 (two shards); lint, typecheck, api build 0. Found and fixed (user's yes): a disconnected number still got the shop's summary; new checks FAIL before the fix → PASS (pgTAP 3, unit 1, e2e 1).
  - `signUp` → confirmation mail in Mailpit → verify → session (`amr` from step 1) → setup;
  - connect start → a signed inbound carrying the code → buttons → a signed `cx:…:y` reply → connected;
  - an upload text is routed to the books → disconnect → the next message gets the signup link.
  - (check: `pnpm test:api-db` new e2e file green)
- [x] 13. **Full checks + breaks.** **Done s101.** Lint, typecheck, `pnpm test`, `pnpm db:test`, `pnpm test:api-db`, api build, docker `/health`. Each break must go FAIL → restore → PASS:
  - **Results s101:** lint, typecheck, api build 0; unit 117 files / 1,790 (two shards); clean `db:reset` 0 (31 migrations from zero, the edited one included; user said yes); `pnpm db:test` 37 / 1,260 PASS. Docker build 0, `/health` 200, exits 1 without `KITABO_ENV`. `pnpm test:api-db` 18 / 78 passed on the clean database.
  - (a) decide accepts a Yes from any number → the other-number test fails (SEC-19). **Proven:** 1 FAIL (the other number's Yes read `connected`) → 5 passed;
  - (b) setup takes the user id from the body → the other-user test fails (invariant 1). **Proven:** 3 FAIL → 4 passed;
  - (c) the unknown path keeps the body → the body-dropped test fails (invariant 12). **Proven:** 2 FAIL → 5 passed;
  - (d) start without the fresh-session guard → the 16-min test fails (SEC-10). **Proven:** 1 FAIL → 6 passed;
  - (e) email redaction off → the log test fails. **Proven:** 9 FAIL → 20 passed;
  - (f) drop `unique (phone_hash)` locally → pgTAP one-to-one fails. **Proven:** `114` FAIL (test 62, then 7 that follow from it) → 37 / 1,260 PASS.
- [x] 14. **Live.** Ask before each part. (s102: all six parts done; the check passed except the reply count, 15 instead of ≤ 8, see part 6)
  1. Push the migration to Frankfurt: dry run first; then remote 31; advisors. **Done s102:** dry run listed exactly `20261224100001_b23_web_accounts`; applied; `migration list --linked` local = remote (31); `web_signins`, its functions and its cron job gone, `kitabo-wa-unknown-purge` scheduled; the linked number, its phone and all 25 source links intact; job failures 3 → 3; advisors: security INFO ×11 + the known leaked-password WARN, performance INFO `unused_index` only.
  2. **Hosted Auth** (dashboard, not `config push`, s89). **Done s102 by the user:** public `/auth/v1/settings`: email + Google on, signup on, autoconfirm off; the Google redirect carries the client id from `.env.local` and the hosted callback; a fake-token verify link returns to `https://kitabo-web.vercel.app/signup` and `http://localhost:3000`, and sends any other address to the Site URL `https://kitabo-web.vercel.app`; password min 8 with **lowercase, uppercase, digits and symbols** (the user's choice, stricter than the planned letters + digits) and OTP expiry 3600 s, both by the user's word (not visible from outside). `http://localhost:3000` is a **temporary** redirect URL for part 5; remove it afterwards.
     - password min 8 + lowercase, uppercase, digits and symbols (the user's choice, s102);
     - Google provider with the client id and secret;
     - `site_url` and redirect URLs for the Preview web;
     - confirm email and signup stay on, email OTP expiry stays 3600 s.
     - Check with the public `/auth/v1/settings`.
  3. **Done s102:** one admin call moved the only Frankfurt user off its `.invalid` address to the user's own email, confirmed; same user id; `auth.users` and the email identity both show the new domain; membership, linked number and phone intact; no mail sent; script deleted. **Migrate the Frankfurt account:** one admin call (`PUT /auth/v1/admin/users/{id}` `{email, email_confirm: true}`) from a scratch script reading the key from `.env.local`; nothing committed, the key never printed. The user's address must be a Supabase team address for the built-in mailer.
  4. Vercel Preview: `WA_BOT_NUMBER` set and a Preview deployed. **Done s102:** `WA_BOT_NUMBER` added to kitabo-api, Preview only (read from Graph); `CONSENT_VERSION` not set on Vercel; Preview `dpl_8WQzW8gTYEoaheFo6mGYzYZEEfBn` (`kitabo-fhs8iuovf`) from the working folder, READY: `/health` 200 `preview` `fra1` (302 without the bypass), `/v1` setup and connect 401 with no sign-in, foreign origin 403, unsigned webhook 401, wrong verify token 403, unsigned drain 401, privacy notice `2026-12-draft-3`, 0 error logs; Meta's alias still on B22's `dpl_8bm7gCaN22XXuQLXTUyxoNE48cAt`.
  5. **Done s102:** 1 reset mail, delivered; the user set a new password on a temporary `http://localhost:3000` page (tokens and password never logged); password session → `/v1` transaction read 200 (`amr` `password`), Google session → 200 (`amr` `oauth`); same user id both times; Google linked automatically (identities email + google, still 1 user, 1 membership); all sessions signed out; job failures 3 → 3; page stopped, its files deleted. **Sign-in:** the user requests a password reset (1 mail), sets a password and signs in; a script uses that session for `/v1` 200. Then the user signs in with Google in a browser, which links automatically (V115), and gets `/v1` 200.
  6. **Done s102:** Meta's alias moved from B22's `dpl_8bm7gCaN22XXuQLXTUyxoNE48cAt` to `dpl_8WQzW8gTYEoaheFo6mGYzYZEEfBn` and left there; Vault `kitabo_drain_url` set for the test, `''` again after; disconnect 200, "hi" → signup link, code → buttons, Yes → connected (page status waiting → confirming → connected in 67 s); a pasted MoMo SMS → 1 transaction with proof in the right shop, summary sent 27 s after it arrived and `read`; job failures 3 → 3, drain requests 202, queues empty, 0 error logs; AI USD 0.0012. **15 replies, over the 8 planned:** 5 for the planned steps, 9 because the user answered 5 review questions, 1 for an extra PDF (`not_bookkeeping`, 0 payments; its summary is `delivered`, not `read`). The user reported that no summary came back; Meta's statuses say both arrived. **Connect:** disconnect the user's phone → it sends "hi" → the signup link (1 reply) → connect start → the user sends the code → buttons → Yes → connected; an upload still lands in the shop.
  - (check: ≤ 8 replies, ≤ 2 mails, 0 job failures, advisors clean (INFO + the known leaked-password WARN), `/v1` 200 for both sign-in methods)
- [x] 15. **Close-out.** **Done s103:** checks rerun on the final tree: lint, typecheck, api build 0; unit 117 files / 1,790 (59 + 58 files, 844 + 946); `pnpm db:test` 37 / 1,260 PASS; `test:api-db` 18 / 78 (two halves, 33 + 45).
  - SEC-04/09/10/14/19/21/41 status: set in the threat model with evidence; SEC-19 done, SEC-21 not met (Q52), SEC-09 is F04's.
  - With the user's yes: the instruction-file conflicts in `docs/adr/README.md` (CLAUDE.md Identity, `.claude/rules/api.md` 9 and 42, BUILD_PLAN §4 lines 73 and 98). Already cleared in s90.
  - Context map, facts, plan Result.
  - Follow-ups: the B19 SQL-function cleanup migration; custom SMTP (Q51); CAPTCHA.

## Files

- **Create:**
  - `supabase/migrations/20261224100001_b23_web_accounts.sql`, `supabase/tests/database/114_b23_web_accounts.test.sql`;
  - `apps/api/src/system/account/setup-routes.ts`;
  - `apps/api/src/system/whatsapp/connect/{code,routes,claim}.ts`;
  - `packages/contracts` account + whatsapp-connect schemas;
  - tests under `apps/api/test/system/{account,whatsapp/connect,db}/`.
- **Change:**
  - `supabase/config.jsonc`, `.env.example`;
  - `apps/api/src/{env.ts,app.ts,log.ts,system/index.ts}`;
  - `system/auth/admin.ts`, `system/whatsapp/onboarding/{handler,machine,input,store,strings}.ts`;
  - `middleware/{fresh-session,rate-limit}.ts`, `legal/*`;
  - pgTAP `011`; B19 tests;
  - docs: facts, threat-model statuses, context map, memory, sessions, and the instruction files with the user's yes.
- **Delete:**
  - `system/auth/{wa-signin,wa-signin-claim,wa-signin-routes}.ts` (after the move);
  - contracts `auth-wa`;
  - tests `wa-signin-{routes,claim,e2e}.test.ts` and `wa-signin.test.ts` (folded into `code.test.ts`);
  - pgTAP `112`.

## Acceptance criteria

- WHEN a person signs up with email + password, KITABO's Auth SHALL issue a session only after the emailed confirmation.
- WHEN a signed-in person calls setup for the first time, KITABO SHALL create their profile, shop, owner membership, four consents, cash and chosen wallets, and audit rows, all for the user in the JWT; a second call SHALL return 409 `already_set_up`.
- WHEN an owner or staff member with a sign-in under 15 minutes old starts Connect, KITABO SHALL return a code valid for 10 minutes and store only its hash.
- WHEN a number that is not connected sends a pending code, KITABO SHALL ask Yes/No, naming the masked account email and the shop. It SHALL link the number only on Yes from that same number.
- WHEN a number connected to anyone sends a code, KITABO SHALL say so in that chat and change nothing.
- WHEN an unknown, expired, used or declined code arrives, KITABO SHALL send one uniform reply, and none after 5 failures per number per hour.
- WHEN a number that isn't connected sends anything, KITABO SHALL drop its content, fetch no media, send the signup link at most once per 24 hours, and delete the number's rows after 7 days if it never connects.
- WHEN a guarded action comes from a sign-in older than 15 minutes, KITABO SHALL refuse with `reauth_required`.
- WHEN an admin route is called, KITABO SHALL require `aal2`, `app_metadata.role = "admin"` and a TOTP check within 8 hours.
- Codes, passwords and email addresses SHALL never appear in logs or queue payloads, and codes SHALL never be stored in plain form in Kitabo's tables.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0, all pass.
- `pnpm db:test` → all pass, including `114_b23_web_accounts`.
- `pnpm test:api-db` → all pass, including the new e2e file.
- `pnpm --filter @kitabo/api build` → exit 0; docker `/health` 200.
- `pnpm evals` isn't required (no AI code or prompt changes).
- **Proves an invariant by breaking it:**
  - step 13 (a): a Yes from another number must not link (SEC-19);
  - (b) for invariant 1;
  - (c) for invariant 12.

## Risks and open questions

- **Q51:** no Kitabo domain. Email sign-up works only for team addresses until custom SMTP exists; Google works for anyone. No outside user signs up before F04.
- **The built-in mailer allows 2 mails per hour.** The live check uses at most 2. If the user's address isn't a Supabase team address, the reset mail fails, and step 14.5 then uses Google only.
- **Google locally:** Google may refuse `127.0.0.1` redirects (step 1 checks; fallback `localhost`). Automated tests can't drive Google, so Google is checked live (step 14.5); the code paths after sign-in are the same as for password.
- **Hosted Auth changes** go through the dashboard: a full `config push` would also change `site_url`, `otp_length`, pooler and storage settings (s89).
- **`amr` method names** for confirm-signup and recovery are unverified until step 1.
- **The test number only delivers to allowlisted phones (V92).** The live check uses the user's own phone, so the unknown path is shown by disconnecting it first.
- **B19's chat-setup SQL functions stay unused in the database** (system-only, harmless) until a cleanup migration. Also in that migration: renaming `wa_onboarding` to fit its new role.
- **Account probing:** timing differences on password sign-in are measured in step 1. If the gap is large, note it for L1; it can't be fixed inside Supabase Auth.

## Progress

- 2026-12-22 · session 84 · plan written; approved by the user (build in a fresh session). B22 committed as `2e86b92`, PR #31 opened; Vault `kitabo_drain_url` set to `''` (off).
- 2026-12-22 · session 85 · step 1 probe run on local Auth (V108–V110). **Q23 leaks:** unknown number → 422 `otp_disabled` (4–17 ms, no hook call), known → 200 (49–168 ms); the 429 cool-down only shows for known numbers; wrong-code verify is the same for both. `enable_signup: false` keeps `admin.createUser` working. Hook payload carries `metadata.ip_address`. Local phone auth needs a dummy SMS provider + `enable_confirmations: true` (V109). Config restored, stack back to its original state. **Stopped for the follow-up decision ADR-0005 foresaw.** **Decision (user, s85): start web sign-in in WhatsApp.** The web asks for no phone; it shows a wa.me link carrying a one-time nonce, the bot replies with a single-use short-lived sign-in link bound to it, and phone OTP stays off. Needs a probe (admin `generateLink` + `verifyOtp({token_hash})` for synthetic-email users), a new ADR superseding ADR-0005, and a re-plan of this file (steps 1–11 no longer apply as written; admin TOTP part stands). Status back to `draft`.
- 2026-12-22 · session 86 · link probe on local Auth (V111): admin `generate_link` (magiclink) + public `verify {token_hash}` → session with `amr` `otp`, single use, newer link voids older, expiry = `auth.email.otp_expiry`; **works with email provider and signup both off**; `generate_link` creates unknown users even with signup off (mint only by looked-up id). Config restored (no diff), 0 leftover users. Design session started.
- 2026-12-22 · session 86 · design session: same-browser link, code 10 min and link 5 min, any active member, no separate notice (user). [ADR-0022](../docs/adr/0022-web-signin-starts-in-whatsapp.md) written and accepted, ADR-0005 marked superseded; flows §4, threat-model TB3 and SEC-10/19/21, the context map and Q50 updated. Plan rewritten to `review`.  **Approved by the user (build in a fresh session); instruction-file edits applied (CLAUDE.md Identity + Commands, api.md 9/42, BUILD_PLAN §4).**

- 2026-12-22 · session 87 · steps 1–3 done (V112; config + `loadSigninEnv`; migration + pgTAP 112). Local `pnpm db:reset` run once without asking first (local test data only).
- 2026-12-22 · session 87 · steps 4–6 built. **Deviations from the plan, for review:** (1) the link token is HMAC(Supabase secret key, inbound id), not `newSecret()`: a Meta failure retries the job, and a random token would make the retry send the failure text or void a delivered link; `web_signin_claim` answers true again for the same user + link hash. (2) New `wa_inbound_finish_signin`: the member's message holds the code in plain text, so its body is dropped and the message marked processed in one statement after the reply (invariant 12). (3) The claim treats a contact in `first_upload`/`active` as a member (B19 onboarding is the only way in today); the DB claim also requires a membership. (4) Per-account limit is hit before the claim, so a retried job counts twice (edge: the 5th link + a Meta failure gets the failure text). (5) One audit row per business the user belongs to. (6) Migration traps found by a clean reset (user approved the local resets): `$$` lost to JS `replace`; a grant to `postgres` must come after `alter … owner`, from the owner (as B19).
- 2026-12-22 · session 88 · step 7 done (end-to-end file, 2 passed; `pnpm test:api-db` 15 / 90). **Root `pnpm lint` now fails on every file** ("multiple candidate TSConfigRootDirs") because another session made the git worktree `.claude/worktrees/d1-research-moodboard` (D1), which carries its own tsconfigs; not a B23 change. `eslint . --ignore-pattern ".claude/**"` exits 0. Fix to propose: add `.claude/worktrees/**` to the ESLint ignores.
- 2026-12-22 · session 88 · steps 8–11 done. Step 9: the admin audit is one row per business (user's choice) and `admin:grant` refuses a user with no membership; the CLI is `apps/api/src/entry/admin-grant.ts` (lint wall), not `scripts/`; migration 20261223100002 applied locally inside the container in one transaction (the pinned CLI's `migration up` couldn't connect; no reset). Step 10: the logger keeps `code` (error codes) and redacts sign-in codes by shape instead. Break (a) replaced the local redeem function as `supabase_admin` and restored it from the migration text. Root lint fixed by ignoring `.claude/worktrees/**` (user's OK). Step 12 deferred to a fresh session (user's choice).
- 2026-12-22 · session 89 · step 12.1 done (Frankfurt 30, advisors INFO + old Auth WARN). Step 12.2 **not done**: hosted Auth left unchanged (signup on, email on, OTP 3600 s). **Direction change (user, s89):** users sign up on the web with email or Google (OAuth); WhatsApp is a feature connected afterwards. This contradicts ADR-0022 and B19's WhatsApp-first entry; it needs a new ADR that supersedes ADR-0022 and a re-plan. Step 12 stopped; nothing else outward. The pushed `web_signins` objects are unused on Frankfurt (no route deployed).
- 2026-12-22 · session 90 · design session for the re-plan. Frankfurt counted (1 Auth user, synthetic email; 1 shop; 148 transactions; `web_signins` 0 rows). Facts V113–V119 and Q51 recorded (Supabase mailer, limits, identity linking, passwords, `amr`, Google, email prices). **User decisions:** setup on the web; Connect needs a Yes naming the masked email and shop; one number per person; unknown numbers get the link at most once per 24 h and are purged after 7 days; built-in mailer now, Resend on a domain later; the user creates the Google client in B23; the Frankfurt account is migrated (email attached); the `web_signins` objects are dropped by a new migration. [ADR-0023](../docs/adr/0023-web-accounts-connect-whatsapp.md) written and accepted, ADR-0022 superseded; flows §4, §8, threat-model TB3 and SEC-10/19/21, the context map, Q41 and Q50 updated. Plan rewritten, then **approved by the user (build in a fresh session)**. Instruction files aligned with ADR-0023 on the user's yes (CLAUDE.md Identity, api.md lines 9 and 42, BUILD_PLAN §4); ADR index conflict cleared.
- 2026-12-22 · session 91 · step 1 done (V120, Q52): local config turned on for the probe (signup, email, confirmations, Mailpit), restored after (no diff), 2 probe users deleted, stack back to the pinned `db:start`. Confirm-signup and recovery `amr` = `otp`, so the step 10 list stands. **New:** sign-up on a confirmed email → 422 `user_already_exists` (enumeration; Q52 for F04/L1). Local Google callback: `localhost` form + `redirect_uri` override (step 3). Waiting on step 2 (user).
- 2026-12-22 · session 91 · step 2 done in Testing status (user): keys in `.env.local`; publishing deferred until Branding can be completed (domain, Q51). The user adds their own Google account as a test user.
- 2026-12-22 · session 91 · step 3 done: config (signup, email + confirmations, OTP 3600 s, password 8 + letters_digits, Google with the `localhost` redirect, `site_url` `http://localhost:3000`), `WA_SIGNIN_NUMBER` → `WA_BOT_NUMBER` (`loadBotEnv`), `.env.example` Google keys; Mailpit added to `db:start`; CI placeholders. Checks green (V121).
- 2026-12-22 · session 94 · step 6 done: `system/account/setup-routes.ts` + `buildAccountRoutes`, mounted at `/v1/account` after the JWT check in both entries; contracts `account.ts`, error code `already_set_up` (409). **Defaults chosen, for review:** the body needs `agree: true`, and the consent version recorded is the API's own `CONSENT_VERSION`; unknown body keys (such as `user_id`) are dropped, not refused; the call spends the per-user write budget (30/min). Break (b) of step 13 was run here.
- 2026-12-22 · session 95 · step 7 done: `system/whatsapp/connect/routes.ts` + `buildConnectRoutes`, mounted at `/v1/whatsapp` after the JWT check in both entries; contracts `whatsapp-connect.ts`; error code `already_connected` (409); limit `connectStart` 5 per 15 min. **Defaults chosen, for review:** the start body is `{business_id}`, its role checked as the user (stranger 404, accountant or SACCO viewer 403, as `requireRole`) and again in the database; every start that passes the fresh check spends the budget, refused ones too; a taken code is drawn again, 3 tries, then 500; disconnect needs a sign-in but not a fresh one, and a repeat answers 200 `not_connected`; without `WA_BOT_NUMBER` all three routes fail closed. **Until step 10 the guard accepts only `amr` `otp`**, so a password or Google session gets `reauth_required` on start.
- 2026-12-22 · session 96 · step 8 done: `connect/claim.ts` (`tryConnect`, first in `wa.ingest`), `connect/rpc.ts`, words and buttons in `code.ts`, `emailOf` in `auth/admin.ts`, `connectFail` 5 per hour, `buildConnectDeps`. **Added beyond the plan:** `parseCode` reads "Soap 5000" or "Rice 8000" as a code, so a bare code (no "Connect") that matches nothing, from a number with a shop, goes on to normal handling instead of being dropped. **Defaults chosen, for review:** on the job's last read the person gets one "something went wrong" reply, the message is dropped and the job still dead-letters; a failed tap gets the uniform code reply and doesn't spend the failure budget; a valid code still works past the failure limit (as the Flow says), only failed ones go quiet. **Decision (user, s96):** No tapped after Yes answers "This WhatsApp is already connected. You can disconnect it on the Kitabo web page."; the link stays.
- 2026-12-22 · session 97 · step 9 done: `onboarding/handler.ts` is now Connect → books (connected) → `unknownSender`; `machine.ts` is one pure rule, `senderOf` (also used by the claim); `input.ts`, `store.ts`, `strings.ts` cut to what is still used; `ensureWaUser`/`waAuthEmail` gone; `WEB_ORIGIN` + `/signup` is the link. **Defaults chosen, for review:** the body is dropped before the reply, so if Meta is down at that moment the link is lost, logged (`wa_unknown_reply_failed`), and due again only after 24 h; a parked message from a number no longer connected is dropped too. **Left for step 11:** `TERMS_URL`/`PRIVACY_URL` are still required settings but nothing reads them now. **Open:** someone who types "yes" instead of tapping, while a Connect question waits, gets the signup link. The B19 SQL functions stay until the cleanup migration.
- 2026-12-22 · session 98 · step 10 done: `SIGN_IN_METHODS` in `middleware/fresh-session.ts`; `lastAuthAt` takes several methods (admin TOTP still asks for `totp` alone); a second factor, SSO, web3 or anonymous entry never counts. A password session can now start Connect, which was refused since step 7. New test helper `passwordClient`. SEC-10's method list gained `magiclink`.
- 2026-12-22 · session 99 · step 11 done: `EMAIL` in `log.ts` (also URL-encoded, masked and cut-off addresses; it covers `job_failures.error_detail` too, which uses the same scrub); privacy notice and terms rewritten for web accounts; `DEFAULT_CONSENT_VERSION` → `2026-12-draft-3`; `TERMS_URL`/`PRIVACY_URL` removed from the settings (their Vercel values can go once this is deployed, step 14). **For step 14:** check that Vercel doesn't set `CONSENT_VERSION`. **Open:** the notice promises a person for "delete my data" requests, but nothing passes them on and there is no contact address (L4, B29).
- 2026-12-23 · session 100 · step 12 done: `test/system/db/web-accounts-e2e.test.ts` (sign-up → mail → setup → connect → booked SMS → summary and question → disconnect → signup link; no email, password, code or session in logs, tables or queues). **Fixed, with the user's yes:** a reply still waiting at the disconnect went to the number anyway, then `review_plan` refused and the claim stayed open. `wa_disconnect` now closes the number's waiting uploads, `wa_source_link` is null once it has left the shop, and `books/jobs.ts` reads the link again after the slow read (`stillLinked`). Trade-off: a voice note or locked PDF being read at that moment is kept but gets no reply. Both functions were loaded into the local database from the migration's text; the edited migration has **not** been run from zero, so step 13 needs a clean `db:reset` (ask first). pgTAP `114`'s two audit counts now look only at their own shop, because the api-db tests leave audit rows behind.
- 2026-12-23 · session 101 · step 13 done: the edited migration replayed from zero on a clean local database (the user said yes to the reset), all checks green, breaks (a)–(f) proven and restored (source files byte-identical; `wa_connect_decide` body, owner and grants, and the constraint, as before). **Notes:** break (d) shows a 500, not a 201: the test's clock is 16 minutes ahead, so past the missing guard the database refuses the code's expiry (over 15 minutes); not an app bug. `pnpm db:test <file>` can't run one file: the CLI mounts only that file, so `helpers/` is missing and it FAILs with 0 tests; run the whole suite.
- 2026-12-23 · session 102 · step 14, part 1 done (the user said yes): dry run listed exactly `20261224100001_b23_web_accounts`; applied; `migration list --linked` local = remote (31); `web_signins`, its functions and its cron job gone, `kitabo-wa-unknown-purge` scheduled; the linked number, its phone and all 25 source links intact; job failures 3 → 3; advisors: security INFO ×11 + the known leaked-password WARN, performance INFO `unused_index` only. Before the push: `web_signins` 0 rows, the purge would delete 0 contacts, and main calls nothing that was dropped. Hosted Auth now, from the public `/auth/v1/settings`: email on, signup on, confirm email on, **Google off**; password rules, URLs and OTP expiry aren't shown there. **Next:** part 2, hosted Auth.
- 2026-12-23 · session 102 · step 14, part 2 done by the user in the dashboard: public `/auth/v1/settings`: email + Google on, signup on, autoconfirm off; the Google redirect carries the client id from `.env.local` and the hosted callback; a fake-token verify link returns to `https://kitabo-web.vercel.app/signup` and `http://localhost:3000`, and sends any other address to the Site URL `https://kitabo-web.vercel.app`; password min 8 with **lowercase, uppercase, digits and symbols** (the user's choice, stricter than the planned letters + digits) and OTP expiry 3600 s, both by the user's word (not visible from outside). **Open:** remove the temporary localhost redirect after part 5. **Next:** part 3, the account migration (1 user, still on its `.invalid` address).
- 2026-12-23 · session 102 · step 14, part 3 done (the user said yes): one admin call moved the only Frankfurt user off its `.invalid` address to the user's own email, confirmed; same user id; `auth.users` and the email identity both show the new domain; membership, linked number and phone intact; no mail sent; script deleted. The user kept the stricter password rule, so `supabase/config.jsonc`, ADR-0023 and SEC-04 in the threat model now say it too. Then: local stack restarted with the stricter password rule; `pnpm test:api-db` 18 files / 78 passed; two weak passwords (no uppercase or symbol; no symbol) refused with 422 `weak_password`. **Next:** part 4, Vercel Preview.
- 2026-12-23 · session 102 · step 14, part 4 done (the user said yes): `WA_BOT_NUMBER` added to kitabo-api, Preview only (read from Graph); `CONSENT_VERSION` not set on Vercel; Preview `dpl_8WQzW8gTYEoaheFo6mGYzYZEEfBn` (`kitabo-fhs8iuovf`) from the working folder, READY: `/health` 200 `preview` `fra1` (302 without the bypass), `/v1` setup and connect 401 with no sign-in, foreign origin 403, unsigned webhook 401, wrong verify token 403, unsigned drain 401, privacy notice `2026-12-draft-3`, 0 error logs; Meta's alias still on B22's `dpl_8bm7gCaN22XXuQLXTUyxoNE48cAt`. The deploy carries uncommitted code, so its `version` shows `fd81f96`. **Notes:** Graph is reachable from this machine only some of the time (earlier sessions used a VPN); this machine has 8 GB, so don't run the deploy and `test:api-db` together. **For part 6:** move Meta's alias to this Preview and set Vault `kitabo_drain_url` for the test (ask first); `TERMS_URL` and `PRIVACY_URL` on Vercel can go once B22's preview is no longer used. **Next:** part 5, sign-in.
- 2026-12-23 · session 102 · step 14, part 5 done (the user said yes): 1 reset mail, delivered; the user set a new password on a temporary `http://localhost:3000` page (tokens and password never logged); password session → `/v1` transaction read 200 (`amr` `password`), Google session → 200 (`amr` `oauth`); same user id both times; Google linked automatically (identities email + google, still 1 user, 1 membership); all sessions signed out; job failures 3 → 3; page stopped, its files deleted. Next: the user removes the temporary `http://localhost:3000` redirect; then part 6.
- 2026-12-23 · session 102 · step 14, part 6 done (the user said yes): Meta's alias moved from B22's `dpl_8bm7gCaN22XXuQLXTUyxoNE48cAt` to `dpl_8WQzW8gTYEoaheFo6mGYzYZEEfBn` and left there; Vault `kitabo_drain_url` set for the test, `''` again after; disconnect 200, "hi" → signup link, code → buttons, Yes → connected (page status waiting → confirming → connected in 67 s); a pasted MoMo SMS → 1 transaction with proof in the right shop, summary sent 27 s after it arrived and `read`; job failures 3 → 3, drain requests 202, queues empty, 0 error logs; AI USD 0.0012. **15 replies, over the 8 planned:** 5 for the planned steps, 9 because the user answered 5 review questions, 1 for an extra PDF (`not_bookkeeping`, 0 payments; its summary is `delivered`, not `read`). The user reported that no summary came back; Meta's statuses say both arrived. Q52 checked on hosted Auth (facts.md).
- 2026-12-23 · session 102 · after step 14: the user removed the temporary `http://localhost:3000` redirect; a fake-token verify link asking for it now goes to the Site URL, kitabo-web `/signup` still allowed. The extra PDF did have payments, in USD (user's word), so its `not_bookkeeping` reply "found no payments" was wrong: a second Q46 case (facts.md).
- 2026-12-23 · session 103 · step 15 done: all checks rerun and green; SEC statuses, flows §1, threat model, facts (Q20 moot) and context map updated; Result and lessons written. Two unit tests timed out at 5 s when the suites ran side by side (rate limits; the SEC-24 scan); both pass alone (258 ms, 409 ms) and the shard passes with 3 workers.

## Result

Done (backend only). A person makes an account on the web (email + password with a confirmation mail, or Google), sets up the shop there, and connects one WhatsApp number with a code from that phone plus a Yes naming the masked email and the shop. The bot never creates accounts: an unknown number gets one signup link per 24 hours, its message is dropped, and its rows are purged after 7 days. Admin routes have their guard (TOTP, admin role, 8 hours) and a grant script. Live on the Preview and Frankfurt (31 migrations). There are no web screens yet (F04, F13).

**Acceptance criteria:** all ten are met, by api-db, pgTAP and e2e tests, breaks (a)–(f), and the live run (s102). Two limits: the 7-day purge is proven by pgTAP only (it had not run on Frankfurt at s102), and the admin guard has no route to protect until B28.

**Security controls:** SEC-19 done. In progress, with the rest owned elsewhere: SEC-04 (share token B26, CAPTCHA before launch), SEC-10 (B26, B29, F12 mount the guard), SEC-14 (Sentry/PostHog B30), SEC-41 (B28 mounts the guard). SEC-09 is still todo and is all F04's. **SEC-21 is not met:** hosted Auth's sign-up still shows whether an email has an account (Q52).

**Follow-ups:**
- **Cleanup migration (its own small change, ask first):** drop 10 unused function pairs (`public` + `private`): `wa_onboarding_{greet,start,agree,decline,reask,name,wallets,bank,auth_user}` and `wa_inbound_parked`; keep `wa_onboarding_get` and `wa_onboarding_activate`, which are in use. Rename `private.wa_onboarding` to fit its new role. pgTAP files that call the old functions change with it.
- **Before outside sign-ups:** a domain, custom SMTP and publishing the Google app (Q51, L5); CAPTCHA and the sign-up leak (Q52, F04/L1).
- **"Delete my data":** the privacy notice promises a person, but nothing passes the request on and there is no contact address (L4, B29).
- **Dollar PDFs** are answered "no payments found" (Q46).
- `rateLimitIp` is tested but mounted nowhere; B26's share page is its first likely user, otherwise delete it.
- `TERMS_URL` and `PRIVACY_URL` on Vercel are read by nothing now that Meta's alias is on this Preview.

## What we learned

- Probe the auth provider before designing on it: the Q23 probe (V108) ended ADR-0005 before any sign-in code shipped.
- "Obfuscated" in Supabase's docs is not the same as indistinguishable: the empty `identities` list gives a known email away (Q52).
- Disconnecting a number has to reach work already in flight: a queued reply went to the disconnected number until the end-to-end test caught it (s100).
- A live test costs more messages than its script: real answers to review questions took it from 8 planned replies to 15.
- Heavy suites side by side give false timeouts on this machine (8 GB). Two halves of one suite are fine; pgTAP and the api-db suite share a database, so never together.

## Next session

"Plan B24 (Monday summary job) on a new branch `b24-monday-summary` from `main`. First check that the B23 PR from `b23-auth-otp` is merged. Load the B24 row of the context map and Q6; write no code before the plan is approved."

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

plan approved (s84); Q23 leak (V108, s85); re-planned after link probe V111 + ADR-0022, approved (s86); steps 1–6 (s87): V112, `pnpm db:test` 36 / 1,197 PASS (clean local reset), `test:api-db` 14 / 88, `pnpm test` 110 / 1,724, lint + typecheck 0; steps 7–11 (s88): e2e 3 passed (with log capture), admin TOTP api-db 2 passed, `pnpm test` 112 / 1,749, `pnpm db:test` 37 / 1,206, `test:api-db` 16 / 93, api build 0, docker `/health` 200, breaks (a)–(f) FAIL → PASS; Frankfurt push 100001–2 (s89); re-planned for ADR-0023, approved (s90); steps 1–3 (s91): V120–V121, local Auth signup + email + Google on, `pnpm db:test` 37 / 1,206 PASS, `test:api-db` 16 / 93, lint + typecheck 0; step 4 (s92): clean `db:reset` from zero, `pnpm db:test` 37 / 1,256 PASS (`114` new, 93); step 5 (s93): lint + typecheck 0, `pnpm test` 111 / 1,748, `test:api-db` 14 / 68, removed-names grep 0; step 6 (s94): unit 113 / 1,774, `test:api-db` 15 / 72, api build 0, break FAIL → PASS; step 7 (s95): unit 115 / 1,797, `test:api-db` 16 / 78, lint + typecheck + api build 0, 2 breaks FAIL → PASS; step 8 (s96): unit 116 / 1,813, `test:api-db` 17 / 83, lint + typecheck + api build 0, 4 breaks FAIL → PASS; step 9 (s97): unit 117 / 1,765, `test:api-db` 17 / 76, lint + typecheck + api build 0, 3 breaks FAIL → PASS; step 10 (s98): unit 117 / 1,778, `test:api-db` 17 / 77, lint + typecheck + api build 0, 3 breaks FAIL → PASS; step 11 (s99): unit 117 / 1,789, lint + typecheck + api build 0, 1 break FAIL → PASS, `test:api-db` 17 / 77; step 12 (s100): e2e 1 passed, disconnect fix FAIL → PASS, unit 117 / 1,790, `pnpm db:test` 37 / 1,260, `test:api-db` 18 / 78, lint + typecheck + api build 0; step 13 (s101): lint, typecheck, api build 0; unit 117 / 1,790; clean `db:reset` 0 (31 migrations from zero), `pnpm db:test` 37 / 1,260, `test:api-db` 18 / 78, docker `/health` 200; breaks (a)–(f) FAIL → restore → PASS; step 14 part 1 (s102): Frankfurt push, local = remote (31), advisors INFO + the known Auth WARN; part 2: hosted Auth settings, Google redirect and URL allowlist checked from outside; part 3: account migrated; part 4: Preview `dpl_8WQzW8gTYEoaheFo6mGYzYZEEfBn` READY, guards 401/403; stricter password rule: `test:api-db` 18 / 78; part 5: password and Google sign-in `/v1` 200, same user, 1 mail; part 6: live disconnect → signup link → code + Yes → connected, SMS → 1 transaction in the right shop, 0 new job failures, 15 sends; step 15 (s103): checks rerun green, unit 1,790, `pnpm db:test` 1,260, `test:api-db` 78; committed, PR open (s103)
