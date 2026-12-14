// @lint-path: apps/api/src/routes/webhook.ts
// @expect: no-restricted-imports
import { adminClient } from "../system/supabase-admin.ts";
export const x = adminClient;
