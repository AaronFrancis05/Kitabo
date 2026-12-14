# ADR-0004: The API queries the database as the signed-in user (JWT + RLS)

- **Status:** accepted (Gate A, 2026-12-14)
- **Date:** 2026-12-12
- **Feature(s):** B03, B04, B06 (built); every API feature uses it
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- Tenant isolation must hold even when API code has a bug (SEC-13). The browser never queries Postgres (CLAUDE.md).
- Facts ([facts.md](../facts.md) → Verified facts):
  - Supabase publishes a JWKS at `<project>/auth/v1/.well-known/jwks.json`, but it returns no keys unless the project uses **asymmetric** JWT signing keys. Supabase's guide verifies tokens with `jose` (`createRemoteJWKSet` + `jwtVerify`).
  - A `supabase-js` client created with `global.headers.Authorization` set to the user's token runs every query as that user, so RLS applies.
  - Postgres functions run as **SECURITY INVOKER** by default, and Supabase calls that best practice. A SECURITY DEFINER function must set `search_path`.
  - Supabase grants `EXECUTE` on new functions in `public` to `anon` and `authenticated` by default. It is removed with `alter default privileges … revoke execute`.

## Decision
1. **Verify the access token in the API, on every request:**
   - check the signature against the project's JWKS (cached by `jose`);
   - check `iss`, `aud = authenticated` and `exp`;
   - otherwise return 401.
   - The project uses asymmetric signing keys. B06 checks that the JWKS endpoint returns at least one key.
2. **Create a fresh per-request client** with the publishable key and `Authorization: Bearer <user token>`. PostgREST runs as `authenticated` with the token's claims, so RLS decides what is visible. A client is never cached or shared across requests.
3. **Atomic multi-row writes go through Postgres functions declared SECURITY INVOKER.** Examples: answering a review item writes the transaction plus `audit_log`; creating a share link writes the consent plus the link. RLS still applies inside them.
4. **SECURITY DEFINER is only for the small helpers that need it:**
   - `is_member(business_id, roles[])` and the `audit_log` insert;
   - each one sets `search_path = ''`, uses fully qualified names and is owned by a non-login role (SEC-29).
   - A migration runs `alter default privileges in schema public revoke execute on functions from public, anon, authenticated`. Execution is then granted per function.
5. **Views must not bypass RLS.** Supabase's advisor flags security-definer views (lint `0010_security_definer_view`), and advisors must be clean (SEC-25).
6. **System paths** (webhook, worker, hooks) are the only code that uses the service-role key. They live under `apps/api/src/system/**`, enforced by lint (SEC-24). They take `business_id` only from verified identity or the job row (SEC-26).
7. **Role checks also run in API handlers** (`requireRole`, SEC-17). They are defence in depth; RLS stays the backstop.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Per-request `supabase-js` with the user's token, plus SECURITY INVOKER functions (chosen)** | The token *is* the database credential: a bug can't widen access past RLS; HTTP, so no connection pool to manage on serverless; verified pattern | Multi-statement work has to move into SQL functions; PostgREST's query shapes limit complex reports (handled by SQL functions) |
| B. Direct Postgres connection with `SET LOCAL ROLE authenticated` and `request.jwt.claims` per transaction | Full SQL and real transactions in TypeScript | Every path must remember to switch role, and one that forgets runs with the connection's own rights; connection pooling on serverless needs care |
| C. Service role everywhere, with `where business_id = …` in code | Simplest queries | One missed filter leaks another tenant's data; breaks CLAUDE.md |
| D. Browser queries PostgREST directly | Least code | Breaks the "browser never queries Postgres" boundary |

## Consequences
- **Good:**
  - RLS is the single source of truth for who sees what.
  - pgTAP tests for the 4 roles prove it at the database level.
- **Bad / accepted risks:**
  - Report queries are written as SQL functions, not built in TypeScript.
  - The API makes one more HTTP hop to PostgREST.
  - `bigint` amounts must cross PostgREST and JSON without passing through a JS `number` ([ADR-0008](0008-integer-money-minor-units.md)). B04/B06 pick the mechanism and test it.
- **Revisit if:** report queries can't be expressed as SQL functions at acceptable speed (L2). Option B would then be added for read-only reporting, in a new ADR with its own pgTAP proof.

## Verification
- **B03/B04:** pgTAP for 4 roles × select, insert, update and delete × own tenant and other tenant. Advisors are clean. Every SECURITY DEFINER function has `search_path=''`, checked by a SQL query.
- **B06:**
  - an invalid, expired or wrong-audience token gets 401;
  - a valid token for tenant A reading tenant B's transaction id gets an empty result (not 403, which would reveal the row exists);
  - lint fails when the service-role key is imported outside `system/**`.
