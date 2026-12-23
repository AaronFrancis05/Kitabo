# B06 · API foundation (Hono, JWT, scoped DB, logging, limits)

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Start B06 (API foundation: Hono, JWT, scoped DB, logging, limits). Load its context-map row, write plans/B06-…md, and stop for approval before writing code."
**Builds on:** B01 (app/entries/env/guard), B03 + B04 (tables, RLS, `is_member`), B05 (money types) · **Gate:** none (backend) · **Branch:** `b06-api-foundation` (from `b05-domain-money-dates-tax`, stacked)

## Goal

Every later user-facing route gets the same safe pipeline for free. A signed-in owner, staff member, accountant or SACCO viewer calls `apps/api` with their Supabase token. The API checks the token, gives each request an ID, logs without leaking phones or bodies, throttles abuse, sets security headers, checks the role, and reads Postgres as that user, so RLS decides what they see. Money arrives in the browser as an exact string. One real read route (`GET /v1/businesses/:businessId/transactions/:id`) proves the whole chain end to end against local Supabase.

## Out of scope

- OpenAPI (`@hono/zod-openapi`): deferred to the first F-stage routes (user decision, s17). BUILD_PLAN row edited at close-out.
- Per-IP, per-phone and share-token limits: these need the system client before auth exists (B23 Send SMS hook, B26 share page). B06 builds the mechanism and applies it per user and per business.
- Purging old `rate_limits` rows on a schedule: B07 (pg_cron). B06 deletes a key's stale windows inline.
- Any system route (webhook, drain, hooks): B07, B18, B23. B06 only adds `system/env.ts` + `system/db.ts` so the secret key has its one allowed home.
- Web CSP with nonces (SEC-12 web half): F01. B06 sets the API's `default-src 'none'` CSP only.
- Sentry/PostHog scrubbing (SEC-14 second half): B30.

## Decisions

