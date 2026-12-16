# ADR-0015: Infrastructure tables without business_id

- **Status:** accepted 2026-12-14
- **Date:** 2026-12-14
- **Feature(s):** B06 (first use: `rate_limits`); later B07, B23, B26 may add rows through the same pattern
- **Deciders:** user + Claude session 17 (decision), session 18 (recorded)

## Context
Invariant 1 says every row carries `business_id` and RLS is on every table ([CLAUDE.md](../../CLAUDE.md), [ADR-0004](0004-user-scoped-db-access-jwt-rls.md)). Some state is not tenant data at all: a rate-limit counter belongs to a user, a business, an IP, a phone or a share token, and some of those (IP, phone, share token) exist before anyone is signed in or a business is known. Giving such rows a `business_id` would be a lie, or would leave it null.

Rate limits must be counted across Vercel instances, so in-memory counters are wrong ([ADR-0002](0002-hono-api-vercel-now-docker-later.md)), and a hosted KV store would be a new service (CLAUDE.md "ask before adding a service"). Postgres is already there, in-region (V24, V25). The user chose a Postgres table in session 17 ([B06 plan](../../plans/B06-api-foundation.md), Decisions).

## Decision
An **infrastructure table** may omit `business_id` if, and only if, all of these hold:
1. It lives in the unexposed `private` schema, so PostgREST can't reach it, and the SEC-25 guard on `public` doesn't have to bend. RLS is enabled with **no policies** (deny-all), and `anon`/`authenticated`/`service_role` have all table privileges revoked.
2. It is reached only through a `SECURITY DEFINER` function in `private` with `set search_path = ''`, owned by `kitabo_definer` (SEC-29, V55), with bounds-checked arguments. If the Data API must call it, a `SECURITY INVOKER` wrapper in `public` forwards to it. `execute` is granted to the narrowest role that needs it.
3. It stores **no raw personal identifier**: keys are `HMAC-SHA256(secret, "<scope>:<id>")` hex, checked by a `^[0-9a-f]{64}$` constraint.
4. Its rows are disposable (losing them changes no books, tax figure or audit trail), and stale rows are purged inline or by a job.
5. A pgTAP test proves 1–3, and the table is listed below.

| Table | Function | Granted to | Feature |
|---|---|---|---|
| `private.rate_limits` | `private.rate_limit_hit(key_hash, limit, window_s)`, via invoker wrapper `public.rate_limit_hit` | `authenticated` | B06 |

A second class, **system identity and audit tables** (WhatsApp messaging), is not disposable and may hold a raw BSUID: see [ADR-0018](0018-whatsapp-identity-bsuid.md), which lists those tables.

## Options considered
| Option | For | Against |
|---|---|---|
| A (chosen) Infra table, deny-all RLS, definer function, hashed keys | No new service; correct across instances; nothing readable through PostgREST; no raw PII stored | First exception to invariant 1, so it needs this ADR and a pgTAP proof; one RPC per request |
| B Give `rate_limits` a `business_id` + member policies | No exception to invariant 1 | Pre-auth keys (IP, phone, share token) have no business; members could read or reset their own counters |
| C In-memory counters | Zero latency | Wrong on serverless (each instance counts alone); lost on cold start |
| D Hosted KV (Upstash, Vercel KV) | Built for this | New service and account; another data processor; a cost line |

## Consequences
- Good: one pattern for every non-tenant counter or nonce; tenants can't see or touch it; no new dependency.
- Bad / accepted risks: an `authenticated` caller can call `rate_limit_hit` directly through PostgREST and burn their own budget (harmless: it only throttles them). They can't target another user's or business's key, because keys are HMACs under a server-only secret. One extra round trip per request (a few ms in-region).
- What would make us revisit this: rate-limit RPC latency over ~20 ms p95, table bloat that the purge can't keep up with, or a need for limits before the database is reachable.

## Verification
- `supabase/tests/database/030_rate_limits.test.sql` (20 tests): RLS on, zero policies, no table access for `anon`/`authenticated`/`service_role`, not in `public`, `anon` can't execute, `search_path = ''`, limit/limit+1/next window, bad arguments raise.
- Security advisors stay `[]` after the migration is pushed (advisors run only on the hosted project, V56).
- CLAUDE.md invariant 1 names this ADR as its one exception.
