# B02 · Local Supabase + pgTAP harness (and the Frankfurt cloud project)

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Start B02 (local Supabase + pgTAP harness). Load its context-map row, write plans/B02-local-supabase-pgtap.md, and stop for approval before writing code"
**Builds on:** B01 ([plan](B01-monorepo-skeleton.md); PR #1 still a draft) · **Gate:** none · **Branch:** `b02-local-supabase-pgtap`, stacked on `b01-monorepo-skeleton` until PR #1 merges, then rebased onto `main`

## Goal

No owner-facing feature yet. When this is done, `pnpm db:start` brings up a trimmed local Supabase that fits this machine's 4 GB Docker VM. `pnpm db:test` runs pgTAP, including a guard that fails whenever any `public` table lacks RLS (SEC-25). The same two commands run in CI on every PR. A real Supabase project exists in **Frankfurt `eu-central-1`**, as ADR-0007 requires, and is ready for B03's migrations. Q26 (how bigint money comes back over Supabase's REST API) is answered before B04 adds money columns.

## Out of scope

- Tables, `is_member()` and RLS policies go in B03 and B04. B02 adds only the harness, the helpers and the guard.
- Pushing migrations to the cloud project, linking Vercel env vars to it, and asymmetric JWT signing keys (V24) go in B06 and B23.
- pgmq and pg_cron setup go in B07.
- Backups and the restore drill go in L3. Supabase's DPA goes in L4.

## Decisions

- **Cloud project in B02, after Q24.** The user's choice in s11. Q24 was measured in s11 from Kampala on MTN (V52): Frankfurt had the lowest median at 177 ms, against Ireland at 189 ms. ADR-0007 stands.
- **The existing project in Ireland (`eu-west-1`) has to be replaced.** The user created a "Kitabo" project in West EU (Ireland), and a project's region is fixed at creation. It is empty (no migrations, no data), so the cheapest fix is that **the user deletes it and creates a new one in Central EU (Frankfurt)**. The rejected option was keeping Ireland under a new ADR that supersedes 0007 and moving the Vercel API to Dublin. That gains nothing, because Ireland is slower from Kampala, and it would reopen an accepted decision.
- **CLI pinned as `pnpm dlx supabase@3.6.0`** in root scripts. This adds no dependency and needs no `allowBuilds` entry (V44). Chosen by the user.
- **CI gets a `db` job** in `ci.yml`. Chosen by the user.
- **Q26 is tested with `fetch` + `JSON.parse` against local PostgREST.** PostgREST is Supabase's REST API, and `supabase-js` decodes its responses with `JSON.parse`, so this tests the real Supabase path without adding `@supabase/supabase-js` now. Default picked; change it at approval if you'd rather add the client.
- **Trimmed stack** (default): exclude `realtime,storage-api,imgproxy,mailpit,studio,postgres-meta,edge-runtime,logflare,vector,supavisor`. Keep `postgres`, `gotrue` (`auth.users` for test users, later B23), `postgrest` and `kong` (needed for Q26 and B06). The exclude names come from `supabase start --help` on CLI 3.6.0. Supabase recommends 7 GB for the full stack, and Docker here has 4 GB.
- **Test helpers are our own, included per file with `\ir`** (default). Each test file runs in its own rolled-back transaction, so helpers loaded with `\ir supabase/tests/helpers/auth.sql` never reach a real database. Basejump's helpers would be a dependency through dbdev. Fallback if `\ir` doesn't resolve inside `pg_prove`: create the helpers from `supabase/seed.sql`, which runs only locally on `db reset`.
- **Remote holds the data, local runs the tests** (user, s11). The Frankfurt project is the real database, and migrations reach it with `supabase db push` from B03 on. pgTAP runs only against the local stack and CI, so tests never touch real data and CI needs no database secret. The rejected options were remote-only with `test db --remote` (tests hit the real database; a bad migration lands there first) and a second remote test project (two projects to keep in step; Free-plan project limit unverified).
- **Local Postgres major version = 17**, matching remote (17.12). Step 4 checks `[db] major_version = 17` in config.toml.
- **The cloud project is created by the user in the dashboard** (Free plan, $0). It's the user's account, and the database password stays with them. I check the region with Supabase MCP `get_project`. No keys are needed until B06; when they are, they go only in `.env.local`.

## Context

- Invariants touched (CLAUDE.md #): 1 (tenant isolation: the harness and the RLS guard), 2 (no service-role key in tests; local keys are never committed), 3 (only for the Q26 evidence), 4 (`timestamptz` is untouched; nothing is stored yet).
- ADRs: [0007](../docs/adr/0007-data-region-eu-frankfurt.md) (region; verification "B02: dashboard shows `eu-central-1`, screenshot path in memory.md"), [0004](../docs/adr/) (`is_member`, for B03).
- Doc sections: BUILD_PLAN §6 B02 row; threat-model SEC-13 and SEC-25; `.claude/rules/database.md` (loads by path under `supabase/**`).
- Facts and open questions: V17 (Free pauses), V21 (regions), V24, V26, V27, V37, V44, V45, **V52** (latency), Q24 (answered), **Q26** (answered here).
- Skills and docs: Supabase docs "Testing Overview", "Testing and linting", CLI `start` and `test db` (via MCP `search_docs`, s11); `pnpm dlx supabase@3.6.0 start --help` (flags checked in s11).
- Code read: [.github/workflows/ci.yml](../.github/workflows/ci.yml) (`check` job, SHA-pinned actions), root [package.json](../package.json) scripts, `scripts/check-actions-pinned.mjs`.

## Design

- **Principle:** the database is the last line of tenant isolation, so the cheapest guard (no table without RLS) runs on every PR before any table exists.
- **Data:** no app tables. Files:
  - `supabase/config.toml` from `supabase init` (project_id `kitabo`; ports as generated).
  - `supabase/tests/helpers/auth.sql`, with `tests.create_user(email) → uuid` (inserts into `auth.users`), `tests.authenticate_as(uuid)` (`set local role authenticated` + `request.jwt.claims` with `sub` and `role`) and `tests.clear_authentication()` (`set local role anon`). The helpers live in a `tests` schema created inside the transaction.
  - `supabase/tests/database/000_harness.test.sql` is a smoke test: pgTAP loads, a created user's `auth.uid()` matches after `authenticate_as`, and `anon` has no `auth.uid()`.
  - `supabase/tests/database/001_rls_guard.test.sql` (SEC-25) checks that `public` has no table (`relkind in ('r','p')`) with `relrowsecurity = false`, and none with `relforcerowsecurity`. That last check is informational and does not fail.
  - Migrations: none in B02. `supabase/migrations/` exists, empty plus `.gitkeep`.
- **Contracts:** none.
- **Flow:** `pnpm db:start` → `pnpm dlx supabase@3.6.0 start -x <list>`; `pnpm db:test` → `… test db`; `pnpm db:reset` → `… db reset` (local only); `pnpm db:stop` → `… stop`. CI: checkout → pnpm/node (existing pinned SHAs) → `pnpm db:start` → `pnpm db:test` → `pnpm db:stop` (always).
- **Invariants:** #1 has no tables yet, and the guard makes the first one added without RLS fail CI. #2: tests run as the `postgres` role inside `pg_prove`, and no key appears in any committed file. `supabase status` output is never pasted into the repo.
- **Failure modes:** the stack doesn't fit in 4 GB → step 4 measures with `docker stats`; trim `kong`, and Q26 falls back to PostgREST's direct port. `\ir` doesn't resolve → seed.sql fallback (see Decisions). CI runner slow to pull images → `timeout-minutes: 15` on the job. The user hasn't created the Frankfurt project yet → steps 4–9 don't depend on it, so the build continues and step 3 stays unticked.
- **Trade-offs:** `pnpm dlx` re-downloads the CLI on cold caches (~90 s locally), against adding a devDependency with a binary postinstall. A pinned dlx is fewer moving parts.

## Cost

No AI calls and no WhatsApp sends. The Supabase Free plan is $0 (V17: it pauses after 7 days of low activity, which is acceptable before the pilot). CI adds about 3 min per PR. Session cap: $0.

## Steps

- [x] 1. Measure Q24 from Kampala; record V52 and close Q24 (check: V52 in facts.md; Frankfurt has the lowest median, 177 ms) — done in s11 while planning.
- [x] 2. Branch `b02-local-supabase-pgtap` off `b01-monorepo-skeleton`. The uncommitted CLAUDE.md and api.md edits from s10 stay as they are (check: `git branch --show-current`).
- [x] 3. **User:** delete the empty "Kitabo" project in Ireland and create a new one in **Central EU (Frankfurt)** (check: MCP `list_projects` in s11 → `Kitabo`, ref `bqmskqgomarrtlgrxjmi`, `region: eu-central-1`, `ACTIVE_HEALTHY`, Postgres 17.12; the Ireland Kitabo project is no longer listed). MCP output replaces the screenshot as ADR-0007's evidence.
- [x] 3b. **Link the repo to the remote project.** User: `pnpm dlx supabase@3.6.0 login` (access token, interactive), then put `SUPABASE_DB_PASSWORD` in `.env.local`. Me: `supabase link --project-ref bqmskqgomarrtlgrxjmi` (`supabase/.temp/` is already git-ignored) (check: `supabase migration list --linked` connects and shows no migrations, local or remote). Nothing is pushed in B02, because there are no migrations yet. B03 is the first `db push`.
- [x] 4. `pnpm dlx supabase@3.6.0 init`; add root scripts `db:start`, `db:stop`, `db:reset`, `db:test`; start the trimmed stack (check: `supabase status` lists db, auth, rest and kong as running; `docker stats --no-stream` total < 2.5 GB).
- [x] 5. Test helpers + `000_harness.test.sql` (check: `pnpm db:test` → `All tests successful`).
- [x] 6. `001_rls_guard.test.sql` (check: passes on an empty `public`).
- [x] 7. **Break it:** create an untracked `create table public.scratch(id int)` through psql → `pnpm db:test` fails on the guard → drop it → passes (check: both result lines recorded).
- [x] 8. Q26: create a temporary table with a bigint `9007199254740993` through psql, `notify pgrst, 'reload schema'`, `fetch` through kong at `/rest/v1/…` with the local publishable key, print the raw body and the `JSON.parse` value, then drop the table (check: V53 written; Q26 answered; database.md gotcha line proposed).
- [x] 9. CI `db` job in `ci.yml` (same pinned SHAs, `timeout-minutes: 15`) (check: `node scripts/check-actions-pinned.mjs` passes locally; CI green once the user asks for a push). s12: pin check ✅; CI `db` job on PR #3 → `Files=2, Tests=6 … Result: PASS` (https://github.com/AaronFrancis05/Kitabo/actions/runs/49259230040/job/151549711137). The first attempt failed: port 54322 was already in use on the runner, which looks like a flake; the rerun passed.
- [x] 10. Close out: `pnpm lint && pnpm typecheck && pnpm test` still green; Result filled in; memory.md and sessions.md updated; propose the CLAUDE.md Commands line (`pnpm db:test`) and database.md edits.

## Files

- Create: `supabase/config.toml`, `supabase/migrations/.gitkeep`, `supabase/tests/helpers/auth.sql`, `supabase/tests/database/000_harness.test.sql`, `supabase/tests/database/001_rls_guard.test.sql`, `docs/evidence/b02-supabase-region.png` (user's screenshot).
- Change: `package.json` (db scripts), `.github/workflows/ci.yml` (db job), `docs/facts.md` (V52 done, V53, Q26), `memory.md`, `docs/history/sessions.md`, this plan.
- Not changed without asking: CLAUDE.md, `.claude/rules/database.md` (edits proposed at close-out).

## Acceptance criteria

- WHEN a developer runs `pnpm db:start` on this machine, KITABO SHALL bring up Postgres, Auth, REST and the gateway within the 4 GB Docker VM.
- WHEN any table in `public` has RLS disabled, `pnpm db:test` SHALL fail, locally and in CI.
- WHEN the Supabase dashboard is opened, the Kitabo project SHALL show region `eu-central-1`, and no project in another region SHALL remain.
- Q26 SHALL have a recorded, reproduced answer in docs/facts.md.

## Verification

- `pnpm db:start` → healthy; `pnpm db:test` → `All tests successful`; `pnpm lint && pnpm typecheck && pnpm test` → green; `node scripts/check-actions-pinned.mjs` → ok; CI `db` job green (after the user approves a push).
- MCP `get_project` → `region: eu-central-1`.
- **Proves an invariant by breaking it:** step 7. A table without RLS makes the SEC-25 guard fail; dropping it makes the guard pass.

## Risks and open questions

- 4 GB Docker may be tight, even with the trimmed stack. Step 4 measures it. Docker Desktop's memory can be raised (a user action).
- Whether `\ir` relative paths resolve inside the CLI's `pg_prove` container is not verified. The seed.sql fallback is planned.
- V52 measures TCP to an AWS endpoint, not to Supabase's own host. It's a fair proxy for the region, not an end-to-end API latency figure.
- Supabase scheduled maintenance on 15 Dec, 17:15–18:15 (dashboard banner) may get in the way of step 3.

## Progress

- 2026-12-14 · s11 · step 1 done while planning (V52). The user deleted the Ireland project and created Frankfurt `bqmskqgomarrtlgrxjmi` (step 3 done). The user chose remote data + local tests (step 3b added). Plan waiting for approval.
- 2026-12-14 · s12 · steps 2, 3b, 4–10 built and green locally. PR #3 opened as a draft, stacked on #1. CI `db` job green on the rerun. B02 done.

## Result

The local harness works. `pnpm db:start` brings up db, auth, rest and kong in about 254 MiB. `pnpm db:test` → `Files=2, Tests=6 … Result: PASS`. The SEC-25 guard fails on a table without RLS (`Unexpected records: (scratch)`) and passes once it is dropped. The repo is linked to `bqmskqgomarrtlgrxjmi` (`migration list` → `[]`). Q26 is answered (V53). The CI `db` job is green on PR #3.

Files: `supabase/config.jsonc` (generated; `project_id` set to `kitabo`; one comment reworded for SEC-24), `supabase/.gitignore`, `supabase/README.md` (generated), `supabase/migrations/.gitkeep`, `supabase/tests/helpers/auth.psql`, `supabase/tests/database/000_harness.test.sql`, `supabase/tests/database/001_rls_guard.test.sql`, `package.json` (db scripts), `.github/workflows/ci.yml` (db job), `docs/facts.md` (V53, Q26).

## What we learned

- CLI 3.6.0 `init` writes `supabase/config.jsonc`, not `config.toml`.
- `supabase link` writes the remote's service versions to `supabase/.temp/*-version`, and `start` then pins local images to them. The remote PostgREST is `v17.1`, which has no public image, so `start` failed. Fix: rename `.temp/rest-version` to `.temp/rest-version.remote-pin`, so the CLI falls back to its bundled v16.7. CI never links, so CI is not affected.
- `test db` has no `--local` flag. Local is the default, and `--remote` targets the linked project.
- `test db <path>` mounts only that path, which breaks `\ir ../helpers`. Run the whole `supabase/tests` tree and name helpers `*.psql`; `pg_prove` collects only `*.sql`.
- PostgREST sends `bigint` as a JSON number (V53). Money has to leave the database cast `::text`.
- The SEC-24 checker matches the role name `service_role`, not just the key name. A generated config comment tripped it. B03 migrations and tests that name `service_role` (grants, RLS-bypass tests) will trip it too, so that needs a decision in B03.

## Next session

B03 (schema 1 + RLS). If the CI `db` job hits the port 54322 clash again, move the local ports below 32768 in config.jsonc.

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

Q24 measured, V52; Supabase `bqmskqgomarrtlgrxjmi` region `eu-central-1` (MCP, s11); `pnpm db:test` PASS 2 files / 6 tests, guard break → FAIL → PASS, Q26 → V53 (s12); PR #3 CI `db` PASS 2 files / 6 tests ([job](https://github.com/AaronFrancis05/Kitabo/actions/runs/49259230040/job/151549711137))
