# apps/api/src/system

Privileged code: the only place that may import the Supabase service-role key or a client built from it (invariant 2, SEC-24).

- `eslint.config.js` blocks imports of `**/system/**` from anywhere else.
- `scripts/check-service-role.mjs` fails CI if the key's name appears outside this folder.
- `business_id` here comes only from verified identity or the job row (SEC-26).

Empty until B06/B07.