- **Deps: `jose` 6.3.1 + `@supabase/supabase-js` 2.120.0**, exact pins (user, s17). The logger, request IDs, Origin guard and rate-limit middleware are hand-rolled. Headers, CORS and body limit use Hono built-ins if Hono 5.0.2 ships them (checked in step 2; otherwise hand-rolled, no new dep).
- **Rate limits in Postgres, in an infra table** `rate_limits` with no `business_id`, RLS on, **no policies**, reached only through a SECURITY DEFINER function (user, s17). This is the first exception to invariant 1's "every row carries business_id", so it gets **ADR-0015** (written in step 1, before code).
- **New Supabase API keys** (user, s17): `SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_…`) for the per-request user client and `SUPABASE_SECRET_KEY` (`sb_secret_…`), loaded only in `apps/api/src/system/**`. Legacy `anon`/`service_role` keys stop working at the end of 2026 (V60). The SEC-24 guard (lint + `check-service-role.mjs`) learns the new name.
- **JWT: asymmetric only.** `jwtVerify` with `algorithms: ['ES256', 'RS256']`, `issuer: ${SUPABASE_URL}/auth/v1`, `audience: 'authenticated'`, `exp` required. HS256 is rejected, so there is no alg-confusion path. The Frankfurt JWKS serves one ES256 key (V61). The JWKS getter is injected through `AppDeps` so unit tests use a local key set (`createLocalJWKSet`) and never hit the network.
- **Uniform 401.** Missing, malformed, bad-signature, expired, wrong `iss` and wrong `aud` all return the same `{code: "unauthorized", …}`; the reason goes only to the log.
- **Not-a-member is 404, wrong role is 403.** `requireRole` returns 404 when the caller has no membership in `:businessId` (this doesn't reveal that the business exists, ADR-0004 §Verification) and 403 when they're a member without the role.
- **Request ID:** always generated server-side (`crypto.randomUUID()`). An incoming `X-Request-Id` is ignored, so no log injection. Returned in the `X-Request-Id` header and in every error body.
- **Logger:** JSON lines to stdout. An allowlist of fields per event (method, route pattern, status, ms, request_id, user_id). Values pass through `scrub()`: Ugandan phones in any form become `2567XXXXX123`; keys `authorization`, `cookie`, `token`, `body`, `text`, `password`, `share*`, `apikey` are dropped. Raw paths are never logged; only Hono's route pattern (`/v1/businesses/:businessId/…`), so share tokens in paths can't leak.
- **CSRF (SEC-11):** on `POST/PUT/PATCH/DELETE`, return 403 if `Sec-Fetch-Site` is present and not `same-origin`/`same-site`/`none`, or if `Origin` is present and not `WEB_ORIGIN`. A request with neither header is allowed, because auth is a bearer token, not a cookie.
- **Rate-limit keys** are `HMAC-SHA256(RATE_LIMIT_KEY_SECRET, "<scope>:<id>")` hex, so the table stores no raw user, IP or phone. Fixed windows. Defaults live in `src/limits.ts` (config, not env): per user 120/min for reads and 30/min for writes, per business 600/min.
- **Rate-limit failure is fail-closed:** if the RPC errors, return 503 `rate_limit_unavailable`. The request would hit the same database anyway, and failing open would hide a bug.
- **`rate_limit_hit` is granted to `authenticated` only**, not `anon`. Pre-auth limits (IP, phone, share token) come later through the system client. This means an anonymous caller can't bloat the table through PostgREST.
- **Money out of PostgREST** goes through a `::text` cast in the select (`amount_minor_text:amount_minor::text`, V53), then through the contracts `MoneyWire` schema (`{minor: "^-?[0-9]+$", currency}` ↔ `bigint`, ADR-0008 §4). Proved with 9007199254740993.
- **Integration tests get tokens from real local GoTrue** (email + password `signUp` on the local stack, with confirmations off locally) and seed tenants with SQL through `psql` inside the local db container. That needs no secret key in test code and no new dependency. They run as `pnpm test:api-db`, outside `pnpm test`, and are added to CI's `db` job.

## Context

- Invariants touched: **1** (tenant isolation; adds the infra-table exception), **2** (service/secret key home), **3** (money on the wire), **11** (verify before parsing: the JWT), **12** (logger redaction).
- ADRs: 0002 (platform-free app, injected deps), 0004 (JWT + per-request client + `requireRole`), 0008 (wire money); new **0015** (infra tables).
- Doc sections: flo §1; thr TB2; SEC-04, SEC-11, SEC-12 (API CSP half), SEC-13 (API half), SEC-14, SEC-16, SEC-17, SEC-24, SEC-46.
- Facts: V24, V25, V37, V50, V53, **V60, V61** (new), **Q30** (new: local CLI signing keys).
- Area rules: `.claude/rules/api.md`, `.claude/rules/database.md` (step 7 migration).
- Skills and docs, checked at build: hono.dev for Hono 5.0.2 `secureHeaders`, `cors`, `bodyLimit`, `createMiddleware` typing; Supabase MCP `search_docs` for supabase-js 2.120 client options and new API keys; jose 6.3.1 README for `createRemoteJWKSet`/`createLocalJWKSet`/`jwtVerify` errors.
- Code read: `apps/api/src/{app,env,runtime}.ts`, `src/entry/{node,vercel}.ts`, `test/*`, `scripts/check-service-role.mjs`, `eslint.config.js` (SEC-24 rule), `supabase/tests/helpers/{auth,tenants,books}.psql`, the B04 migration `…140002_b04_sources_and_transactions.sql` (transactions columns + RLS select policy).

## Design

- **Principle:** one middleware chain, assembled in `createApp`, with every platform and network edge injected. Each route then declares only its schema, its roles and its query.
- **Data:** migration `2026121417xxxx_b06_rate_limits.sql`:
  - `public.rate_limits(key_hash text check (key_hash ~ '^[0-9a-f]{64}$'), window_start timestamptz, count int not null check (count > 0), primary key (key_hash, window_start))`; RLS enabled, no policies; `revoke all … from anon, authenticated`.
  - `public.rate_limit_hit(p_key_hash text, p_limit int, p_window_s int) returns table (allowed boolean, retry_after_s int)`: SECURITY DEFINER, `set search_path = ''`, owned by the B03 non-login owner role (SEC-29), bounds-checked (`p_limit` 1–10000, `p_window_s` 1–86400). It upserts `count + 1` for `date_bin(window, now(), epoch)`, deletes that key's older windows, and returns `allowed = count <= p_limit`. `grant execute … to authenticated`.
  - pgTAP (`supabase/tests/database/b06_rate_limits.test.sql`): RLS on and zero policies; anon and authenticated can't select, insert, update or delete the table; anon can't execute the function; `search_path` is `''`; the limit is allowed, limit+1 is denied with `retry_after_s > 0`; a window moved back an interval resets; a bad `key_hash` raises.
- **Contracts** (`packages/contracts`): `ErrorResponse {code, message, request_id}`; `MoneyWire` (string ↔ bigint codec); `TransactionSummary {id, business_id, kind, direction, amount: MoneyWire, occurred_at, business_date, status, confidence_bp}`; `TransactionParams {businessId: uuid, id: uuid}`.
- **Flow** (`GET /v1/businesses/:businessId/transactions/:id`):
  1. `requestId` → `logger` (start time) → `secureHeaders` + `cors(WEB_ORIGIN)` → `bodyLimit(1 MB)` → `originGuard` (writes only).
  2. `auth`: parse `Authorization: Bearer`; [network call: JWKS, cached by jose] `jwtVerify`; set `c.var.user = {id, token}`.
  3. Zod-validate params → 400 `invalid_request`.
  4. `userDb(c)`: a fresh `createClient(SUPABASE_URL, PUBLISHABLE_KEY, {global: {headers: {Authorization}}, auth: {persistSession: false, autoRefreshToken: false}})`, never cached.
  5. `rateLimit('read')`: [network call: PostgREST RPC] `rate_limit_hit` for the user key and the business key → 429 + `Retry-After`.
  6. `requireRole(['owner','staff','accountant','sacco_viewer'])` (the roles the transactions select policy allows; confirmed against the B04 migration in step 9): [network call] select own membership row (RLS) → 404 or 403.
  7. [network call] select from transactions with the `::text` cast, `.eq(business_id).eq(id).maybeSingle()` → 404 or 200 `TransactionSummary`.
  8. `onError`: `ApiError` → its code and status; anything else → 500 `internal`, logged with request_id and error class only (no message, which could carry SQL).
- **Invariants:**
  - #1: queries run as the user; RLS is the backstop even if `requireRole` is removed (proved in step 11). `rate_limits` has no `business_id` but is deny-all, and its keys are hashes (ADR-0015).
  - #2: the secret key appears only in `system/env.ts`; lint and the grep guard learn `SUPABASE_SECRET_KEY`; a fixture proves both fire.
  - #3: money leaves Postgres as text and crosses JSON as a string; no `number` on the path.
  - #11: the token is verified before the params are read or any query runs.
  - #12: the logger is allowlist + scrub; a snapshot test plants phones, tokens and bodies.
- **Failure modes:**
  - JWKS fetch fails → 503 `auth_unavailable` (logged), not 401, so an outage isn't mistaken for bad tokens.
  - RPC fails → 503 (fail-closed, above).
  - PostgREST error on the read → 500 `internal`; the body carries no SQL.
  - Nothing here writes data except `rate_limits`, which is idempotent per window. A process dying mid-request leaves at most one extra count.
- **Trade-offs:** a per-request supabase-js client vs raw `fetch` to PostgREST: supabase-js costs one object per request but gives query building and typed errors (user, s17). Postgres limits vs in-memory: one extra RPC per request (~a few ms in-region, fra1 ↔ eu-central-1) buys correct counts across Vercel instances.

## Cost

No AI calls, no WhatsApp sends, no paid services. Real spend for this plan: **$0**. Session cap: $0; anything that would cost money needs the user's yes.

## Steps

- [x] 1. **ADR-0015 + facts.** Write ADR-0015 "Infrastructure tables without business_id" (rate limits; deny-all RLS, definer-only access, hashed keys); index it in `docs/adr/README.md`. (check: links resolve; `grep -c "0015" docs/adr/README.md` ≥ 1)
- [x] 2. **Local signing keys (Q30) + docs check.** `pnpm db:start`, then fetch local `/auth/v1/.well-known/jwks.json`. If it has no keys, add `supabase/config.toml` `[auth] signing_keys_path` with a key from `supabase gen signing-key`, keep the private key git-ignored, and have CI generate it. Confirm the local publishable key format. Read the Hono 5.0.2 middleware docs. Record findings as V-rows; close Q30. (check: local JWKS returns ≥ 1 asymmetric key; a local `signUp` token's header `alg` ≠ HS256)
- [x] 3. **Deps + env.** `pnpm add --filter @kitabo/api jose@6.3.1 @supabase/supabase-js@2.120.0`. `env.ts` adds `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (`^sb_publishable_`), `WEB_ORIGIN`, `RATE_LIMIT_KEY_SECRET` (≥ 32 chars). `system/env.ts` loads `SUPABASE_SECRET_KEY` (`^sb_secret_`); `system/db.ts` builds the system client (unused until B07). Update `.env.example`, the lint rule, `check-service-role.mjs` needles and their fixtures. (check: env tests pass; the guard fixture with `SUPABASE_SECRET_KEY` outside `system/` → lint and grep exit 1; `pnpm audit --prod` clean)
- [x] 4. **Errors + request IDs (SEC-16).** `src/errors.ts` (`ApiError`, codes), `src/middleware/request-id.ts`, `onError`/`notFound` emit `ErrorResponse`; `ErrorResponse` in contracts. (check: a test throwing `new Error("select * from secret")` → 500 body is `{code:"internal",…}` with no SQL and a request_id that matches the header)
- [x] 5. **Redacting logger (SEC-14).** `src/log.ts` (`scrub`, `maskPhone`, `createLogger(sink)`) + access-log middleware. The sink is injected (stdout in entries, an array in tests). (check: snapshot test plants `+256772123456`, `0772123456`, `256772123456`, a JWT, an `Authorization` header, a message body and a share path → output contains none of them, and contains `2567XXXXX456`)
- [x] 6. **Headers, CORS, body limit, Origin guard (SEC-46, SEC-11, SEC-12 API half).** HSTS, `nosniff`, minimal `Permissions-Policy`, CSP `default-src 'none'; frame-ancestors 'none'`, CORS only for `WEB_ORIGIN`, 1 MB body limit, `originGuard` on writes. (check: header test on `/health`; a cross-origin POST with `Origin: https://evil.example` → 403; `Sec-Fetch-Site: cross-site` → 403; same-origin POST passes; a 2 MB body → 413)
- [x] 7. **Rate-limit migration + pgTAP (SEC-04 DB half).** The migration and test file from Design. (check: `pnpm db:test` PASS with the new file; Supabase security advisors still `[]` locally if available, otherwise noted)
- [x] 8. **Auth middleware (invariant 11).** `src/middleware/auth.ts` with an injected `JwksGetter`. Unit tests use a local ES256 key pair. (check: valid → 200; missing, malformed, bad signature, expired, wrong `iss`, wrong `aud` and an HS256 token → identical 401 bodies; a JWKS network error → 503)
- [x] 9. **User DB, `requireRole`, rate-limit middleware (SEC-17, SEC-04 API half).** `src/db.ts` (per-request client), `src/middleware/require-role.ts`, `src/middleware/rate-limit.ts`, `src/limits.ts`. Unit tests use a fake `UserDb`. (check: non-member → 404, member with the wrong role → 403; limit → allowed, limit+1 → 429 + `Retry-After`; RPC error → 503; two requests get two distinct client instances)
- [x] 10. **Proof route + money wire + integration tests.** `MoneyWire`, `TransactionSummary`, the route in `src/routes/transactions.ts`. `apps/api/test/db/*.test.ts` + `test/db/seed.sql` + `pnpm test:api-db`. CI `db` job runs it after `db:test`. (check: `pnpm test:api-db` PASS: owner A gets 200 with `amount.minor === "9007199254740993"`; A reading B's transaction id under A's business → 404; A on B's `businessId` path → 404; a garbage token → 401; request 121 in a minute → 429)
- [x] 11. **Break to prove.** (a) Drop the `audience` option → the wrong-aud test fails. (b) Remove `scrub` from the sink → the log snapshot fails. (c) Remove `originGuard` → the cross-origin test fails. (d) Positive proof: comment out `requireRole` on the route → the cross-tenant integration test **still** 404s (the RLS backstop, SEC-13 API half). Restore each one. (check: each is FAIL → PASS, with counts recorded)
- [x] 12. **Full checks.** `pnpm lint && pnpm typecheck && pnpm test`, `pnpm db:test`, `pnpm test:api-db`, `node scripts/check-service-role.mjs`, Docker build of the api image. (check: all exit 0, summary lines recorded)
- [x] 13. **Close-out.** Update the threat-model statuses (SEC-04, 11, 13, 14, 16, 17, 24, 46), the BUILD_PLAN B06 row (OpenAPI → deferred), the context-map row, the plan's Result. Propose (and ask before saving) edits: CLAUDE.md invariant 1 + 2 wording (infra tables; "secret key"), `api.md` lines, `database.md` line. (check: `wc -l` budgets hold)

## Files

- Create:
  - `docs/adr/0015-infra-tables-without-business-id.md`
  - `apps/api/src/{errors,log,db,limits}.ts`
  - `apps/api/src/middleware/{request-id,access-log,origin-guard,auth,require-role,rate-limit}.ts`
  - `apps/api/src/routes/transactions.ts`
  - `apps/api/src/system/{env,db}.ts`
  - `apps/api/test/{errors,log,headers,auth,require-role,rate-limit}.test.ts`
  - `apps/api/test/db/{transactions.test.ts,seed.sql,helpers.ts}`
  - `packages/contracts/src/{error,money,transactions}.ts` + tests
  - `supabase/migrations/2026121417xxxx_b06_rate_limits.sql`
  - `supabase/tests/database/b06_rate_limits.test.sql`
  - possibly `supabase/config.toml` (step 2)
- Change: `apps/api/src/{app,env}.ts`, `src/entry/{node,vercel}.ts`, `apps/api/package.json`, `apps/api/test/helpers.ts`, `packages/contracts/src/index.ts`, `.env.example`, `eslint.config.js` + its fixture, `scripts/check-service-role.mjs` + its fixture/test, `.github/workflows/ci.yml` (`db` job), root `package.json` (`test:api-db`), `.gitignore` (signing key), `docs/adr/README.md`, `docs/facts.md`, `docs/security/threat-model.md`, `docs/BUILD_PLAN.md`, `docs/context-map.md`, `memory.md`, `docs/history/sessions.md`.

## Acceptance criteria

- WHEN a request carries no token, or an invalid, expired, wrong-issuer, wrong-audience or HS256-signed one, KITABO SHALL return 401 `{code, message, request_id}` and run no query.
- WHEN a member of business A asks for a transaction of business B, by either id, KITABO SHALL return 404.
- WHEN a member lacks the role a route needs, KITABO SHALL return 403; a non-member gets 404.
- WHEN a transaction's `amount_minor` is 9007199254740993, KITABO SHALL return `"minor": "9007199254740993"`.
- WHEN a user exceeds a limit within its window, KITABO SHALL return 429 with `Retry-After`, and allow again in the next window.
- WHEN a write request comes from another origin, KITABO SHALL return 403.
- WHEN anything is logged, KITABO SHALL emit no raw phone, token, auth header, message body or raw path.
- WHEN any error occurs, KITABO SHALL return no stack trace or SQL, and the body's `request_id` SHALL equal the `X-Request-Id` header.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → exit 0 (new unit files counted).
- `pnpm db:start && pnpm db:test` → PASS, 19 files (592 + new rate-limit tests).
- `pnpm test:api-db` → PASS (local Supabase running).
- `node scripts/check-service-role.mjs` → exit 0; with a fixture breach → exit 1.
- `docker build -f infra/docker/api.Dockerfile .` → success (the Node entry still boots with the new env).
- **Proves an invariant by breaking it:** step 11 (a)–(c) FAIL → PASS; (d) shows RLS alone still isolates tenants.

## Risks and open questions

- **Q30:** does local Supabase CLI 3.6.0 issue asymmetric tokens by default? If not, step 2 adds `signing_keys_path`. If the CLI can't do it at all, integration tests would need a CLI upgrade, and I'll ask before doing that.
- **The user must create new API keys** on the Frankfurt project (Settings → API Keys) and set `SUPABASE_PUBLISHABLE_KEY` / `SUPABASE_SECRET_KEY` / `WEB_ORIGIN` / `RATE_LIMIT_KEY_SECRET` in `.env.local` and Vercel before a preview deploy. Local tests don't need them.
- Applying the rate-limit migration to Frankfurt counts as a schema change. It's a new, empty table, but I'll still ask before `db push`.
- Vercel preview with the new env isn't required for "done". If done, it's evidence only.
- Hono 5.0.2's built-in middleware API is not yet checked against docs (step 2). A mismatch means hand-rolled code, not a new dep.

## Progress

- 2026-12-14 · session 17 · plan written (review). Decisions taken via the question panel. No code.
- 2026-12-14 · session 17 · approved by the user: build in a fresh session.
- 2026-12-14 · session 18 · approved; building on `b06-api-foundation`. Steps 1–13 ticked. Deviations, each tighter than the plan and reported to the user: (a) `rate_limits` lives in the unexposed `private` schema, with a `private` definer function and a SECURITY INVOKER `public.rate_limit_hit` wrapper, because SEC-25 forbids a public table without policies or business_id, and SEC-29/V55 forbid definer functions in `public`; (b) Origin guard: a present `Origin` decides (it must equal WEB_ORIGIN), and `Sec-Fetch-Site` decides only when Origin is absent, because the web app is cross-site to the API; (c) the per-business limit runs after `requireRole`, so strangers can't spend a business's budget; (d) the route's roles are owner/staff/accountant (the B04 select policy excludes sacco_viewer); (e) system tests live in `apps/api/test/system/`, which lint lets import system code, and the grep guard allows `tooling/lint-fixtures/`.

## Result

Every `/v1` route now gets: server request ID → redacting access log → security headers + CORS (WEB_ORIGIN only) → 1 MB body limit → Origin guard on writes → ES256/RS256 JWT check (one 401 body; JWKS failure → 503) → params (400) → per-request supabase-js client as the user → per-user limit → `requireRole` (404 non-member, 403 wrong role) → per-business limit → query under RLS. `GET /v1/businesses/:businessId/transactions/:id` proves it end to end, with money as `"9007199254740993"`.

Evidence (session 18, all local):
- `pnpm lint` exit 0; `pnpm typecheck` exit 0; `pnpm test` 24 files / 312 passed.
- `pnpm db:test` Files=19, Tests=612, Result: PASS (592 + 20 in `030_rate_limits.test.sql`).
- `pnpm test:api-db` 1 file / 8 passed (local GoTrue tokens, PostgREST, RLS; request 121 → 429).
- `node scripts/check-service-role.mjs` exit 0 (210 files); planted secret-key name → lint exit 1, grep exit 1.
- `docker build -f infra/docker/api.Dockerfile` OK; container exits 1 with no env; with placeholders `/health` 200 + CSP + X-Request-Id, access log line allowlisted.
- `pnpm audit --prod`: no known vulnerabilities.
- Breaks: (a) no `audience` → 1 FAIL → PASS; (b) no `scrub` → 1 FAIL → PASS; (c) no `originGuard` → 3 FAIL → PASS; (d) no `requireRole` → both cross-tenant tests still 404 (RLS backstop), only the sacco_viewer 403 became 404 → restored 8/8.

- Vercel preview (s18, after the user set the env and approved the deploy): first deploy failed type-check (`Response.status`, fixed with a structural read in access-log); second built but crashed on load (V64: workspace `.ts` not shipped). User chose esbuild bundling: `esbuild` 0.28.2 devDep, `apps/api/scripts/bundle-vercel.mjs`, `bundle/vercel.d.ts` (committed; `.js` ignored), `vercel.json` `buildCommand`. Deploy `kitabo-b1oco3hax` (dpl_FZhYthfKvBydQ8Pm9GPUtpbtrdwF): `/health` 200 `region: fra1` with CSP, HSTS, X-Request-Id; `/v1/businesses/<uuid>/transactions/<uuid>` no token → 401 `{code, message, request_id}`. Afterwards lint 0, typecheck 0, `pnpm test` 24 / 312.

- Shipped (s18, user asked): commit `e0e3037`, branches b05 + b06 pushed, draft PR #7 (base `b05-domain-money-dates-tax`); CI check, db, docker pass; gitleaks flagged 2 fake test values (fixed + `.gitleaksignore`). `db push --remote` applied `20261214170001_b06_rate_limits` to Frankfurt; `migration list --remote` local = remote; advisors: security INFO `rls_enabled_no_policy` on `private.rate_limits` (intended, ADR-0015), performance INFO `unused_index` only.

Not done here: no signed-in request against the preview (Frankfurt lacks the rate-limit migration); production lacks `KITABO_ENV` (it would boot as misconfigured); nothing committed.

## What we learned

- Local Supabase CLI 3.6.0 already signs with ES256 and exposes `sb_publishable_`/`sb_secret_` keys (V62), so integration tests need no secret key and no config change.
- Hono 5.0.2 ships `secureHeaders`, `cors`, `bodyLimit`, and `routePath(c, -1)` from `hono/route` gives the matched pattern for logs (V63).
- An infra table belongs in `private`, not `public`: the SEC-25 guard and the SEC-29 "no definer in public" test forced the invoker-wrapper pattern, which is tighter than the plan.
- A web app on another origin is `Sec-Fetch-Site: cross-site`; CSRF checks must trust a matching `Origin` first.
- A per-business limit placed before the role check is a DoS lever for strangers; place it after.
- In plpgsql with `search_path = ''`, `least`/`greatest` are SQL constructs and can't be schema-qualified.
- Vercel's Hono builder compiles only the app's own `.ts`; a runtime import of a workspace package needs a bundle (V64).
- The SEC-24 grep also scans tests, so test strings naming keys or the role must be built from pieces.

## Next session

```
Start B07 (job system: pgmq, pg_cron drain, DLQ). Load its context-map row, write plans/B07-…md, and stop for approval before writing code.
```

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

lint + typecheck 0; `pnpm test` 24 files / 312; `pnpm db:test` 19 files / 612 PASS; `pnpm test:api-db` 8/8; 4 breaks FAIL→PASS (RLS backstop holds); docker `/health` 200; Vercel preview kitabo-b1oco3hax `/health` 200 fra1, `/v1` 401 (s18); not pushed, migration not on Frankfurt
