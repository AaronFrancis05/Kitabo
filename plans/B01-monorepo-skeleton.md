# B01 · Monorepo skeleton, env validation, /health, CI

Status: done

<!-- review → approved → in-progress → done, or dropped. Only the user approves. -->

**Request:** "Start B01 (monorepo skeleton, env validation, /health, CI). Load its context-map row, write plans/B01-monorepo-skeleton.md, and stop for approval before writing code."
**Builds on:** Gate A (ADRs 0001–0014) · **Gate:** none (but Gate D2 limits apps/web, see Decisions) · **Branch:** `b01-monorepo-skeleton`

## Goal

No owner-facing feature yet. When this is done, every later feature has a working base. The pnpm workspace holds `apps/api` (Hono) and a bare `apps/web` (Next.js). `GET /health` answers in tests, from `docker run`, and on a Vercel preview pinned to Frankfurt. Both apps refuse to boot when their env is invalid. CI runs lint (including the import boundaries), typecheck, test, the Docker build, gitleaks, `pnpm audit` and an Actions-pinning check on every PR.

## Out of scope

- Supabase, the DB client, JWT checks, the logger, rate limits and the OpenAPI spec are B02 and B06. The service-role key isn't loaded yet; B01 only builds the guard for it (SEC-24).
- The job worker entry `src/entry/worker.ts` is B07. `infra/docker` gets the api Dockerfile only; the web and worker images and `compose.yaml` come in L6.
- Any web UI: styles, tokens, components and icons wait for Gate D2 and F01/F02. `packages/tokens` and `packages/icons` are not created.
- `packages/ai` and `packages/country-packs` are created by B08 and B05/B09. The lint rules name them now, so they apply as soon as the packages exist.
- Sentry, PostHog and uptime checks are B30.

## Decisions

