// B23 · The Auth admin calls (ADR-0023): read the email address the Connect question masks, and grant the
// admin role. Lives under system/** because it uses the secret-key client (invariant 2, SEC-24). The bot
// never creates Auth users.
import { isAuthApiError, type SupabaseClient } from "@supabase/supabase-js";
import { ADMIN_ROLE } from "../../middleware/require-admin.ts";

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
   * B23: the user's email address, to mask in the Connect question. Read each time and never stored or
   * logged; errors carry no address (invariant 12).
   */
  emailOf(id: string): Promise<string>;
  /**
   * B23 D3: makes user `id` an admin (`app_metadata.role = "admin"`, writable only with the secret
   * key). The audit rows are written first, one per business the user belongs to (s88), and a user
   * with no membership is refused, so a grant never exists without a record (invariant 13). If Auth
   * then fails, the rows stand for an attempted grant and the caller reports the failure. A user who
   * is already an admin is left alone, with no new row. Takes effect at the user's next token refresh.
   */
  grantAdmin(id: string): Promise<"granted" | "already_admin">;
}

export function createAuthAdmin(db: SupabaseClient): AuthAdmin {
  return {
    async emailOf(id) {
      if (!UUID.test(id)) throw new AuthAdminError("getUserById", null, "bad_id");
      const got = await db.auth.admin.getUserById(id);
      const user = got.data.user;
      if (got.error || user?.id !== id) {
        throw new AuthAdminError("getUserById", isAuthApiError(got.error) ? got.error.status : null, got.error?.code ?? "mismatch");
      }
      if (!user.email) throw new AuthAdminError("getUserById", null, "no_email");
      return user.email;
    },

    async grantAdmin(id) {
      if (!UUID.test(id)) throw new AuthAdminError("getUserById", null, "bad_id");
      const got = await db.auth.admin.getUserById(id);
      const user = got.data.user;
      if (got.error || user?.id !== id) {
        throw new AuthAdminError("getUserById", isAuthApiError(got.error) ? got.error.status : null, got.error?.code ?? "mismatch");
      }
      if (user.app_metadata?.role === ADMIN_ROLE) return "already_admin";
      const audit = await db.rpc("admin_grant_audit", { p_user_id: id });
      if (audit.error) {
        throw new AuthAdminError("admin_grant_audit", null, audit.error.code === "P0002" ? "no_membership" : (audit.error.code ?? null));
      }
      const upd = await db.auth.admin.updateUserById(id, { app_metadata: { ...user.app_metadata, role: ADMIN_ROLE } });
      if (upd.error || upd.data.user?.app_metadata?.role !== ADMIN_ROLE) {
        throw new AuthAdminError("updateUserById", isAuthApiError(upd.error) ? upd.error.status : null, upd.error?.code ?? "not_set");
      }
      return "granted";
    },
  };
}
