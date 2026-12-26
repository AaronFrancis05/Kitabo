// Per-request database access as the signed-in user (ADR-0004, invariant 1). Every query runs
// through PostgREST with the user's own token, so RLS decides what they see. A client is built
// per request and never cached or shared between users.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AuthUser } from "./context.ts";
import type { ApiEnv } from "./env.ts";

export type MemberRole = "owner" | "staff" | "accountant" | "sacco_viewer";

export interface RateLimitResult {
  allowed: boolean;
  retryAfterS: number;
}

/** A transaction row as read for the API. Money arrives as text (V53), never a JSON number. */
export interface TransactionRow {
  id: string;
  business_id: string;
  kind: string;
  direction: "in" | "out";
  amount_minor_text: string;
  currency: string;
  occurred_at: string;
  business_date: string;
  status: string;
  confidence_bp: number;
}

/** The caller, as `GET /v1/me` reads them. */
export interface Me {
  shops: { business_id: string; name: string; role: MemberRole }[];
  phoneMasked: string | null;
}

/** What routes may ask of the database. Unit tests swap in a fake. */
export interface UserDb {
  /** The caller's role in the business, or null if not a member (RLS: own row only). */
  myRole(businessId: string): Promise<MemberRole | null>;
  me(): Promise<Me>;
  rateLimitHit(keyHash: string, limit: number, windowS: number): Promise<RateLimitResult>;
  transaction(businessId: string, id: string): Promise<TransactionRow | null>;
  /** A short-lived link to one report PDF, signed as the user, so the bucket's own policy decides too (SEC-30). */
  reportUrl(path: string, expiresInS: number): Promise<string>;
}

export type UserDbFactory = (user: AuthUser) => UserDb;

/** A database call failed. The message is for logs only and is never sent to the client. */
export class DbError extends Error {
  override name = "DbError";
}

const TXN_COLUMNS =
  "id,business_id,kind,direction,amount_minor_text:amount_minor::text,currency,occurred_at,business_date,status,confidence_bp";

type Create = typeof createClient;

export function supabaseUserDb(env: Pick<ApiEnv, "SUPABASE_URL" | "SUPABASE_PUBLISHABLE_KEY">, create: Create = createClient): UserDbFactory {
  return (user) => {
    const client: SupabaseClient = create(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
      global: { headers: { Authorization: `Bearer ${user.token}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    return {
      async myRole(businessId) {
        const { data, error } = await client
          .from("memberships")
          .select("role")
          .eq("business_id", businessId)
          .eq("profile_id", user.id)
          .maybeSingle();
        if (error) throw new DbError(`memberships: ${error.code}`);
        return (data?.role as MemberRole | undefined) ?? null;
      },
      async me() {
        // Never `select *`: profiles also holds the phone's hash (invariant 12).
        const [memberships, profile] = await Promise.all([
          // An owner may read the shop's other memberships too, so the filter matters here.
          client.from("memberships").select("business_id,role,businesses(name)").eq("profile_id", user.id).order("created_at"),
          client.from("profiles").select("phone_masked").eq("id", user.id).maybeSingle(),
        ]);
        if (memberships.error) throw new DbError(`memberships: ${memberships.error.code}`);
        if (profile.error) throw new DbError(`profiles: ${profile.error.code}`);
        const rows = memberships.data as unknown as { business_id: string; role: MemberRole; businesses: { name: string } }[];
        return {
          shops: rows.map((r) => ({ business_id: r.business_id, name: r.businesses.name, role: r.role })),
          phoneMasked: (profile.data?.phone_masked as string | null | undefined) ?? null, // no profile before setup
        };
      },
      async rateLimitHit(keyHash, limit, windowS) {
        const { data, error } = await client.rpc("rate_limit_hit", { p_key_hash: keyHash, p_limit: limit, p_window_s: windowS });
        if (error) throw new DbError(`rate_limit_hit: ${error.code}`);
        const row = (Array.isArray(data) ? data[0] : data) as { allowed?: unknown; retry_after_s?: unknown } | undefined;
        if (typeof row?.allowed !== "boolean" || typeof row.retry_after_s !== "number") throw new DbError("rate_limit_hit: bad shape");
        return { allowed: row.allowed, retryAfterS: row.retry_after_s };
      },
      async transaction(businessId, id) {
        const { data, error } = await client
          .from("transactions")
          .select(TXN_COLUMNS)
          .eq("business_id", businessId)
          .eq("id", id)
          .maybeSingle();
        if (error) throw new DbError(`transactions: ${error.code}`);
        return (data as TransactionRow | null) ?? null;
      },
      async reportUrl(path, expiresInS) {
        const { data, error } = await client.storage.from("reports").createSignedUrl(path, expiresInS);
        if (error) throw new DbError(`reports url: ${error.name}`);
        return data.signedUrl;
      },
    };
  };
}
