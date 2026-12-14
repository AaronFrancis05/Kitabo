# ADR-0001: One repository, pnpm workspaces

- **Status:** accepted (Gate A, 2026-12-14)
- **Date:** 2026-12-12
- **Feature(s):** B01 (built), every later feature (follows it)
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- The user asked for a separate frontend and backend that share only typed contracts ([BUILD_PLAN](../BUILD_PLAN.md) §2).
- One developer builds everything, one feature per PR. A change to an API shape usually touches the contract, the api and the web app together.
- CI must build Docker images from day one, so the later move to a VPS stays possible ([ADR-0002](0002-hono-api-vercel-now-docker-later.md)).
- Facts ([facts.md](../facts.md) → Verified facts):
  - this machine has Node v24.22.0 and pnpm 12.15.0;
  - Vercel can link several projects in one monorepo with `vercel link --repo`.

## Decision
One git repository with pnpm workspaces (`apps/*`, `packages/*`), laid out as in BUILD_PLAN §2.

1. **Allowed imports.** CI enforces these with ESLint `no-restricted-imports` rules and fails on a violating fixture.

   | Package | May import |
   |---|---|
   | `packages/contracts` | only `zod` |
   | `packages/domain` | nothing internal (pure: no I/O, no clock, no env) |
   | `packages/country-packs` | `domain` types only |
   | `packages/ai` | `domain`, `country-packs` |
   | `apps/api` | `contracts`, `domain`, `ai`, `country-packs` |
   | `apps/web` | `contracts`, `tokens`, `icons`, and only the display helpers of `domain` (money and date formatting) |

   Nothing imports from `apps/*`.
2. Internal packages are consumed as TypeScript source with `workspace:*`. Nothing is published to npm.
3. There is one committed `pnpm-lock.yaml`. Install scripts are blocked by default through `onlyBuiltDependencies` (SEC-43).
4. Tasks run from root scripts with `pnpm -r` and `--filter`. **No build-cache tool** (Turborepo or Nx) for now. Adding one takes a new ADR, and the trigger is a CI run longer than 10 minutes.
5. Two Vercel projects (`web` and `api`) deploy from this one repository, each with its own root directory. CI builds the Docker images from the same commit.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. One repo, pnpm workspaces (chosen)** | A contract change and both sides of it land in one PR; one CI; one lint config; pnpm is already installed | Both Vercel projects may rebuild on every push (B01 checks how much build time that wastes) |
| B. Two repos plus a published contracts package | Hard separation | Contract versions drift between repos; every API change needs a package release; two CIs |
| C. One Next.js app with API routes | Fewest moving parts | Breaks the separation the user asked for; puts secrets in the web project; the job worker has no natural home on a VPS |
| D. Monorepo with Turborepo or Nx from day one | Build caching | Another tool and config to learn and maintain; nothing yet is slow enough to need it |

## Consequences
- **Good:**
  - Changes are atomic across contract, api and web.
  - The import rules make the architecture boundaries in CLAUDE.md checkable by a machine, not just by review.
- **Bad / accepted risks:**
  - The repository grows with every package.
  - CI time grows with it. Rule 4 sets the trigger for doing something about it.
- **Revisit if:** CI takes longer than 10 minutes, or a second developer needs to work on only one app.

## Verification
- **B01 done-when:**
  - `pnpm -r typecheck` and `pnpm -r lint` pass;
  - a fixture where `apps/web` imports `apps/api` or `packages/ai` fails lint;
  - both apps deploy as Vercel previews.
- Evidence (the commands and their output) goes into memory.md.
