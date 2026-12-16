# B19 · Onboarding state machine + consent

Status: review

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

## Decisions

- **D1 · Reply addressing (Q40), the user's choice "both 1 and 2, implemented carefully":** code sends by **BSUID only** (ADR-0018 unchanged), and every check runs on `MemoryMessenger`. A **dev-only fallback** exists for live tests on the test number: when Meta answers **131030** and the BSUID is in `WA_DEV_RECIPIENTS` (env, `BSUID=E.164` pairs), `MetaCloudMessenger` retries **once** with `to: <phone>`. Guards: a new `APP_ENV` (`local | preview | production`, **default `production`**); boot fails if `WA_DEV_RECIPIENTS` is set while `APP_ENV=production`; the phone lives only in `.env.local` / the Vercel preview env, never in the database, a job payload or a log (the log line carries the mask and `dev_fallback: true`); any other error code or an unlisted BSUID gets no retry. Removed once Q40 is answered (Risks).
- **D2 · `MessengerError` keeps Meta's detail (Q40):** add `details` from `error.error_data.details` (and `error.message` when no details), cut to 300 characters with digit runs of 7 or more masked, so 131030's meaning shows up in logs without leaking a phone. `error_code` on `outbound_messages` stays as is.
- **D3 · Auth user without a phone (Q41), the user's choice, adjusted by the step-1 probe (V91):** Auth refuses a user with no phone and no email, so B19 creates it with **no phone** and a synthetic, undeliverable email `<auth_user_id>@wa.kitabo.invalid` (`email_confirm: true`, `app_metadata: { source: "wa_onboarding" }`). The `auth_user_id` is generated and stored in `wa_onboarding` **before** the call and passed as `id`, so a retry sends the same request and treats **422 `email_exists`** as "already created". No personal data reaches Auth. B23 decides how a phone is attached (Q41, second half).
- **D4 · Reply buttons, the user's choice (V90):** consent = "I agree" / "No thanks"; wallets = "MTN MoMo" / "Airtel Money" / "Both", then "Bank account too?" = "Yes" / "No". Button ids are fixed constants (`ob:agree`, `ob:decline`, `ob:w:mtn`, …), and the handler acts only on an id it knows **for the current state**; typed text that matches a button title (`yes`, `1`, `agree`, case-folded) is accepted too, because some phones and WhatsApp Web users type instead. Anything else re-asks the same question (max 3 times, then a short "reply HELP" note, no loop).
- **D5 · Terms links, the user's choice:** `TERMS_URL` and `PRIVACY_URL` from env (Zod `https://` URLs), consent version from `CONSENT_VERSION` (default `2026-12-draft`). L4 replaces the pages and bumps the version.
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
- [ ] 2. `MessengerError.details` + masking (D2) (check: unit tests for details, message fallback, 300-char cut, 7+ digit mask).
- [ ] 3. `APP_ENV`, `WA_DEV_RECIPIENTS`, `TERMS_URL`, `PRIVACY_URL`, `CONSENT_VERSION` in `env.ts` and `.env.example` (check: env tests; `WA_DEV_RECIPIENTS` + `APP_ENV=production` fails boot; default `APP_ENV` is `production`).
- [ ] 4. Dev fallback in `MetaCloudMessenger` (D1) (check: 131030 + listed → one retry with `to`; unlisted, other code, or fallback absent → no retry; log has mask only).
- [ ] 5. `sendButtons` on `Messenger`, `MemoryMessenger` and `send.ts` (check: V90 limits refused before the call; idempotency as `sendText`).
- [ ] 6. Migration + pgTAP `080_onboarding.test.sql` (check: `pnpm db:test` PASS).
- [ ] 7. `input.ts` + `machine.ts` (pure) + `strings.ts` (en) (check: edge table test covers every flo §8 edge B19 owns; replies ≤ 600 chars; button titles ≤ 20).
- [ ] 8. Store functions in `store.ts` + Auth admin client in `system/auth/admin.ts` (check: `pnpm test:api-db` new cases).
- [ ] 9. `wa.ingest` handler registered; remove it from parking (check: conversation test on local DB + `MemoryMessenger`: new → agree → name → wallets → bank → first_upload; decline path; media before consent parked then swept; job run twice → same rows, same sends).
- [ ] 10. Full checks: lint, typecheck, `pnpm test`, `pnpm db:test`, `pnpm test:api-db`, bundle, docker `/health`.
- [ ] 11. Breaks: (a) drop the `state = expected_state` check → the double-run test fails; (b) let the handler accept a button id from another state → the machine test fails; (c) allow `WA_DEV_RECIPIENTS` in production → the env test fails. Restore each.
- [ ] 12. Live (needs the user's yes): Frankfurt push + advisors; preview with `APP_ENV=preview` and the user's own BSUID→phone in `WA_DEV_RECIPIENTS`; run the onboarding from the user's phone; read the `details` Meta returns for 131030 into V-rows (Q40). Then clear the preview's `WA_DEV_RECIPIENTS`.

## Files

- Create: `apps/api/src/system/whatsapp/onboarding/{input,machine,strings,handler}.ts`; `apps/api/src/system/auth/admin.ts`; `supabase/migrations/20261217100001_b19_onboarding.sql`; `supabase/tests/database/080_onboarding.test.sql`; tests under `apps/api/test/system/whatsapp/onboarding/` and `apps/api/test/system/db/onboarding.test.ts`.
- Change: `apps/api/src/system/whatsapp/{messenger,send,store}.ts`; `apps/api/src/system/env.ts`; `.env.example`; `apps/api/src/system/jobs/registry.ts` (+ `drain.ts` comment); `docs/security/threat-model.md` (SEC-03, SEC-26, SEC-48 status); `docs/architecture/flows.md` §8 (the `wallets_bank` sub-step and the username-only note); `docs/facts.md` (Q41, Q40 answers).

## Acceptance criteria

- WHEN an unknown sender with a phone writes anything, KITABO SHALL reply with the greeting, the two links and "I agree" / "No thanks" buttons, and process nothing else.
- WHEN the sender taps "I agree", KITABO SHALL create exactly one Auth user, profile, business, owner membership and 4 consents, even if the job runs twice.
- WHEN the sender taps "No thanks", KITABO SHALL keep only the contact's hash, mask and the decline, and drop every stored message body from them.
- WHEN media arrives before consent, KITABO SHALL park it and drop it after 24 hours unread (SEC-03).
- WHEN the onboarding finishes the wallet step, KITABO SHALL have one cash account plus one account per chosen wallet, and ask for the first statement.
- WHEN a payload carries a `business_id`, KITABO SHALL ignore it (SEC-26).
- WHEN `APP_ENV` is `production`, KITABO SHALL refuse to boot if `WA_DEV_RECIPIENTS` is set, and SHALL never send by phone.
- WHEN Meta refuses a send, KITABO SHALL log its `error_data.details` with any phone masked.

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

## Result

## What we learned

## Next session

"Build B19 from plans/B19-onboarding-consent.md, starting at step 2 (MessengerError.details). Branch b19-onboarding-consent from main."
