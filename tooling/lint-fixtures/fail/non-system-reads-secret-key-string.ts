// @lint-path: apps/web/src/env.ts
// @expect: no-restricted-syntax
export const key = process.env["SUPABASE_SERVICE_ROLE_KEY"] ?? "sb_secret_pasted";
