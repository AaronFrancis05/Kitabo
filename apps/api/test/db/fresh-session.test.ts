// B23 step 10: requireFreshSession on REAL local GoTrue sessions: an email + password sign-in (`amr`
// `password`) and mailed links (`email/signup` and `recovery` with PKCE, as the web uses them, V252; `otp` without, V120). A Google
// session (`oauth`) can't be made locally without a browser; step 14 checks it live. Run with `pnpm test:api-db` after `pnpm db:start`.
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ErrorResponse } from "@kitabo/contracts";
import { FRESH_SESSION_S, requireFreshSession } from "../../src/middleware/fresh-session.ts";
import { authUser, localApp, localStack, mailedClient, passwordClient, signInClient } from "./helpers.ts";

const WEB = "http://localhost:3001";
/** How far the fresh-session guard's clock runs ahead of the real one. */
let clockAheadMs = 0;
let app: ReturnType<typeof localApp>["app"];
let sessions: Record<"password" | "otp" | "email/signup" | "recovery", SupabaseClient>;

beforeAll(async () => {
  const stack = localStack();
  app = localApp(stack).app;
  // A guarded test-only route; added before any request, because Hono's router can't take routes
  // once it has matched one.
  app.post("/v1/test/fresh", requireFreshSession(FRESH_SESSION_S, () => Date.now() + clockAheadMs), (c) => c.json({ ok: true }));
  sessions = {
    password: await passwordClient(stack, "fresh-password"),
    otp: await signInClient(stack, (await authUser(stack, "fresh-session")).email),
    "email/signup": await mailedClient(stack, "signup"),
    recovery: await mailedClient(stack, "recovery"),
  };
}, 120_000);

const guarded = (token: string) => app.request("/v1/test/fresh", { method: "POST", headers: { Authorization: `Bearer ${token}`, Origin: WEB } });

const amrOf = (accessToken: string) =>
  (JSON.parse(Buffer.from(accessToken.split(".")[1]!, "base64url").toString()) as { amr: { method: string; timestamp: number }[] }).amr;

describe("requireFreshSession on a real GoTrue session", { timeout: 120_000 }, () => {
  it.each(["password", "otp", "email/signup", "recovery"] as const)("%s: passes a fresh sign-in, refuses it after 16 minutes, and a refresh doesn't make it fresh again", async (method) => {
    const web = sessions[method];
    const session = (await web.auth.getSession()).data.session!;
    expect(amrOf(session.access_token).map((a) => a.method)).toEqual([method]);
    clockAheadMs = 0;
    expect((await guarded(session.access_token)).status).toBe(200);

    clockAheadMs = (FRESH_SESSION_S + 60) * 1000;
    try {
      const stale = await guarded(session.access_token);
      expect(stale.status).toBe(401);
      expect(ErrorResponse.parse(await stale.json()).code).toBe("reauth_required");

      // GoTrue keeps the sign-in time through a refresh (D7), so the refreshed token is just as stale.
      const refreshed = await web.auth.refreshSession();
      expect(refreshed.error).toBeNull();
      const next = refreshed.data.session!.access_token;
      expect(next).not.toBe(session.access_token);
      expect(amrOf(next)).toEqual(amrOf(session.access_token));
      expect((await guarded(next)).status).toBe(401);
      clockAheadMs = 0;
      expect((await guarded(next)).status).toBe(200);
    } finally {
      clockAheadMs = 0;
    }
  });
});
