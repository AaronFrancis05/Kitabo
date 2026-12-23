import { describe, expect, it, vi } from "vitest";
import type { createClient } from "@supabase/supabase-js";
import { ErrorResponse } from "@kitabo/contracts";
import { supabaseUserDb } from "../src/db.ts";
import { LIMITS, rateKey } from "../src/limits.ts";
import { rateLimitBusiness, rateLimitIp, rateLimitUser, type RateLimitHit } from "../src/middleware/rate-limit.ts";
import { requireRole } from "../src/middleware/require-role.ts";
import { userDb } from "../src/middleware/user-db.ts";
import { localJwks, mint, USER_ID } from "./auth-keys.ts";
import { fakeDb } from "./fake-db.ts";
import { TEST_ENV_SOURCE, testApp } from "./helpers.ts";

const SECRET = TEST_ENV_SOURCE.RATE_LIMIT_KEY_SECRET;
const BIZ = "11111111-1111-4111-8111-111111111111";

function setup(opts: Parameters<typeof fakeDb>[0] = { roles: { [BIZ]: "owner" } }) {
  const fake = fakeDb(opts);
  const a = testApp({ jwks: localJwks });
  a.get(
    "/v1/businesses/:businessId/thing",
    userDb(fake.factory),
    rateLimitUser(SECRET, "read"),
    requireRole(["owner"]),
    rateLimitBusiness(SECRET),
    (c) => c.json({ ok: true }),
  );
  return { a, fake };
}

describe("rate limits (SEC-04)", () => {
  it("allows the limit, refuses limit + 1 with 429 and Retry-After, then allows in the next window", async () => {
    const { a, fake } = setup();
    const headers = { Authorization: `Bearer ${await mint()}` };
    for (let i = 0; i < LIMITS.userRead.limit; i++) {
      expect((await a.request(`/v1/businesses/${BIZ}/thing`, { headers })).status).toBe(200);
    }
    const res = await a.request(`/v1/businesses/${BIZ}/thing`, { headers });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe(String(LIMITS.userRead.windowS));
    expect(ErrorResponse.parse(await res.json()).code).toBe("rate_limited");
    fake.nextWindow();
    expect((await a.request(`/v1/businesses/${BIZ}/thing`, { headers })).status).toBe(200);
  });

  it("fails closed with 503 when the store errors", async () => {
    const { a } = setup({ roles: { [BIZ]: "owner" }, failRateLimit: true });
    const res = await a.request(`/v1/businesses/${BIZ}/thing`, { headers: { Authorization: `Bearer ${await mint()}` } });
    expect(res.status).toBe(503);
    expect(ErrorResponse.parse(await res.json()).code).toBe("rate_limit_unavailable");
  });

  it("stores only HMAC keys, and a non-member spends no business budget", async () => {
    const { a, fake } = setup({ roles: {} });
    await a.request(`/v1/businesses/${BIZ}/thing`, { headers: { Authorization: `Bearer ${await mint()}` } });
    expect(fake.keys).toEqual([await rateKey(SECRET, "user-read", USER_ID)]);
    for (const k of fake.keys) {
      expect(k).toMatch(/^[0-9a-f]{64}$/);
      expect(k).not.toContain(USER_ID.replaceAll("-", ""));
    }
  });

  it("keys differ by scope and by secret", async () => {
    const a = await rateKey(SECRET, "user-read", USER_ID);
    expect(await rateKey(SECRET, "user-write", USER_ID)).not.toBe(a);
    expect(await rateKey(`${SECRET}x`, "user-read", USER_ID)).not.toBe(a);
  });
});

describe("rateLimitIp (pre-auth, V112)", () => {
  const limit = { limit: 2, windowS: 900 };
  function ipApp(hitFn: RateLimitHit) {
    const a = testApp({ jwks: localJwks });
    a.post("/pre/thing", rateLimitIp(SECRET, "pre", limit, hitFn), (c) => c.json({ ok: true }));
    return a;
  }
  /** A counting store, like private.rate_limit_hit: keys seen so far. */
  function counter() {
    const keys: string[] = [];
    const hitFn: RateLimitHit = async (key, max, windowS) => {
      keys.push(key);
      const n = keys.filter((k) => k === key).length;
      return { allowed: n <= max, retryAfterS: windowS };
    };
    return { keys, hitFn };
  }
  const post = (a: ReturnType<typeof ipApp>, headers: Record<string, string>) => a.request("/pre/thing", { method: "POST", headers });

  it("budgets each client IP (first x-forwarded-for hop; Vercel's header first) and keys by HMAC only", async () => {
    const { keys, hitFn } = counter();
    const a = ipApp(hitFn);
    const one = { "x-forwarded-for": "203.0.113.7, 10.0.0.1" };
    expect((await post(a, one)).status).toBe(200);
    expect((await post(a, { "x-vercel-forwarded-for": "203.0.113.7", "x-forwarded-for": "198.51.100.9" })).status).toBe(200);
    const third = await post(a, one);
    expect(third.status).toBe(429);
    expect(ErrorResponse.parse(await third.json()).code).toBe("rate_limited");
    expect((await post(a, { "x-forwarded-for": "198.51.100.9" })).status).toBe(200); // another IP, its own budget
    expect(keys[0]).toBe(await rateKey(SECRET, "pre-ip", "203.0.113.7"));
    expect(keys.join()).not.toContain("203.0.113");
  });

  it("puts callers with no IP header in one shared budget", async () => {
    const { keys, hitFn } = counter();
    const a = ipApp(hitFn);
    await post(a, {});
    expect(keys[0]).toBe(await rateKey(SECRET, "pre-ip", "unknown"));
  });

  it("fails closed with 503 when the store errors", async () => {
    const a = ipApp(async () => { throw new Error("down"); });
    const res = await post(a, { "x-forwarded-for": "203.0.113.7" });
    expect(res.status).toBe(503);
    expect(ErrorResponse.parse(await res.json()).code).toBe("rate_limit_unavailable");
  });
});

describe("supabaseUserDb (ADR-0004)", () => {
  it("builds a distinct client per request, carrying that user's token and the publishable key", () => {
    const create = vi.fn(() => ({}) as ReturnType<typeof createClient>) as unknown as typeof createClient;
    const factory = supabaseUserDb(TEST_ENV_SOURCE, create);
    factory({ id: USER_ID, token: "tok-a", amr: [], aal: null, appRole: null });
    factory({ id: USER_ID, token: "tok-b", amr: [], aal: null, appRole: null });
    const calls = vi.mocked(create).mock.calls as unknown as [string, string, { global: { headers: Record<string, string> } }][];
    expect(calls).toHaveLength(2);
    expect(vi.mocked(create).mock.results[0]!.value).not.toBe(vi.mocked(create).mock.results[1]!.value);
    expect(calls.map((c) => c[2].global.headers.Authorization)).toEqual(["Bearer tok-a", "Bearer tok-b"]);
    expect(calls[0]![1]).toBe(TEST_ENV_SOURCE.SUPABASE_PUBLISHABLE_KEY);
  });
});
