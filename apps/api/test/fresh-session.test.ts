// B23 step 8: requireFreshSession (D7). Tokens are signed with the local test keys; the clock is fake.
import { describe, expect, it } from "vitest";
import { ErrorResponse } from "@kitabo/contracts";
import { parseAmr } from "../src/middleware/auth.ts";
import { FRESH_SESSION_S, lastAuthAt, requireFreshSession } from "../src/middleware/fresh-session.ts";
import { localJwks, mint } from "./auth-keys.ts";
import { testApp } from "./helpers.ts";

const NOW_S = 1_766_400_000; // a fixed "now" for the guard; jose checks exp on the real clock
const ago = (s: number) => NOW_S - s;

async function call(amr: unknown, path = "/v1/guarded") {
  const a = testApp({ jwks: localJwks });
  a.post("/v1/guarded", requireFreshSession(FRESH_SESSION_S, () => NOW_S * 1000), (c) => c.json({ ok: true }));
  a.get("/v1/plain", (c) => c.json({ amr: c.get("user").amr }));
  const claims = amr === undefined ? {} : { amr };
  return a.request(path, { method: path === "/v1/guarded" ? "POST" : "GET", headers: { Authorization: `Bearer ${await mint({ claims })}` } });
}

const code = async (res: Response) => ErrorResponse.parse(await res.json()).code;

describe("requireFreshSession", () => {
  it("lets a WhatsApp sign-in (amr otp) from 1 minute ago through", async () => {
    expect((await call([{ method: "otp", timestamp: ago(60) }])).status).toBe(200);
  });

  it("allows exactly 15 minutes, and refuses 15 minutes + 1 s with 401 reauth_required", async () => {
    expect((await call([{ method: "otp", timestamp: ago(FRESH_SESSION_S) }])).status).toBe(200);
    const res = await call([{ method: "otp", timestamp: ago(FRESH_SESSION_S + 1) }]);
    expect(res.status).toBe(401);
    expect(await code(res)).toBe("reauth_required");
  });

  it("uses the latest otp entry, so signing in again makes the session fresh", async () => {
    expect((await call([{ method: "otp", timestamp: ago(7200) }, { method: "otp", timestamp: ago(30) }])).status).toBe(200);
  });

  it("does not count other methods: a recent totp on an old sign-in still needs a new sign-in", async () => {
    const res = await call([{ method: "otp", timestamp: ago(3600) }, { method: "totp", timestamp: ago(10) }]);
    expect(await code(res)).toBe("reauth_required");
    expect(await code(await call([{ method: "password", timestamp: ago(10) }]))).toBe("reauth_required");
  });

  it.each([
    ["no amr", undefined],
    ["amr not a list", "otp"],
    ["an entry without a timestamp", [{ method: "otp" }]],
    ["a string timestamp", [{ method: "otp", timestamp: String(ago(10)) }]],
    ["a fractional timestamp", [{ method: "otp", timestamp: ago(10) + 0.5 }]],
  ])("refuses %s with reauth_required, never a 500", async (_name, amr) => {
    const res = await call(amr);
    expect(res.status).toBe(401);
    expect(await code(res)).toBe("reauth_required");
  });

  it("leaves unguarded /v1 routes alone: a token without amr still passes auth", async () => {
    const res = await call(undefined, "/v1/plain");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ amr: [] });
  });
});

describe("parseAmr and lastAuthAt", () => {
  it("keeps well-formed entries only, at most 16", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ method: "otp", timestamp: 1000 + i }));
    expect(parseAmr(many)).toHaveLength(16);
    expect(parseAmr([{ method: "otp", timestamp: 5 }, { method: "OTP!", timestamp: 6 }, null, { method: "totp", timestamp: -1 }])).toEqual([{ method: "otp", at: 5 }]);
  });

  it("finds the latest entry for a method, or null", () => {
    const amr = [{ method: "otp", at: 10 }, { method: "totp", at: 30 }, { method: "otp", at: 20 }];
    expect(lastAuthAt(amr, "otp")).toBe(20);
    expect(lastAuthAt(amr, "password")).toBeNull();
  });
});
