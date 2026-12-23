import type { UserDb } from "./db.ts";
import type { Logger } from "./log.ts";

/** One authentication the session went through, from the token's `amr` claim: method + epoch seconds. */
export interface AmrEntry {
  method: string;
  at: number;
}

/** The verified caller, set by the auth middleware. `token` is forwarded to PostgREST only. */
export interface AuthUser {
  id: string;
  token: string;
  /** The verified token's `amr`, well-formed entries only (B23 D7: session age comes from here). */
  amr: readonly AmrEntry[];
  /** The verified token's `aal` (`aal2` after a TOTP check), or null if absent or unknown. */
  aal: "aal1" | "aal2" | null;
  /** `app_metadata.role` from the verified token, writable only with the secret key (B23 D3). */
  appRole: string | null;
}

/** Hono's per-request variables. Every middleware and route types its Context with this. */
export interface AppEnv {
  Variables: {
    requestId: string;
    log: Logger;
    user: AuthUser;
    db: UserDb;
  };
}
