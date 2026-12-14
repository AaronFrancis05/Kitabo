# ADR-0002: Hono API on Vercel Functions now, the same app in Docker later

- **Status:** accepted (Gate A, 2026-12-14)
- **Date:** 2026-12-12
- **Feature(s):** B01, B06, B07, L6
- **Deciders:** user (at Gate A) + Claude session 4

## Context
- `apps/api` serves the REST API, the WhatsApp webhook, payment callbacks, the auth hook and the job worker ([flows.md](../architecture/flows.md) §1).
- The prototype must cost USD 0 while it's being built. Production later moves to a VPS with Docker (user decision, session 1).
- Facts ([facts.md](../facts.md) → Verified facts):
  - Vercel runs a Hono app exported as the default export on Vercel Functions with Fluid compute.
  - Hono runs on Node.js through `@hono/node-server` (`serve(app)`).
  - `waitUntil` from `@vercel/functions` keeps work running after the response, under the same timeout as the function. `getDeadline()` returns the invocation deadline.
  - Vercel Hobby is for non-commercial use only. Paying customers need Pro.
  - The maximum function duration per plan is still open (**Q17**).

## Decision
`apps/api` is **one Hono app with no platform imports**, plus thin entry points per platform.

1. `src/app.ts` builds the Hono app, including routes, middleware and handlers. It imports no `@vercel/*` package and no `@hono/node-server`.
2. Entry points:
   - `src/entry/vercel.ts` exports the app as the default export.
   - `src/entry/node.ts` calls `serve(app)`.
   - `src/entry/worker.ts` is a long-running loop for the VPS. It drains the same queues with the same handlers ([ADR-0003](0003-jobs-pgmq-pg-cron.md)).
3. Anything that differs by platform sits behind an adapter, chosen at the entry point. On Vercel, `Runtime` wraps `waitUntil` and `getDeadline`. On Node, `waitUntil` runs the promise directly and the deadline comes from a configured budget. The other adapters are `Queue`, `FileStore`, `Messenger`, `SpeechToText`, `PaymentProvider` and `LLM`.
4. **Node.js runtime, not Edge.** Image work uses `sharp`, a native Node module, and PDF and HMAC work needs Node APIs.
5. The api function region is pinned next to the database ([ADR-0007](0007-data-region-eu-frankfurt.md)).
6. **CI builds the api Docker image on every PR** and runs the api tests against the Node entry as well, so the VPS path never goes stale.

## Options considered
| Option | For | Against |
|---|---|---|
| **A. Hono, with a Vercel entry and a Node entry (chosen)** | One app object runs on both platforms (both verified); small; typed routes | The drain is bounded by the function's time limit (Q17); cold starts |
| B. Next.js route handlers inside `apps/web` | One deploy | Merges web and api, so secrets would sit in the web project. This breaks the CLAUDE.md boundary |
| C. Supabase Edge Functions (Deno) | Close to the database | A different runtime and deploy model. Moving to a VPS would mean self-hosting the edge runtime. Whether `sharp` and the PDF library work on Deno is unverified |
| D. Express or Fastify | Mature | Built around Node's server model. Hono's fetch-style app is what Vercel runs natively |

## Consequences
- **Good:**
  - Moving to the VPS means changing the entry point and the adapters, not the business code.
  - Tests call `app.request()` directly, with no server needed.
- **Bad / accepted risks:**
  - The drain's time budget depends on the plan's maximum duration (Q17). `getDeadline()` lets the loop stop cleanly before the limit.
  - Hobby doesn't allow commercial use: move to Pro before the first paying customer (threat-model §7, accepted risk).
- **Revisit if:** Vercel Pro's cost or limits become a problem before L6. Then move to the VPS early. The code needs no change.

- **Note (2026-12-14, s18, V64):** Vercel's Hono builder doesn't run a workspace package's `.ts` source, so the Vercel build (`apps/api/vercel.json` `buildCommand` → `pnpm run build`) bundles `src/entry/vercel.ts` with esbuild into `bundle/vercel.js`, inlining `@kitabo/*` and leaving third-party deps external; `server.ts` imports it. Docker and local runs still run the `.ts` source on Node. Only the Vercel entry changed; the decision stands.

## Verification
- **B01:**
  - `/health` answers on the Vercel preview and from `docker run` of the built image;
  - the same test file passes against `app.request()`;
  - lint fails when `src/app.ts` imports `@vercel/functions`.
- **B07:** a drain test where `Runtime.deadline()` sits 3 s ahead. The loop must stop and leave unread messages visible.
