# apps/api/src/system

Privileged code: the only place that may import the Supabase secret key (formerly the service-role key) or a client built from it (invariant 2, SEC-24).

- `eslint.config.js` blocks imports of `**/system/**` from anywhere else. The one exception is `index.ts`, the facade that only `src/entry/**` may import (B07 D17).
- `scripts/check-service-role.mjs` fails CI if the key's name appears outside this folder.
- `business_id` here comes only from verified identity or the job row (SEC-26).
- `env.ts` is the only reader of the secret key (`sb_secret_…`, V60) and `INTERNAL_DRAIN_SECRET`. `db.ts` builds the client that bypasses RLS.
- `index.ts`: `buildInternalRoutes()` builds `/internal`. With bad system env, only `/internal` fails closed.
- `internal-auth.ts`, `internal-routes.ts`: `POST /internal/jobs/drain`, verified before parsing (HMAC over `ts.nonce.body`, ±60 s, nonce kept 5 min; SEC-36).
- `jobs/`: the `Queue` adapter (`PgmqQueue`, `MemoryQueue`), the backoff, the job registry (Zod payloads with ids only), the drain loop and `kickDrain`. Handlers must be idempotent by a natural key (invariant 8).
