# B03 · Schema 1: businesses, profiles, memberships, consents, audit_log + RLS

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Start B03 (schema 1: businesses, memberships, consents, audit_log + RLS). Load its context-map row, write plans/B03-…md, and stop for approval before writing code."
**Builds on:** B02 ([plan](B02-local-supabase-pgtap.md); PR #3 draft, stacked on PR #1) · **Gate:** none (Gate A passed) · **Branch:** `b03-schema-1-rls`, stacked on `b02-local-supabase-pgtap` until PRs #1 and #3 merge, then rebased onto `main`

## Goal

No owner-facing screen yet. When this is done, the database knows **who belongs to which shop and in what role**, and enforces it. An owner, staff member, accountant or SACCO viewer signed in to business A can see only business A's rows, and only the rows their role allows (domain.md §2). Removing a member cuts them off at once. Every consent is a dated record. `audit_log` can be appended to but never edited, even by a buggy API. pgTAP proves all of it for 4 roles × read/insert/update/delete × own and other tenant, and CI runs it on every PR. B04 then adds the money tables on top of the same `is_member()` and the same test fixture.

## Out of scope

- Accounts, sources, transactions, categories, counterparties, rules: **B04**.
- Creating a business and its owner during WhatsApp onboarding (the code that calls this schema): **B19**, as a system path with the service role.
- Phone HMAC and masking (the values put in `profiles.phone_hash`/`phone_masked`): **B18/B19**. B03 stores them; it doesn't compute them.
- JWT verification, `requireRole`, redaction of `before`/`after` in audit entries: **B06** (SEC-14, SEC-17).
- Revoking a removed member's refresh token (the other half of SEC-18): **B23/F12**.
- Ownership transfer: out of v1 (domain.md §2).
- Deleting a business, and what happens to its `audit_log` rows: **B29** (see Risks).
- Generated TypeScript DB types and `packages/contracts` schemas: **B06**, when the first endpoint needs them.

## Decisions

Defaults I picked; each can be changed at approval.

- **`profiles` is in B03**, though the ID doesn't name it, because `memberships.profile_id` needs it. Columns as ERD §15: `id = auth.users.id`, `phone_hash` (unique), `phone_masked`, `locale in ('en','lg')`.
- **Authenticated users can't create businesses, profiles or the first membership.** Onboarding is WhatsApp-only (flows §8), which is a system path (service role, SEC-26). This keeps ADR-0004 §4 intact: SECURITY DEFINER stays limited to `is_member()` and the audit insert. A web sign-up flow would need a new ADR.
- **The business row is created at "I agree", with `name` null** until the `business_name` step. Consents need a `business_id` (invariant 1), and flows §8 writes them before the name exists. B19 fills the name.
- **Roles are a Postgres enum `member_role`** (`owner`, `staff`, `accountant`, `sacco_viewer`), so a typo in a policy fails at migration time, not silently at runtime. Consent kinds are also an enum (`terms`, `privacy`, `ai_processing`, `share_lender`).
- **Exactly one owner per business:** a partial unique index on `memberships(business_id) where role = 'owner'`. The owner's own membership can't be updated or deleted by any authenticated user (no lockout, no second owner).
- **Who sees what** (from domain.md §2):

  | Table | select | insert | update | delete |
  |---|---|---|---|---|
  | businesses | any member | — (system) | owner: `name` only | — (B29, system) |
  | profiles | self; owner sees profiles of its members | — (system) | self: `locale` only | — |
  | memberships | self rows; owner sees all of its business | owner, non-owner roles only | owner: `role` of non-owner rows, never to `owner` | owner, non-owner rows only (SEC-18) |
  | consents | self rows; owner sees all of its business | self, for a business they belong to | self: `revoked_at` only, once (null → now) | — (consents are evidence) |
  | audit_log | owner, accountant | only via `audit_write()` | — (revoked + trigger) | — (revoked + trigger) |

  Updates are limited by **column-level grants** (`grant update (name) …`), so a policy bug can't widen them. `anon` gets nothing on any table.
- **Accountants read `audit_log`** because checking who changed what is their job. Staff and sacco_viewer don't.
- **`audit_log` is protected twice:** `REVOKE UPDATE, DELETE, TRUNCATE` from `anon`, `authenticated`, `service_role` (SEC-27), plus a `BEFORE UPDATE OR DELETE` and a `BEFORE TRUNCATE` trigger that raise, so even the table owner and the service role can't rewrite history by accident.
- **`audit_write(business_id, action, entity, entity_id, before, after)`** is SECURITY DEFINER. It takes `actor_id` from `auth.uid()` (never from an argument) and raises unless the caller `is_member()` of that business in a non-viewer role. System paths call it with a null actor and `actor_kind = 'system'`, through the service role. `before`/`after` arrive already redacted (B06).
- **SECURITY DEFINER functions are owned by a new `NOLOGIN` role `kitabo_definer`** (SEC-29). Whether that role can read `memberships` past RLS without superuser rights is **Q27**, settled by a spike in step 2. If neither option in Q27 works, I stop and ask; I won't fall back to `postgres` ownership silently.
- **(s13, from V55) Both definer functions live in a `private` schema**, not `public`. Supabase says definer functions must never sit in an exposed schema, because PostgREST would publish them as RPCs. `authenticated` gets `USAGE` on `private` plus `EXECUTE` on the two functions, because policies and SECURITY INVOKER functions run as the user. PostgREST doesn't expose `private`, so neither function can be called over HTTP. This changes where the functions live, not ADR-0004 §4, which names the functions but no schema.
- **Policies call `(select auth.uid())`**, not `auth.uid()`, so Postgres evaluates it once per query instead of once per row (Supabase's RLS performance guide; verified with `search_docs` in step 1 and recorded as a V-fact).
- **Default privileges:** one migration runs `alter default privileges in schema public revoke execute on functions from public, anon, authenticated` (ADR-0004 §4, V27), then grants `EXECUTE` per function.
- **Two migrations**, made with `supabase migration new`: `b03_roles_and_helpers` (enums, `kitabo_definer`, default privileges, `is_member`) and `b03_tenancy_tables` (tables, indexes, grants, policies, `audit_write`, triggers).
- **The SEC-25 guard grows:** besides "RLS on", it also fails if a `public` table has RLS on but **no policy** (a silent deny-all usually means a forgotten policy), and if a table other than `businesses` and `profiles` lacks `business_id uuid not null` (invariant 1).
- **First `db push` to the Frankfurt project happens in this feature**, but only after you say yes at that step (CLAUDE.md: ask before deploying). Advisors run against it with the Supabase MCP.

## Context

- Invariants touched (CLAUDE.md #): **1** (tenant isolation), **13** (audit_log append-only).
- ADRs: [ADR-0004](../docs/adr/0004-user-scoped-db-access-jwt-rls.md) (§4 SECURITY DEFINER limits, §5 views, Verification). ADR-0007 (region) only for the push.
- Doc sections: dom §1, §2 (role table), §15 (ERD: BUSINESSES, PROFILES, MEMBERSHIPS, CONSENTS, AUDIT_LOG), §16 (#10); flo §8 (onboarding: consents before name); thr TB5; SEC-13, SEC-18, SEC-20, SEC-25, SEC-27, SEC-29.
- Facts and open questions: V26, V27, V53 (money as text; no money columns here yet); **Q27, Q28** (new, below).
- Area rules: [.claude/rules/database.md](../.claude/rules/database.md) (loads when a `supabase/` file opens).
- Skills and docs: Supabase MCP `search_docs` for RLS performance (`select auth.uid()`), column privileges and advisors; CLI pinned at `supabase@3.6.0` (root `package.json`).
- Code read: [supabase/tests/helpers/auth.psql](../supabase/tests/helpers/auth.psql) (`tests.create_user`, `tests.authenticate_as`, `tests.clear_authentication`), [001_rls_guard.test.sql](../supabase/tests/database/001_rls_guard.test.sql), root `package.json` `db:*` scripts.

## Design

- **Principle:** the database is the last line of tenant isolation. Rights are granted narrowly per column, filtered per row by one audited helper, and proved by tests that try every role against every operation.

- **Data** (migration 1, `b03_roles_and_helpers`):
  - `create type public.member_role as enum ('owner','staff','accountant','sacco_viewer')`; `create type public.consent_kind as enum ('terms','privacy','ai_processing','share_lender')`.
  - `create role kitabo_definer nologin` (exact attributes per Q27).
  - `alter default privileges … revoke execute on functions from public, anon, authenticated`.
  - `public.is_member(p_business_id uuid, p_roles public.member_role[]) returns boolean`: `language sql stable security definer set search_path = ''`; body `select exists (select 1 from public.memberships m where m.business_id = p_business_id and m.profile_id = (select auth.uid()) and m.role = any (p_roles))`; owner `kitabo_definer`; `grant execute … to authenticated`. (Created after `memberships` if SQL-language validation needs the table; then it moves to migration 2.)

- **Data** (migration 2, `b03_tenancy_tables`):
  - `businesses`: `id uuid pk default gen_random_uuid()`, `name text null check (length(btrim(name)) between 1 and 80)`, `timezone text not null default 'Africa/Kampala'`, `fiscal_year_start_month smallint not null default 7 check (between 1 and 12)`, `base_currency char(3) not null default 'UGX' check (base_currency ~ '^[A-Z]{3}$')`, `country_pack text not null default 'ug'`, `created_at`, `updated_at timestamptz not null default now()`.
  - `profiles`: `id uuid pk references auth.users(id) on delete cascade`, `phone_hash text not null unique`, `phone_masked text not null`, `locale text not null default 'en' check (locale in ('en','lg'))`, timestamps.
  - `memberships`: `business_id uuid not null references businesses on delete cascade`, `profile_id uuid not null references profiles on delete cascade`, `role member_role not null`, `created_at`; `primary key (business_id, profile_id)`; `unique index one_owner_per_business on memberships(business_id) where role = 'owner'`; `index on memberships(profile_id)`.
  - `consents`: `id uuid pk`, `business_id`, `profile_id` (FKs as above), `kind consent_kind not null`, `version text not null`, `granted_at timestamptz not null default now()`, `revoked_at timestamptz null check (revoked_at >= granted_at)`; partial unique index `(business_id, profile_id, kind, version) where revoked_at is null`.
  - `audit_log`: `id bigint generated always as identity pk`, `business_id uuid not null references businesses` (no cascade, see Risks), `actor_id uuid null`, `actor_kind text not null check (actor_kind in ('user','system','admin'))`, `action text not null`, `entity text not null`, `entity_id text null`, `before jsonb`, `after jsonb`, `at timestamptz not null default now()`; `index on audit_log(business_id, at desc)`.
  - RLS **enabled** on all five; `revoke all on <table> from anon, authenticated`; then column grants per the table in Decisions; policies one per operation and role group, all `to authenticated`.
  - `audit_write(...)`: SECURITY DEFINER, `search_path = ''`, owner `kitabo_definer`, `grant execute to authenticated, service_role`.
  - Triggers: `audit_log_immutable` (raise on UPDATE/DELETE, and on TRUNCATE at statement level); `set_updated_at` on `businesses` and `profiles` (SECURITY INVOKER).
  - The consent `revoked_at` "only once" rule is a policy `with check` plus a trigger that refuses changing a non-null `revoked_at`.

- **pgTAP** (new files under `supabase/tests/`):
  - `helpers/tenants.psql`: `tests.seed_two_tenants()` creates business A with one user per role (owner, staff, accountant, sacco_viewer), business B with its own owner and one row in each table, and an outsider with no membership. Ids go into a temp table the tests read.
  - `010_businesses.test.sql`, `011_profiles.test.sql`, `012_memberships.test.sql`, `013_consents.test.sql`, `014_audit_log.test.sql`: for each table, **4 roles × select/insert/update/delete × A and B**, plus `anon`. Denied insert → `throws_ok(…, '42501')`; denied update/delete under RLS → 0 rows affected (checked with `with t as (update … returning 1) select count(*)`), and the row unchanged when read back as the owner.
  - `012` also covers **SEC-18**: the owner deletes the staff membership; staff then reads 0 businesses and 0 consents.
  - `014` covers **SEC-27**: update, delete and truncate on `audit_log` fail for `authenticated`, `service_role` and the table owner; `audit_write()` ignores any attempt to set another actor; a member of B can't write to A's log.
  - `015_definer_functions.test.sql` covers **SEC-29**: every `prosecdef` function in `public` has `search_path=""` in `proconfig`, is owned by a role with `rolcanlogin = false`, and `anon` and `public` have no `EXECUTE` on it.
  - `001_rls_guard.test.sql`: the two extra checks from Decisions.

- **Contracts:** none in B03.

- **Flow:** no runtime flow yet. The onboarding transaction B19 will run is: [transaction] insert business → profile (if new) → owner membership → consents (terms, privacy, ai_processing) → `audit_write('business.created')`, all as the service role.

- **Invariants:**
  - **#1:** every table has RLS, the guard now also checks for policies and `business_id`, and the 4-role × 4-operation × 2-tenant matrix proves isolation. `is_member()` takes the user only from `auth.uid()`, never from an argument.
  - **#13:** revoked grants plus a trigger; SEC-27 tests prove it for three roles, including the owner.

- **Failure modes:**
  - A migration fails partway: the CLI runs each migration in a transaction, so nothing is half-applied; fix it and rerun `db:reset` locally. The remote push only happens after local tests are green.
  - `kitabo_definer` can't see `memberships` (Q27 goes the wrong way): `is_member()` returns false for everyone, so tests fail closed (deny-all), never open. Step 2's spike catches it first.
  - The remote push fails partway: `supabase migration list --linked` shows which applied; the next push resumes. Nothing holds data yet.
  - Policy recursion (a `memberships` policy calling `is_member()`, which reads `memberships`): avoided because `is_member()` is definer-owned and bypasses RLS; the "self rows" policy uses `profile_id = (select auth.uid())` directly.

- **Trade-offs:**
  - Chosen: **one SECURITY DEFINER `is_member()`** for every policy. Rejected: inline `exists (select … from memberships)` in each policy, which avoids definer functions but recurses on `memberships` and repeats the role logic in 20+ places.
  - Chosen: **creation only by the system path.** Rejected: a definer `create_business()` RPC for web sign-up, which ADR-0004 §4 doesn't allow and v1 doesn't need.
  - Chosen: **enum roles.** Rejected: `text check (…)`, which is easier to extend but turns typos in policies into silent denies.

## Cost

- AI calls: none. WhatsApp sends: none.
- Supabase: the Free project already exists; a push of two migrations costs nothing.
- Cap for this session: $0 AI, 0 sends.

## Steps

More than 6 steps, so I recommend building in a fresh session.

- [x] 1. Branch `b03-schema-1-rls` off `b02-local-supabase-pgtap`. Supabase `search_docs`: RLS performance (`select auth.uid()`), column-level privileges, running advisors locally (Q28). Record V-facts with URLs (check: V54+ rows in facts.md). s13: V54, V55, V56 written; Q28 answered (V56). V55 moved both definer functions out of `public` into a `private` schema (see Decisions).
- [x] 2. **Spike Q27** on the local stack in a rolled-back psql transaction: can `postgres` create `kitabo_definer nologin bypassrls`, or else own `memberships` so the definer function bypasses RLS as table owner? Record the answer (check: Q27 answered → V-row; option chosen and written into Decisions). s13: V57; option A (`nologin bypassrls`, owned via `with set true`) works; grants must be set before `alter … owner`.
- [x] 3. Migration 1 `b03_roles_and_helpers` (check: `pnpm db:reset` applies cleanly).
- [x] 4. Migration 2 `b03_tenancy_tables` (check: `pnpm db:reset` clean; `\d+` of each table shows the constraints and indexes listed in Design; I read the SQL, as database.md asks). s13: `db:reset` applied both; catalog read back: 5 tables RLS on, 15 CHECK/FK, 12 indexes incl. `memberships_one_owner`, definer fns owned by `kitabo_definer` with `search_path=""`, anon has no grants. `is_member` moved to migration 2 (SQL body needs the table); `private.jwt_sub()`/`jwt_role()` added because `kitabo_definer` has no USAGE on `auth`.
- [x] 5. `helpers/tenants.psql` + `010`–`011` (check: `pnpm db:test` PASS). s13: `Files=4, Tests=79 … Result: PASS`.
- [x] 6. `012_memberships` incl. SEC-18, `013_consents` (check: `pnpm db:test` PASS). s13: `Files=6, Tests=162 … Result: PASS`.
- [x] 7. `014_audit_log` (SEC-27) and `015_definer_functions` (SEC-29) (check: `pnpm db:test` PASS). s13: first run FAILED 33–35 (`INSERT … RETURNING` needs `SELECT (id)` for `kitabo_definer`); fixed in the unpushed migration → `Files=8, Tests=221 … Result: PASS`.
- [x] 8. Extend `001_rls_guard` (policies present, `business_id` present) (check: PASS; then add a table with RLS on but no policy → FAIL → drop → PASS). s13: PASS 223 → `scratch_guard` → FAIL tests 2 and 3 → drop → PASS 223.
- [x] 9. **Break it:** replace `is_member()` with `select true` in a scratch psql session → the cross-tenant tests FAIL → `pnpm db:reset` → PASS. Then `grant update on audit_log to authenticated` → `014` FAILS → reset → PASS (check: both result lines recorded). s13: break 1 (`is_member()` → `true`) → `Result: FAIL`, 68 failed assertions (cross-tenant selects, non-owner updates, outsider). Break 2 changed: a `grant update` alone breaks nothing, because RLS has no update policy, so the trigger was dropped instead → FAIL on exactly tests 48–49 ("the table owner cannot update/delete audit_log"). `pnpm db:reset` → `Files=8, Tests=223 … Result: PASS`.
- [x] 10. **Ask you first**, then `pnpm dlx supabase@3.6.0 db push` to `bqmskqgomarrtlgrxjmi`; MCP `get_advisors` security + performance (check: `migration list --linked` shows both migrations on both sides; advisors report no security lints for these tables). s13: approved by the user; `db push --remote` applied both migrations; `migration list --linked` shows local = remote. Remote check: `kitabo_definer` is bypassrls/nologin, and both definer functions are owned by it with `search_path=""` (Q27 holds remotely). Advisors: security had 2 WARNs (0028/0029) on the platform's `public.rls_auto_enable()`, none on B03 objects. With the user's approval, a third migration, `b03_revoke_rls_auto_enable`, was pushed → security advisors `[]` (V58). Performance: only INFO `unused_index` ×4 on the empty tables.
- [x] 10b. (added s13, user-approved) The SEC-24 check flagged the Postgres role name `service_role` in SQL. `scripts/check-service-role.mjs` now matches only the key's name in `supabase/**/*.sql|psql`; a unit test covers both cases (check: `pnpm test` → 39 passed).
- [x] 11. Close out: `pnpm lint && pnpm typecheck && pnpm test` still green; CI `db` job green on the B03 PR once you ask for a push; Result, What we learned, memory.md, sessions.md; propose database.md and context-map edits. s13: CI on PR #4 green: `db` → `Files=8, Tests=223 … Result: PASS` (https://github.com/AaronFrancis05/Kitabo/actions/runs/49265472355/job/151569967983); check, docker, gitleaks and both Vercel previews pass.

## Files

- Create: `supabase/migrations/<ts>_b03_roles_and_helpers.sql`, `supabase/migrations/<ts>_b03_tenancy_tables.sql`, `supabase/tests/helpers/tenants.psql`, `supabase/tests/database/010_businesses.test.sql` … `015_definer_functions.test.sql`.
- Change: `supabase/tests/database/001_rls_guard.test.sql`, `docs/facts.md` (Q27, Q28 → answered; new V-rows), `docs/security/threat-model.md` (SEC-13/18/25/27/29 status for the B03 half), `memory.md`, `docs/history/sessions.md`, this plan.

## Acceptance criteria

- WHEN a user who is a member of business A (any role) queries any B03 table KITABO SHALL return no row belonging to business B.
- WHEN staff, accountant or sacco_viewer try to insert, update or delete a membership KITABO SHALL refuse it.
- WHEN the owner deletes a member's membership KITABO SHALL deny that member every business-A row on their next query (SEC-18).
- WHEN any role, including the service role and the table owner, tries to UPDATE, DELETE or TRUNCATE `audit_log` KITABO SHALL refuse it (SEC-27).
- WHEN `audit_write()` is called KITABO SHALL record `auth.uid()` as the actor and refuse a business the caller isn't a writing member of.
- WHEN a second owner membership is inserted for a business KITABO SHALL refuse it.
- WHEN a `public` table has RLS off, has no policy, or (other than `businesses`/`profiles`) lacks `business_id` KITABO's CI SHALL fail.
- Every SECURITY DEFINER function in `public` has `search_path = ''`, a NOLOGIN owner and no `EXECUTE` for `anon`/`public` (SEC-29).

## Verification

- `pnpm db:reset` → migrations apply with no error.
- `pnpm db:test` → `All tests successful`, with the file and test counts recorded.
- `pnpm lint && pnpm typecheck && pnpm test` → still green.
- Supabase MCP `get_advisors` (security, performance) on the Frankfurt project after the push → no lints for B03 tables.
- **Proves an invariant by breaking it:** step 9 (`is_member()` → `true` makes the cross-tenant tests fail; an `audit_log` UPDATE grant makes SEC-27 fail), then restored.

## Risks and open questions

- **Q27 (new):** can the SECURITY DEFINER owner be a NOLOGIN role on Supabase and still read `memberships` past RLS (`BYPASSRLS` without superuser, or table ownership)? Spike in step 2.
- **Q28 (new):** can Supabase's advisors (splinter lints) run against the local stack, so CI can check them, or only against a hosted project via the MCP/dashboard? Step 1.
- **audit_log vs "delete my data" (B29):** the FK has no cascade and the trigger blocks deletes, so deleting a business will fail until B29 decides (for example: keep audit rows with `before`/`after` nulled, or detach them from the FK). Flagged now so B29 doesn't discover it by surprise.
- **Business with a null name** exists between "I agree" and the name step. Reports and UI must handle it (B19, F05).
- **`profiles.phone_hash` unique across all tenants** assumes one HMAC key for the whole platform (SEC-14). A key rotation needs a migration plan (B18).

## Progress

- 2026-12-14 · session 13 · plan written and approved ("build now"); steps 1–10 and 10b done. Stopped at step 11: the only thing left is CI's `db` job, which needs a commit and push, and those wait for the user to ask.

## Result

**Shipped (local + Frankfurt project):** 3 migrations, 5 tables with RLS, `private.is_member()` and `private.audit_write()` owned by NOLOGIN `kitabo_definer`, 6 new or extended pgTAP files, and the SEC-24 check refined.

**How it differed from the plan:**
- Both definer functions sit in a `private` schema, not `public` (V55): `public` is exposed as RPC.
- `private.jwt_sub()`/`jwt_role()` were added, because the definer role can't get USAGE on `auth`, and `postgres` can't grant it.
- `is_member()` moved into migration 2, because its SQL body needs the `memberships` table.
- `kitabo_definer` needed `SELECT (id)` on `audit_log`, because `RETURNING` needs it.
- Break 2 dropped the trigger instead of granting UPDATE, because a grant alone is still blocked by RLS.
- A 3rd migration closed advisor WARNs on the platform's `rls_auto_enable()` (V58).
- The SEC-24 script now allows the role name in SQL.
- The consents select policy also requires current membership, so the SEC-18 acceptance criterion holds.

**Evidence:**
- `pnpm db:reset` → 3 migrations applied.
- `pnpm db:test` → `Files=8, Tests=223 … Result: PASS`.
- Break 1 (`is_member()` → `true`) → `Result: FAIL`, 68 failed. Break 2 (trigger dropped) → FAIL on tests 48–49. Guard break (`scratch_guard`) → FAIL on tests 2–3. Each restored → PASS.
- `pnpm lint` ok, `pnpm typecheck` ok, `pnpm test` → 8 files / 39 passed, `check-service-role` → 125 files ok.
- `db push --remote` → 3 migrations; `migration list --linked` local = remote.
- MCP `get_advisors` security → `[]`; performance → INFO `unused_index` ×4 only.

**Not verified:** whether the `ensure_rls` event trigger still fires after the revoke (V58).

**One-pass prompt:** "Build B03: five tables with RLS; definer helpers in a non-exposed `private` schema, owned by a `nologin bypassrls` role (grants before `alter owner`, `SELECT (id)` for `RETURNING`, JWT claims read without `auth.*`); a matrix pgTAP runner that always rolls back; push and clear advisors, including the platform's `rls_auto_enable`."

## What we learned

RLS correctness here rests on one small definer function, so the useful tests attack that function and its fences directly. The 4 × 4 × 2 matrix catches a permissive `is_member()` across 68 assertions. On Supabase, "owned by a non-login role" collides with platform privileges: no USAGE on `auth`, grants lost after an owner change, `RETURNING` needing SELECT. Each collision only showed up by running the code, never by reading it.

## Next session

If CI is green on the B03 PR: "Close B03 (tick step 11 with the CI job link, set the plan to done), then start B04 (schema 2: accounts, sources, transactions + RLS). Load its context-map row, write plans/B04-…md, and stop for approval before writing code."

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

`pnpm db:test` PASS 8 files / 223 tests; breaks FAIL→PASS; remote push + security advisors `[]` (s13); PR #4 CI `db` PASS 223 ([job](https://github.com/AaronFrancis05/Kitabo/actions/runs/49265472355/job/151569967983))
