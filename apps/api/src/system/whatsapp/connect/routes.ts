// B23 · Connect WhatsApp from the web (ADR-0023 §2): start, status, disconnect. Mounted at
// /v1/whatsapp after the JWT check. The person is `user.id` from the verified token only (invariant 1);
// the shop in the start body counts only after the person's role in it is checked, here as the user
// (RLS) and again inside `private.wa_connect_start`. The number is linked later, by the claim and the
// Yes tap in wa.ingest, never here. The plain code goes to the caller and nowhere else (invariant 12).
import { Hono } from "hono";
import {
  ConnectParams,
  ConnectStartRequest,
  ConnectStartResponse,
  ConnectStatus,
  type ConnectStatusResponse,
  type DisconnectResponse,
} from "@kitabo/contracts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { AppEnv } from "../../../context.ts";
import type { UserDbFactory } from "../../../db.ts";
import { ApiError } from "../../../errors.ts";
import { FRESH_SESSION_S, requireFreshSession } from "../../../middleware/fresh-session.ts";
import { rateLimitUser } from "../../../middleware/rate-limit.ts";
import { userDb } from "../../../middleware/user-db.ts";
import { CODE_TTL_S, formatCode, newCode, sha256, waMeUrl } from "./code.ts";
import { bytea, connectRpc, ConnectStoreError } from "./rpc.ts";

/** Who may connect a number to a shop. The database function checks the same list. */
const CONNECT_ROLES: readonly string[] = ["owner", "staff"];
/** Draws before giving up. A clash is about 1 in 10^12 per live code; more than one means a bug. */
const CODE_DRAWS = 3;

const StartAnswer = z.discriminatedUnion("result", [
  z.object({ result: z.literal("ok"), id: z.uuid() }),
  z.object({ result: z.literal("not_member") }),
  z.object({ result: z.literal("already_connected") }),
  z.object({ result: z.literal("code_taken") }),
]);
export type StartResult = z.infer<typeof StartAnswer>;
const DisconnectAnswer = z.object({ result: z.enum(["ok", "not_connected"]) });

/** The database side. Every `userId` must come from the verified JWT. */
export interface ConnectStore {
  start(userId: string, businessId: string, codeHash: Buffer, expiresAt: Date): Promise<StartResult>;
  status(id: string, userId: string): Promise<ConnectStatus>;
  disconnect(userId: string): Promise<"ok" | "not_connected">;
}

export { ConnectStoreError };

export function createConnectStore(db: SupabaseClient): ConnectStore {
  return {
    start: (userId, businessId, codeHash, expiresAt) =>
      connectRpc(
        db,
        "wa_connect_start",
        { p_user_id: userId, p_business_id: businessId, p_code_hash: bytea(codeHash), p_expires_at: expiresAt.toISOString() },
        StartAnswer,
      ),
    status: (id, userId) => connectRpc(db, "wa_connect_status", { p_id: id, p_user_id: userId }, ConnectStatus),
    disconnect: async (userId) => (await connectRpc(db, "wa_disconnect", { p_user_id: userId }, DisconnectAnswer)).result,
  };
}

export interface ConnectRouteDeps {
  store: ConnectStore;
  /** The user's own client, for the budgets (SEC-04) and the role check (SEC-17). */
  userDb: UserDbFactory;
  rateLimitKeySecret: string;
  /** WA_BOT_NUMBER: digits only, for the wa.me link. */
  botNumber: string;
  now: () => number;
  /** Tests only: a fixed code. */
  drawCode?: () => string;
}

/** Mounted at /v1/whatsapp, after auth(). */
export function connectRoutes(deps: ConnectRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const drawCode = deps.drawCode ?? (() => newCode());
  const db = userDb(deps.userDb);

  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });

  // SEC-10: a sign-in under 15 minutes old. 5 starts per person per 15 min, failed ones included.
  app.post(
    "/connect",
    requireFreshSession(FRESH_SESSION_S, deps.now),
    db,
    rateLimitUser(deps.rateLimitKeySecret, "wa-connect"),
    async (c) => {
      let raw: unknown;
      try {
        raw = await c.req.json();
      } catch {
        throw new ApiError("invalid_request", { detail: "connect: body is not JSON" });
      }
      const body = ConnectStartRequest.safeParse(raw);
      if (!body.success) throw new ApiError("invalid_request", { detail: "connect: business_id" });
      const businessId = body.data.business_id;

      // The same answers as requireRole, which reads the shop from the path: 404 for a stranger.
      const role = await c.get("db").myRole(businessId);
      if (role === null) throw new ApiError("not_found", { detail: "connect: not a member" });
      if (!CONNECT_ROLES.includes(role)) throw new ApiError("forbidden", { detail: `connect: role ${role}` });

      const userId = c.get("user").id;
      const expiresAt = new Date(deps.now() + CODE_TTL_S * 1000);
      for (let draw = 0; draw < CODE_DRAWS; draw++) {
        const code = drawCode();
        const out = await deps.store.start(userId, businessId, sha256("code", code), expiresAt);
        if (out.result === "code_taken") continue;
        if (out.result === "already_connected") throw new ApiError("already_connected", { detail: "connect: has a number" });
        // The role was lost between the two checks.
        if (out.result === "not_member") throw new ApiError("forbidden", { detail: "connect: refused by the database" });
        const res: ConnectStartResponse = ConnectStartResponse.parse({
          connect_id: out.id,
          code: formatCode(code),
          wa_me_url: waMeUrl(deps.botNumber, code),
          expires_at: expiresAt.toISOString(),
        });
        return c.json(res, 201);
      }
      throw new ConnectStoreError("wa_connect_start: no free code");
    },
  );

  // The waiting page polls this. Another person's id reads as expired, like an unknown one.
  app.get("/connect/:id", db, rateLimitUser(deps.rateLimitKeySecret, "read"), async (c) => {
    const params = ConnectParams.safeParse(c.req.param());
    if (!params.success) throw new ApiError("invalid_request", { detail: "connect: id" });
    const res: ConnectStatusResponse = { status: await deps.store.status(params.data.id, c.get("user").id) };
    return c.json(res);
  });

  // No fresh sign-in needed: it only takes access away, and a lost phone shouldn't wait on it (SEC-10).
  app.delete("/connection", db, rateLimitUser(deps.rateLimitKeySecret, "write"), async (c) => {
    const out = await deps.store.disconnect(c.get("user").id);
    const res: DisconnectResponse = { status: out === "ok" ? "disconnected" : "not_connected" };
    return c.json(res);
  });

  return app;
}
