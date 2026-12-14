// The system client: bypasses RLS. Only system paths (webhooks, job drain, hooks) use it,
// and they take business_id only from verified identity or the job row (SEC-26). Unused until B07.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ApiEnv } from "../env.ts";
import type { SystemEnv } from "./env.ts";

export function createSystemDb(env: Pick<ApiEnv, "SUPABASE_URL">, system: SystemEnv): SupabaseClient {
  return createClient(env.SUPABASE_URL, system.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
