---
paths:
  - "apps/api/**"
  - "packages/contracts/**"
---

# API rules (apps/api, packages/contracts)

Specs: flows.md §1–7 and threat-model TB1–TB4 and TB9. Decisions: ADR-0002, ADR-0003, ADR-0004, ADR-0023, ADR-0006.

## Every user-facing handler
1. Verify the Supabase JWT (`jose` `createRemoteJWKSet` + `jwtVerify`, V24).
2. Validate the input with the Zod schema from `packages/contracts`.
3. Query with a client that carries the caller's token, so RLS applies (ADR-0004, V25). Also check the role with `requireRole`, because the UI hiding a button proves nothing (SEC-17).
- Chain (B06): `auth` on `/v1/*` → params → `userDb` → `rateLimitUser` → `requireRole` → `rateLimitBusiness` (after the role check, so strangers can't spend a business's budget). Rate limits live in Postgres (SEC-04, ADR-0015).
- Sensitive actions (Connect, share links, delete, team changes) mount `requireFreshSession()` (SEC-10); admin routes mount `requireAdmin()` (SEC-41). Both go after `auth`.
- `originGuard` on writes (SEC-11): a present `Origin` must equal `WEB_ORIGIN`; `Sec-Fetch-Site` decides only when `Origin` is absent, because the web app is cross-site to the API.
- Errors are `{code, message, request_id}`, with no stack traces or SQL (SEC-16).

## System paths (`apps/api/src/system/**`)
- This is the only place that may read the secret key (`SUPABASE_SECRET_KEY`, formerly service-role) (SEC-24).
- `business_id` comes only from verified identity (phone hash → membership) or the job row, never from a payload or model output (SEC-26).
- Verify before parsing:
  - WhatsApp: HMAC-SHA256 over the **raw** body, constant-time compare (SEC-01).
  - The internal drain: HMAC over `ts.nonce.body`, within ±60 s, with the nonce kept 5 minutes (SEC-36).
  - Supabase hooks: Standard Webhooks (SEC-19, V29).
- The webhook only verifies, stores, enqueues and returns 200 (SEC-06). Slow work runs in the worker.
- `/webhooks/*` skips the global 1 MB limit and sets its own (WhatsApp 4 MB); verify the signature on the raw bytes before any parse (B18).
- Phones go only through `system/whatsapp/identity.ts` (hash + mask); the BSUID is the WhatsApp address, never the phone (ADR-0018).
- Media is fetched by media ID through the Graph API and copied to private storage on arrival (SEC-08).
- A payment callback only queues a verify job. It is paid only after our own authenticated GET status call matches it (SEC-22, V03).

## Contracts and data
- `packages/contracts` (Zod) is the only coupling between web and api. Money crosses JSON as strings (ADR-0008, V37).
- The logger redacts phones and drops message bodies, tokens, auth headers and share paths (SEC-14).

## Platform
- Platform specifics sit behind adapters (`Runtime`, `Queue`, `FileStore`, `Messenger`, `SpeechToText`, `PaymentProvider`, `LLM`), so the VPS move swaps adapters, not handlers.
- Background work goes on pgmq, never Vercel Cron (V01).

## Gotchas
- `waitUntil` promises share the function's timeout and are cancelled with it. Use `getDeadline()` to stop the drain in time (V32).
- Connect links a number only on a Yes from the number that sent the code; the person comes from the code row, never from the message (ADR-0023, SEC-19).
- Vercel runs a Hono app exported as the default export (V31). On Node: `@hono/node-server` (V35).
- Tests: only `apps/api/test/system/` may import system code. The SEC-24 grep scans tests too, so build key names, `sb_secret_` and the role name from pieces. `pnpm test:api-db` runs integration tests against the local stack (kept out of `pnpm test`).
- Imports use `.ts` extensions; tsconfig's `rewriteRelativeImportExtensions` makes Vercel's per-file compile work (V50). Don't remove it.
- `src/entry/**` may import only `src/system/index.ts` (B07 D17); the rest of `system/**` stays behind the lint wall.
- `/internal/jobs/drain` answers 202 and drains through `runtime.waitUntil`, because pg_net waits only 10 s (B07).
- Vercel runs `bundle/vercel.js` (esbuild, `pnpm --filter @kitabo/api build`), because it can't run workspace `.ts` at runtime (V64). A new runtime dependency goes in `apps/api/package.json` `dependencies`, or it gets inlined.
- A new workspace package that `apps/api` imports needs its `package.json` copied in the deps stage of `infra/docker/api.Dockerfile`, or the CI `docker` job fails with `ERR_MODULE_NOT_FOUND` (B08).
- A job type whose handler comes later goes in `PARKABLE` (`jobs/registry.ts`); the drain parks it for 15 min instead of dead-lettering. `admin_alert` never throws, because a throw would loop through the DLQ (B18).
- "Drain off" stops only the timer: every WhatsApp message still runs what waits in `ingest`, `notify` and `extract` (`WEBHOOK_KICK_QUEUES`), so check those queues before a live test (B25).
- A Vercel CLI deploy from a git worktree has no commit id: add `--env GIT_SHA=$(git rev-parse HEAD)`, or `/health` says `dev` (B25).
- PDF text picks its font per run (`reports/pdf.ts`): Literata's `latin` file lacks ŋ and `latin-ext` lacks the basic letters (V242). Fonts are a generated module; change them with `scripts/compile-fonts.mjs`, never by hand (B25).
