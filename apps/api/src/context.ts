import type { UserDb } from "./db.ts";
import type { Logger } from "./log.ts";

/** The verified caller, set by the auth middleware. `token` is forwarded to PostgREST only. */
export interface AuthUser {
  id: string;
  token: string;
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
