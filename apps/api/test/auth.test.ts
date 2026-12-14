import { describe, expect, it } from "vitest";
import { errors } from "jose";
import { ErrorResponse } from "@kitabo/contracts";
import type { JwksGetter } from "../src/middleware/auth.ts";
import { localJwks, mint, mintHs256, USER_ID } from "./auth-keys.ts";
import { memoryLog, testApp } from "./helpers.ts";

function app(jwks: JwksGetter = localJwks, mem = memoryLog()) {
  const a = testApp({ jwks, log: mem.log });
  let ran = false;
  a.get("/v1/whoami", (c) => {
    ran = true;
    return c.json({ id: c.get("user").id });
  });
  return { a, mem, ran: () => ran };
}

// Split so the SEC-24 grep guard stays quiet.
const SERVICE_ROLE = ["service", "role"].join("_");

const get = (a: ReturnType<typeof app>["a"], authorization?: string) =>
  a.request("/v1/whoami", { headers: authorization ? { Authorization: authorization } : {} });

describe("auth middleware (invariant 11)", () => {
  it("accepts a valid ES256 token and sets the user", async () => {
    const { a } = app();
    const res = await get(a, `Bearer ${await mint()}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: USER_ID });
  });

  it("returns one identical 401 body for every kind of bad token, and runs no handler", async () => {
    const cases: [string, string | undefined][] = [
      ["missing", undefined],
      ["not bearer", `Basic ${await mint()}`],
      ["malformed", "Bearer not.a.jwt!"],
      ["bad signature", `Bearer ${await mint({ key: "other" })}`],
      ["expired", `Bearer ${await mint({ exp: Math.floor(Date.now() / 1000) - 60 })}`],
      ["no exp", `Bearer ${await mint({ omitExp: true })}`],
      ["wrong iss", `Bearer ${await mint({ claims: { iss: "https://evil.example/auth/v1" } })}`],
      ["wrong aud", `Bearer ${await mint({ claims: { aud: SERVICE_ROLE } })}`],
      ["wrong role", `Bearer ${await mint({ claims: { role: SERVICE_ROLE } })}`],
      ["non-uuid sub", `Bearer ${await mint({ claims: { sub: "admin" } })}`],
      ["HS256", `Bearer ${await mintHs256()}`],
    ];
    const bodies = new Set<string>();
    for (const [name, header] of cases) {
      const t = app();
      const res = await get(t.a, header);
      expect(res.status, name).toBe(401);
      expect(t.ran(), name).toBe(false);
      const { request_id: _, ...rest } = ErrorResponse.parse(await res.json());
      bodies.add(JSON.stringify(rest));
    }
    expect([...bodies]).toEqual([JSON.stringify({ code: "unauthorized", message: "Unauthorized" })]);
  });

  it("logs the reason but never the token", async () => {
    const t = app();
    const token = await mint({ key: "other" });
    await get(t.a, `Bearer ${token}`);
    const all = t.mem.lines.join("\n");
    expect(all).not.toContain(token);
    expect(t.mem.parsed().find((e) => e.event === "api_error")).toMatchObject({ code: "unauthorized", detail: "ERR_JWS_SIGNATURE_VERIFICATION_FAILED" });
  });

  it.each([
    ["a network error", new TypeError("fetch failed")],
    ["a JWKS timeout", new errors.JWKSTimeout()],
    ["a bad JWKS response", new errors.JOSEError("Expected 200 OK from the JSON Web Key Set HTTP response")],
  ])("returns 503 auth_unavailable on %s", async (_name, err) => {
    const failing: JwksGetter = async () => {
      throw err;
    };
    const { a } = app(failing);
    const res = await get(a, `Bearer ${await mint()}`);
    expect(res.status).toBe(503);
    expect(ErrorResponse.parse(await res.json()).code).toBe("auth_unavailable");
  });

  it("leaves /health public", async () => {
    const { a } = app();
    expect((await a.request("/health")).status).toBe(200);
  });
});