- **apps/web is a bare shell (user, 2026-12-14):** Next.js with one unstyled page that renders the plain text "Kitabo", plus Zod env validation. No CSS, tokens or components, so Gate D2 holds. This keeps ADR-0001's verification, "both apps deploy".
- **Deploy together (user, 2026-12-14):** everything is built and checked locally first. The user then creates the private GitHub repo and the two Vercel projects, or approves me doing it with `gh` and the Vercel CLI. Each push and deploy waits for the user's OK (CLAUDE.md "Ask before").
- **gitleaks hook (user, 2026-12-14):** a plain `.githooks/pre-commit` script, turned on with `git config core.hooksPath .githooks`. It runs gitleaks if it's installed and prints a warning if it isn't. CI is the hard gate. Nothing is added to package.json.
- **TypeScript 6.0.3, not 7.x (default):** `typescript-eslint@8.75.0` declares its peer as `typescript >=4.8.4 <6.1.0` (`pnpm view`, 2026-12-14). Pin `~6.0.3` and revisit when typescript-eslint supports 7.
- **No build step for api (default):** Node 24 strips types natively. Workspace packages are symlinks, and Node resolves them to their real path outside `node_modules`, so their `.ts` source runs too. tsconfig sets `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions` and `noEmit`. The Docker image runs `node src/entry/node.ts`. Verified in step 4; if it fails, fall back to `tsx` (already a dev dependency) and record why.
- **The app is a factory (default):** `createApp(deps)` takes the validated env and a `Runtime`. The entries read `process.env` once at boot, so `app.ts` reads no env and tests inject their own (ADR-0002, invariant 4's spirit).
- **Vitest for tests (default):** fast, TypeScript-native, and the same runner later for packages/domain.
- **Checks without new tools (default):** the SEC-24 CI grep, and the SEC-44 "every `uses:` pinned to a 40-char SHA" check, are two small Node scripts in `scripts/`, each with a Vitest test. No actionlint or zizmor dependency.
- **Package scope `@kitabo/*` (default):** `@kitabo/contracts`, `@kitabo/domain`, `@kitabo/api`, `@kitabo/web`.

## Context

- Invariants touched (CLAUDE.md #): **2** (service-role guard, SEC-24), **4** (domain reads no clock or env: lint guard on `packages/domain`), **11** only indirectly (no inbound calls yet). Also SEC-43, SEC-44, SEC-45, SEC-47.
- ADRs: [0001](../docs/adr/0001-monorepo-pnpm-workspaces.md) Decision + Verification; [0002](../docs/adr/0002-hono-api-vercel-now-docker-later.md) Decision + Verification; [0007](../docs/adr/0007-data-region-eu-frankfurt.md) Decision 2 + Verification (B01 line).
- Doc sections: BUILD_PLAN §2 (repo layout, How it runs), §8; flows §1; threat-model TB12, SEC-24/43/44/45/47 (§5 rows).
- Facts and open questions: V02, V20, V21, V31, V33, V34, V35 (`grep -n "B01" docs/facts.md`); **Q24** (Vercel's code for Frankfurt; B01 confirms it from Vercel's region list).
- Area rules: `.claude/rules/api.md` loads on its own when you open `apps/api/**`.
- Skills and docs, checked against the versions below in the step that uses them: hono.dev (Vercel + Node.js pages), Vercel MCP `search_vercel_documentation` (Hono on Vercel, monorepos, `regions`, the `VERCEL_REGION` runtime variable), the Next.js 16 docs shipped in `node_modules/next` (Q25), pnpm 12 docs for the setting that blocks install scripts (`onlyBuiltDependencies` or its successor).
- Versions (`pnpm view`, 2026-12-14): hono 5.0.2, @hono/node-server 2.1.11 (Hono needs Node ≥ 22.12), zod 4.6.7, typescript 6.0.3, eslint 10.17.0, typescript-eslint 8.75.0, vitest 5.1.2, tsx 4.23.16, @types/node (latest matching Node 24), next 16.5.1 (Node ≥ 20.9), react / react-dom 19.3.1.
- Code read: none (no code exists yet).

## Design

- **Principle:** make each boundary that matters a check a machine runs (lint, grep, test, CI), so it holds without anyone remembering it.
- **Layout:**
  ```
  package.json  pnpm-workspace.yaml  tsconfig.base.json  eslint.config.js  vitest.config.ts  .nvmrc  .npmrc?
  apps/api/      src/app.ts  src/env.ts  src/runtime.ts  src/entry/vercel.ts  src/entry/node.ts  src/system/README.md  test/health.test.ts  test/env.test.ts  vercel.json
  apps/web/      app/layout.tsx  app/page.tsx  src/env.ts  next.config.ts  test/env.test.ts
  packages/contracts/  src/index.ts  src/health.ts
  packages/domain/     src/index.ts   (empty export; B05 fills it)
  infra/docker/api.Dockerfile   .dockerignore
  scripts/check-service-role.mjs  scripts/check-actions-pinned.mjs  (+ tests)
  tooling/lint-fixtures/**        (files that must FAIL lint; excluded from the normal lint run)
  .github/workflows/ci.yml  .github/dependabot.yml  .githooks/pre-commit  .env.example
  ```
- **Data:** none.
- **Contracts:** `packages/contracts/src/health.ts`: `HealthResponse = z.object({ status: z.literal("ok"), env: z.enum(["development","test","preview","production"]), version: z.string(), region: z.string().nullable() })`. The api test parses `/health`'s body with it.
- **Env (SEC-47):**
  - api `src/env.ts`: a Zod schema for `KITABO_ENV` (required enum), `PORT` (default 3000, Node entry only), `GIT_SHA` (default `"dev"`, from `VERCEL_GIT_COMMIT_SHA` or a Docker build arg) and `VERCEL_REGION` (optional; the name is confirmed in step 5). `loadEnv(source)` throws a message that names the missing keys, never their values.
  - web `src/env.ts`: `NEXT_PUBLIC_API_URL` (required URL), checked at build and at server start.
  - `.env.example` lists every key with no values. `.env*` other than `.env.example` stays git-ignored.
- **Flow:**
  1. Entry (`vercel.ts` or `node.ts`) → `loadEnv(process.env)` → fails closed (exit 1 or the function errors) when invalid.
  2. `createApp({ env, runtime })` → `GET /health` → `{status:"ok", env, version, region}` with `Cache-Control: no-store`. No DB call yet; B02/B06 add a DB ping.
  3. `vercel.ts` default-exports the app (V31). `node.ts` calls `serve({ fetch: app.fetch, port })` (V35).
- **Lint boundaries (ESLint flat config, `no-restricted-imports` per path), from ADR-0001's table:**
  - `apps/web/**` may not import `@kitabo/api`, `@kitabo/ai`, `@kitabo/country-packs`, or any `apps/*` path; from `@kitabo/domain` only the `display` entry (B05 adds it).
  - `packages/contracts/**`: no internal imports. `packages/domain/**`: no internal imports, no `node:*`, no `process`/`Date.now`/`new Date()` without arguments (`no-restricted-globals` / `no-restricted-syntax`) (invariant 4).
  - Nothing may import from `apps/*`.
  - `apps/api/src/app.ts` and everything outside `src/entry/**` may not import `@vercel/*` or `@hono/node-server` (ADR-0002).
  - Outside `apps/api/src/system/**`: no imports from `**/system/**` (SEC-24).
- **SEC-24 CI grep:** `scripts/check-service-role.mjs` fails if `SUPABASE_SERVICE_ROLE_KEY` or `service_role` appears in any tracked file outside `apps/api/src/system/**`, docs, `.env.example` and the script and its own fixture.
- **CI (`.github/workflows/ci.yml`):** on `pull_request` and push to `main`; `permissions: contents: read`; every action pinned to a full SHA, with a version comment (SHAs looked up with `gh api` in step 8). Jobs:
  1. `check`: setup pnpm and Node 24 → `pnpm install --frozen-lockfile` → `pnpm lint` → `pnpm typecheck` → `pnpm test` → `pnpm audit --prod --audit-level high` → the two scripts.
  2. `docker`: `docker build -f infra/docker/api.Dockerfile .`, then run it and `curl /health` inside the job.
  3. `gitleaks`: the gitleaks action pinned by SHA, or its CLI from a pinned release checksum if the action needs a licence key for private repos (checked in step 8).
  - No `pull_request_target`; fork PRs get no secrets (SEC-44). `dependabot.yml` covers npm and github-actions, weekly.
- **Docker (`infra/docker/api.Dockerfile`):** `node:24-slim` pinned by digest; a pnpm `deploy`-style or filtered install of the api's production dependencies; runs as the `node` user; `EXPOSE 3000`; `CMD ["node","apps/api/src/entry/node.ts"]`; a `GIT_SHA` build arg.
- **Vercel:** two projects from one repo, root directories `apps/api` and `apps/web` (ADR-0001 §5, V33). `apps/api/vercel.json` sets `regions: ["fra1"]`, once step 5 confirms the code (Q24). The web project gets `NEXT_PUBLIC_API_URL` set to the api preview URL.
- **Invariants:**
  - #2 holds because the key can't be imported outside `system/**` (lint) or named there (grep), and both are proved by fixtures that fail.
  - #4: `packages/domain` is lint-blocked from `process`, `node:*` and argument-less `Date`.
  - No other invariant is reachable yet.
- **Failure modes:**
  - Env missing at boot → the process exits 1 (Node) or the function returns 500 with a generic body (Vercel). It never runs half-configured.
  - Node type stripping fails on workspace source → fall back to `tsx` (decision above).
  - Vercel's bundler can't resolve workspace TS source → use `transpilePackages` for web; for api, try Vercel's Hono preset first, else bundle the entry. Recorded in Risks.
  - A CI action's SHA can't be resolved → the job doesn't run until it's pinned. No tag-only fallback.
- **Trade-offs:** running TS directly (no build) over bundling with esbuild or tsup. It's one less tool and step, but it relies on Node's type-stripping rules (erasable syntax only, `.ts` extensions in imports). The strongest rejected option is `tsup`: robust, but a dependency and a build artefact to keep in sync.

## Cost

AI calls: 0. WhatsApp sends: 0. Vercel previews on Hobby: $0 (non-commercial use is allowed during the prototype, V02). GitHub Actions on a private repo uses the free minutes. Session cap: **$0 AI**.

## Steps

Each step fits in one sitting and has its own check. Tick a step the moment its check passes, before starting the next one.

- [x] 1. Branch `b01-monorepo-skeleton`. Root `package.json` (`packageManager: pnpm@12.15.0`, `engines.node >=24`, scripts `lint`/`typecheck`/`test`), `pnpm-workspace.yaml` (`apps/*`, `packages/*`; install scripts blocked, with the setting name checked in pnpm 12 docs), `tsconfig.base.json`, `.nvmrc`. Install the root dev dependencies. (check: `pnpm install` succeeds, and `pnpm ls --depth 0` shows the pinned versions)
- [x] 2. `packages/contracts` (HealthResponse) and `packages/domain` (empty export), each with `typecheck` and a trivial test. (check: `pnpm -r typecheck && pnpm test` green)
- [x] 3. `apps/api`: `env.ts`, `runtime.ts` (the `Runtime` interface: `waitUntil` and `deadline`), `app.ts` with `/health`, and tests: `/health` parses with HealthResponse; `loadEnv` throws on a missing `KITABO_ENV` and doesn't echo values. (check: `pnpm --filter @kitabo/api test` green)
- [x] 4. Entries `vercel.ts` and `node.ts`. Node: run `KITABO_ENV=development node apps/api/src/entry/node.ts` and curl `/health`; with `KITABO_ENV` unset it exits 1. (check: the curl output and the exit code)
- [x] 5. Docs check: confirm Vercel's Frankfurt code and the runtime region variable via Vercel MCP (record in facts.md; answers Q24's Vercel half). Add `apps/api/vercel.json`. (check: facts.md row with URL and date)
- [x] 6. `apps/web` bare shell: Next 16, `env.ts`, an unstyled `page.tsx` with plain text only, and `transpilePackages`. Read the Next.js docs shipped in the package, and record Q25's answer. (check: `pnpm --filter @kitabo/web build` succeeds; the build fails when `NEXT_PUBLIC_API_URL` is unset)
- [x] 7. ESLint flat config with every boundary rule above, plus `tooling/lint-fixtures/` (web→api, web→ai, app.ts→@vercel/functions, a non-system file→system, domain→`process`) and a Vitest test that runs ESLint on each fixture and expects ≥ 1 error. Then `scripts/check-service-role.mjs` and `scripts/check-actions-pinned.mjs`, with tests. (check: `pnpm lint` green on real code; the fixture test green)
- [x] 8. `infra/docker/api.Dockerfile` + `.dockerignore`; `docker build` and `docker run`, then curl `/health`. `.github/workflows/ci.yml` with SHA-pinned actions, plus `dependabot.yml`. (check: the curl from the container; `node scripts/check-actions-pinned.mjs` green)
- [x] 9. `.githooks/pre-commit` (gitleaks if present, warn if not), `git config core.hooksPath .githooks`, `.env.example`. Run gitleaks over the repo if it's installed, else via its Docker image. (check: gitleaks reports no leaks, or its warning path prints)
- [x] 10. **With the user:** create the private GitHub repo, push the branch, open a draft PR, and wait for CI to go green. The user creates the two Vercel projects (or OKs the CLI), sets env vars, and deploys the previews. curl `/health` on the api preview (`region` = Frankfurt) and open the web preview. (check: CI run URL green; the curl output; the web preview URL)

## Files

- Create: everything in the Design layout above, plus `pnpm-lock.yaml`.
- Change: `.gitignore` (`node_modules`, `.next`, `.vercel`, `coverage`), `docs/facts.md` (Vercel region code + `VERCEL_REGION`; pnpm's install-script setting; Q24 Vercel half; Q25), `memory.md`, `docs/history/sessions.md`, `docs/security/threat-model.md` §5 (statuses for SEC-24/43/44/45/47).

## Acceptance criteria

- WHEN `GET /health` is called through `app.request()`, `node` or Docker, or on the Vercel preview, KITABO SHALL return 200 with a body that parses as `HealthResponse`.
- WHEN a required env var is missing, KITABO SHALL refuse to start and name the missing key without printing any value.
- WHEN a file in `apps/web` imports `apps/api` or `@kitabo/ai`, or `apps/api/src/app.ts` imports `@vercel/functions`, or a file outside `system/**` imports from `system/**`, `pnpm lint` SHALL fail.
- WHEN the api preview's `/health` is called, KITABO SHALL report the Frankfurt region.
- WHEN a PR is opened, CI SHALL run lint, typecheck, test, audit, gitleaks, the pinning check and the Docker build, and fail on any one.

## Verification

- `pnpm lint && pnpm typecheck && pnpm test` → all green (summary lines only).
- `docker build -f infra/docker/api.Dockerfile -t kitabo-api .` then `docker run` + `curl localhost:3000/health` → `{"status":"ok",...}`.
- `curl https://<api-preview>/health` → `region` is the Frankfurt code; the web preview URL opens.
- CI run URL → green.
- **Proves an invariant by breaking it:** remove the SEC-24 `no-restricted-imports` block from `eslint.config.js` → the fixture test fails (the system-import fixture passes lint). Restore it → green. Same for the ADR-0002 `@vercel/*` rule.

## Risks and open questions

- Vercel's handling of a pnpm workspace with TS-source packages for the Hono project is unverified. Step 10 may need `installCommand`, a bundled entry, or `transpilePackages`. If it needs a build tool, that's a new dependency: ask first.
- Whether Node 24 type stripping works on symlinked workspace packages is unverified. Step 4 tests it; the fallback is `tsx`.
- pnpm 12 may have renamed `onlyBuiltDependencies`. Step 1 checks its docs.
- Whether the gitleaks GitHub Action needs a licence for private org repos (it does for orgs in some versions). Step 8 checks; the fallback is the CLI binary at a pinned checksum.
- Q24's latency half (Kampala → EU regions) is still open and must be answered before B02 creates the Supabase project. It needs a measurement from Kampala, which only the user can take.
- Accounts in BUILD_PLAN §9 (GitHub, Vercel) are needed by step 10.

## Progress

- 2026-12-14 · session 7 · plan written; approved by the user the same day ("Approve, build in a fresh session"). No steps started.
- 2026-12-14 · session 8 · steps 1–9 built and ticked; each check passed (evidence in docs/history/sessions.md, session 8). Stopped before step 10 as asked. Risks closed: pnpm 12 uses `allowBuilds` (V44); Node runs workspace `.ts` through symlinks, no tsx (V47); gitleaks-action needs no licence on a personal account. Still open: Vercel bundling the Hono entry with workspace TS (step 10).
- 2026-12-14 · session 9 · step 10 part 1: committed, pushed, draft PR #1, CI green (run 49240461894) after two fixes (gitleaks `pull-requests: read`; root `apps/api/server.ts` for Vercel entry detection). Vercel blocked: the Vercel GitHub App cannot see the repo (`repo_not_found`).

- 2026-12-14 · session 10 · step 10 part 2: Vercel previews via the CLI (token in `.env.local`) after the GitHub App link still failed. Projects `kitabo-api` and `kitabo-web` created by the Vercel MCP; first deploys went to Production as Vercel requires (user OK'd, production api has no `KITABO_ENV`). Fix commit `7b22677`: `rewriteRelativeImportExtensions` (V50) and `.vercelignore` (V51).

## Result

B01 is done. The workspace, env validation, `/health`, lint boundaries, Docker image and CI all work, and both apps run on Vercel previews.
- CI: PR #1, run 49240461894 green (check, docker, gitleaks); re-run on `7b22677` recorded in docs/history/sessions.md (s10).
- api preview: `GET https://kitabo-15yfz39bq-aaron-francis.vercel.app/health` → 200 `{"status":"ok","env":"preview","version":"4a4dd5f…","region":"fra1"}`, `cache-control: no-store`, `x-vercel-id: iad1::fra1::…`.
- web preview: `https://kitabo-n6dgr4l6x-aaron-francis.vercel.app/` → 200, renders "Kitabo".
- Not done: the projects aren't git-linked (pushes don't auto-deploy); api production still runs the first build, which crashes at import (it predates the V50 fix; a redeploy was not approved).

## What we learned

- Vercel's Node builder keeps `.ts` import specifiers; `rewriteRelativeImportExtensions` fixes it without a bundler (V50). The plan's "may need a build tool" risk didn't materialise.
- A new Vercel project's first deploy is always Production (V49), so "preview only" needs a Production deploy first.
- CLI deploys upload the working directory, so `.vercelignore` is the secret boundary (V51). A token was nearly committed to `.env.example`; it was moved to `.env.local` before any commit.
- The Vercel GitHub App selection in GitHub didn't make the repo visible to Vercel's `search_repo` in the same session; cause unknown.

## Next session

Git-link both projects when Vercel can see the repo (`vercel git connect`), then B02: "Start B02 (local Supabase + pgTAP harness). Load its context-map row, write plans/B02-…md, and stop for approval before writing code."

## Evidence from the status board

Moved word for word from memory.md on 2026-12-23 (ADR-0030).

steps 1–9 local green (s8); PR #1 CI green, run 49240461894 (s9); api preview `/health` 200 `region: fra1` (kitabo-15yfz39bq), web preview 200 (kitabo-n6dgr4l6x); CI run 49244974088 green on `7b22677` (s10)
