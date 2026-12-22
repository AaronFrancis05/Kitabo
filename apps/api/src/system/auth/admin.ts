// B19 · The Auth admin calls onboarding needs (plan D3, V91). Lives under system/** because it
// uses the secret-key client (invariant 2, SEC-24). No personal data reaches Auth: the user has
// no phone and a synthetic, undeliverable `.invalid` email derived from its id (RFC 2606).
import { isAuthApiError, type SupabaseClient } from "@supabase/supabase-js";
import { ADMIN_ROLE } from "../../middleware/require-admin.ts";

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
  /**
   * B23 D4: a Supabase magic-link `token_hash` for user `id`, valid `auth.email.otp_expiry` (60 s,
   * V111). The email is the one Auth holds for that id, and it must be `waAuthEmail(id)`: never an
   * email from a caller, because generate_link creates a user for an unknown email (V111).
   */
  mintSigninHash(id: string): Promise<string>;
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

    async mintSigninHash(id) {
      if (!UUID.test(id)) throw new AuthAdminError("getUserById", null, "bad_id");
      const got = await db.auth.admin.getUserById(id);
      const user = got.data.user;
      if (got.error || user?.id !== id) {
        throw new AuthAdminError("getUserById", isAuthApiError(got.error) ? got.error.status : null, got.error?.code ?? "mismatch");
      }
      // Only a WhatsApp-onboarded user's own synthetic email, read back from Auth just now.
      if (user.email !== waAuthEmail(id)) throw new AuthAdminError("mintSigninHash", null, "not_wa_user");
      const link = await db.auth.admin.generateLink({ type: "magiclink", email: user.email });
      const hash = link.data.properties?.hashed_token;
      if (link.error || !hash || link.data.user?.id !== id) {
        throw new AuthAdminError("generateLink", isAuthApiError(link.error) ? link.error.status : null, link.error?.code ?? "no_hash");
      }
      return hash;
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
