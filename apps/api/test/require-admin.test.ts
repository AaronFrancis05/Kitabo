// B23 step 9: requireAdmin (D3, SEC-41) with tokens signed by the local test keys and a fake clock;
// plus the test-only RFC 6238 helper against the RFC's own vectors.
import { describe, expect, it } from "vitest";
import { ErrorResponse } from "@kitabo/contracts";
import { ADMIN_TOTP_MAX_AGE_S, requireAdmin } from "../src/middleware/require-admin.ts";
import { localJwks, mint } from "./auth-keys.ts";
import { testApp } from "./helpers.ts";
import { base32Decode, totp } from "./totp.ts";

const NOW_S = 1_766_400_000;
const ago = (s: number) => NOW_S - s;

async function call(claims: Record<string, unknown>) {
  const a = testApp({ jwks: localJwks });
  a.get("/v1/admin/thing", requireAdmin(ADMIN_TOTP_MAX_AGE_S, () => NOW_S * 1000), (c) => c.json({ ok: true }));
  return a.request("/v1/admin/thing", { headers: { Authorization: `Bearer ${await mint({ claims })}` } });
}

const admin = { app_metadata: { provider: "email", role: "admin" } };
const signedIn = { method: "otp", timestamp: ago(3600) };
const code = async (res: Response) => ErrorResponse.parse(await res.json()).code;

describe("requireAdmin", () => {
  it("lets an aal2 admin with a TOTP check from 1 hour ago through", async () => {
    expect((await call({ ...admin, aal: "aal2", amr: [{ method: "totp", timestamp: ago(3600) }, signedIn] })).status).toBe(200);
  });

  it("refuses an admin at aal1 with 403", async () => {
    const res = await call({ ...admin, aal: "aal1", amr: [signedIn] });
    expect(res.status).toBe(403);
    expect(await code(res)).toBe("forbidden");
  });

  it.each([
    ["no app_metadata", {}],
    ["another app role", { app_metadata: { role: "owner" } }],
    ["the Postgres role claim is not the app role", { app_metadata: {}, role: "authenticated" }],
  ])("refuses an aal2 non-admin (%s) with 403", async (_n, extra) => {
    const res = await call({ ...extra, aal: "aal2", amr: [{ method: "totp", timestamp: ago(60) }] });
    expect(res.status).toBe(403);
    expect(await code(res)).toBe("forbidden");
  });

  it("allows exactly 8 h since the TOTP check, and refuses 8 h + 1 s with 401 reauth_required", async () => {
    expect((await call({ ...admin, aal: "aal2", amr: [{ method: "totp", timestamp: ago(ADMIN_TOTP_MAX_AGE_S) }] })).status).toBe(200);
    const res = await call({ ...admin, aal: "aal2", amr: [{ method: "totp", timestamp: ago(ADMIN_TOTP_MAX_AGE_S + 1) }] });
    expect(res.status).toBe(401);
    expect(await code(res)).toBe("reauth_required");
  });

  it("refuses aal2 without a totp amr entry, and an unknown aal value", async () => {
    expect(await code(await call({ ...admin, aal: "aal2", amr: [signedIn] }))).toBe("reauth_required");
    expect(await code(await call({ ...admin, aal: "aal3", amr: [{ method: "totp", timestamp: ago(60) }] }))).toBe("forbidden");
  });
});

describe("the test-only TOTP helper", () => {
  // RFC 6238 appendix B, SHA-1: the key is the ASCII "12345678901234567890".
  const key = Buffer.from("12345678901234567890", "ascii");
  it.each([
    [59, "94287082"],
    [1111111109, "07081804"],
    [1234567890, "89005924"],
    [20000000000, "65353130"],
  ])("matches the RFC vector at T=%i", (t, want) => {
    expect(totp(key, t * 1000, 8)).toBe(want);
  });

  it("decodes base32 as Supabase gives the secret", () => {
    expect(base32Decode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ").toString("ascii")).toBe("12345678901234567890");
  });
});
