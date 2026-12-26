---
paths:
  - "supabase/**"
---

# Database rules (supabase/)

Specs: domain.md §15 (ERD) and §16 (invariants become constraints), and threat-model TB5. Decision: ADR-0004.

## Every table
- It has `business_id`, RLS enabled, and policies through `is_member(business_id, roles[])` (SEC-13).
- Exception: an infra table with no `business_id` (rate limits, ADR-0015) or a WhatsApp system table (ADR-0018: may hold a raw BSUID; `business_id` is set only by B19's link) goes in `private` with deny-all RLS, reached by a definer function in `private` plus a SECURITY INVOKER wrapper in `public` if the API calls it (ADR-0015).
- It has pgTAP tests for owner, staff, accountant and sacco_viewer × read, insert, update and delete × own and other tenant. A CI check fails if any `public` table lacks RLS, and Supabase advisors must be clean (SEC-25).
- Reuse `tests.seed_two_tenants()` and `tests.matrix()` from `tests/helpers/tenants.psql` for that matrix; for books rows, `tests.seed_books()` and `tests.new_txn()` from `helpers/books.psql`.
- Child rows reference parents by `(business_id, <parent>_id)`, and parents carry `unique (business_id, id)`, so even the service role can't point across tenants (B04).
- Tests force deferred constraint triggers with `set constraints all immediate` and always end with `set constraints all deferred`: the mode outlives a passing statement (B04).
- Index every foreign key before `db push` (advisor lint 0001).
- Advisors run only on the hosted project (V56): run MCP `get_advisors` after every `db push`.
- Money is `amount_minor bigint` with a `currency char(3)`, never `numeric` or float (ADR-0008). Timestamps are `timestamptz` in UTC.
- The domain invariants in domain.md §16 become CHECKs, unique or partial indexes, or deferred constraint triggers. Read the generated SQL to confirm they are there.

## Functions and grants
- SECURITY DEFINER functions set `search_path = ''`, use fully qualified names, are owned by a non-login role, and get `EXECUTE` only where needed (SEC-29, V26).
- They live in the unexposed `private` schema, owned by `kitabo_definer` (nologin, bypassrls). Set `EXECUTE` grants **before** `alter … owner`; `RETURNING` needs `SELECT` on the returned columns, and `INSERT … ON CONFLICT (cols)` needs `SELECT` on those columns (V55, V57, B20 s57).
- They read the user with `private.jwt_sub()`/`private.jwt_role()`, never `auth.*`: `kitabo_definer` has no USAGE on `auth`.
- Revoke the default `EXECUTE` on functions from `anon`, `authenticated` and `public` (V27).
- `audit_log`: `REVOKE UPDATE, DELETE` from every role. Inserts go only through a SECURITY DEFINER function (SEC-27).

## Migrations
- Migrations are committed and never edited once applied. A change is a new migration.
- Ask before any migration that changes or drops data that exists, and before any change to the hosted database (push or reset). `pnpm db:reset` is local and needs no asking.

## Queues and cron
- Background work goes on pgmq queues. Handlers are idempotent by a natural key, because a handler that outlives its visibility timeout runs twice (ADR-0003, V23).
- pgmq functions are SECURITY INVOKER: `kitabo_definer` gets USAGE on schema `pgmq` plus table rights. API roles get nothing on `pgmq` and reach queues only through the `public.job_*` wrappers, granted to `service_role` (V66).
- pg_cron calls the signed drain. Keep at most 8 concurrent jobs of up to 10 minutes each (V18).

## Gotchas
- transactions: `external_ref`, `direction` and `ref_leg` are frozen after insert (ADR-0017), so key tests insert rows; merges and transfer links go only through `merge_transaction` / `link_transfer` (B16).
- `least`/`greatest` are SQL constructs: write them unqualified even under `search_path = ''` (`pg_catalog.least` doesn't exist) (B06).
- Supabase Free pauses after 7 days of low activity (V17). The CLI runs only through the pinned `pnpm db:*` scripts (CLAUDE.md → Commands).
- The JWKS endpoint returns **no keys** unless the project uses asymmetric signing keys (V24).
- PostgREST returns `bigint` as a JSON number, so `JSON.parse` loses precision above 2^53. Select money as `::text` (V53).
- Test helpers are `supabase/tests/helpers/*.psql`, pulled in with `\ir ../helpers/<file>.psql`. `pg_prove` runs only `*.sql`, and `test db <path>` mounts only that path, so `db:test` runs the whole tree.
- `supabase link` pins local images to the remote's versions in `supabase/.temp/*-version`. If `start` can't pull one (as happened with PostgREST v17.1), move that file aside.
- A new worktree has no `supabase/.temp/*-version` files (git-ignored), so `db:start` pulls newer images and hangs. Copy only those files from the main checkout first, not the project link (B25).
- Windows can reserve ports 5432x after a restart (`netsh int ipv4 show excludedportrange protocol=tcp`). The containers then look healthy but publish no ports, and tests get ECONNREFUSED. Change every 5432x to 5532x in `supabase/config.jsonc`, then `db:stop` and `db:start`; tests follow `supabase status`. Undo the edit before committing (s209).
- Never run `db:reset` beside `test:web` on this laptop: the disk stalls, the reset times out and leaves an empty database, and browser tests time out (s209).
