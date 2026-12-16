// B19 · The Auth admin calls onboarding needs (plan D3, V91). Lives under system/** because it
// uses the secret-key client (invariant 2, SEC-24). No personal data reaches Auth: the user has
// no phone and a synthetic, undeliverable `.invalid` email derived from its id (RFC 2606).
import { isAuthApiError, type SupabaseClient } from "@supabase/supabase-js";

/** The synthetic email for a WhatsApp-onboarded Auth user (D3). */
export const waAuthEmail = (id: string) => `${id}@wa.kitabo.invalid`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class AuthAdminError extends Error {
  readonly op: string;
  readonly status: number | null;
  readonly code: string | null;
  constructor(op: string, status: number | null, code: string | null) {
    super(`auth admin: ${op} failed (${status ?? "-"} ${code ?? "-"})`);
    this.name = "AuthAdminError";
    this.op = op;
    this.status = status;
    this.code = code;
  }
}

export interface AuthAdmin {
  /**
   * Makes sure the Auth user `id` exists. Safe to repeat with the same id: a retry after a crash
   * gets 422 `email_exists`, and the user is then read back by id before it counts as done.
   */
  ensureWaUser(id: string): Promise<"created" | "exists">;
}

export function createAuthAdmin(db: SupabaseClient): AuthAdmin {
  return {
    async ensureWaUser(id) {
      if (!UUID.test(id)) throw new AuthAdminError("createUser", null, "bad_id");
      const { error } = await db.auth.admin.createUser({
        id,
        email: waAuthEmail(id),
        email_confirm: true,
        app_metadata: { source: "wa_onboarding" },
      });
      if (!error) return "created";
      if (!isAuthApiError(error) || error.code !== "email_exists") {
        throw new AuthAdminError("createUser", isAuthApiError(error) ? error.status : null, error.code ?? null);
      }
      // The email is derived from the id, so it can only be ours; check anyway.
      const got = await db.auth.admin.getUserById(id);
      if (got.error || got.data.user?.id !== id) {
        throw new AuthAdminError("getUserById", isAuthApiError(got.error) ? got.error.status : null, got.error?.code ?? "mismatch");
      }
      return "exists";
    },
  };
}
