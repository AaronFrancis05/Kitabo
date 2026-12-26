import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "../proxy.ts";
import { type Cookie, readSession, SESSION_COOKIE, type Session, sessionCookies } from "../src/server/session-cookie.ts";

const now = () => Math.floor(Date.now() / 1000);
const session = (secondsLeft: number): Session => ({ access_token: "old-access", refresh_token: "old-refresh", expires_at: now() + secondsLeft });
const cookiesFor = (s: Session): Cookie[] => sessionCookies([], s).map(({ name, value }) => ({ name, value }));

const auth = vi.fn<typeof fetch>();
const answer = (status: number, body: unknown) => auth.mockImplementation(async () => Response.json(body, { status }));
const logged = vi.spyOn(console, "warn").mockImplementation(() => {});

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://auth.example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_example");
  vi.stubGlobal("fetch", auth);
});
afterEach(() => {
  // Nothing that was logged in any test may hold a token (SEC-14).
  expect(JSON.stringify(logged.mock.calls)).not.toMatch(/old-|new-/);
  vi.clearAllMocks();
});

async function visit(jar: Cookie[]) {
  const request = new NextRequest("https://web.example.test/home", { headers: { cookie: jar.map((c) => `${c.name}=${c.value}`).join("; ") } });
  const response = await proxy(request);
  return {
    response,
    setCookie: response.headers.getSetCookie(),
    /** What the page behind the proxy is given. */
    seen: await readSession(request.cookies.getAll()),
  };
}

describe("the session cookie", () => {
  it("survives a round trip, in more than one piece when it is long", async () => {
    const long = { ...session(60), access_token: "a".repeat(9000) };
    const jar = cookiesFor(long);
    expect(jar.length).toBeGreaterThan(1);
    expect(await readSession(jar)).toEqual(long);
  });

  it("leaves no old piece behind when it gets shorter", async () => {
    const before = cookiesFor({ ...session(60), access_token: "a".repeat(9000) });
    const after = sessionCookies(before, session(60));
    expect(after.filter((c) => c.maxAge === 0).map((c) => c.name)).toEqual(before.map((c) => c.name));
    expect(after.filter((c) => c.maxAge > 0).map((c) => c.name)).toEqual([SESSION_COOKIE]);
  });

  it.each(["", "nonsense", "base64-%%%", `base64-${btoa("{}")}`])("reads a broken one as none: %j", async (value) => {
    expect(await readSession([{ name: SESSION_COOKIE, value }])).toBeNull();
  });
});

describe("the proxy", () => {
  it("asks Supabase nothing for a visitor, or for a session with time left", async () => {
    expect((await visit([])).setCookie).toEqual([]);
    expect((await visit(cookiesFor(session(601)))).setCookie).toEqual([]);
    expect(auth).not.toHaveBeenCalled();
  });

  it("renews a session 10 minutes early, for the page as well, in a cookie no script can read", async () => {
    answer(200, { access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600, user: { email: "nakato@example.test" } });
    const { response, setCookie, seen } = await visit(cookiesFor(session(599)));
    expect(seen).toMatchObject({ access_token: "new-access", refresh_token: "new-refresh" });
    expect(setCookie).toHaveLength(1);
    expect(setCookie[0]).toMatch(/^kitabo-session=base64-/);
    for (const flag of ["HttpOnly", "Secure", "SameSite=lax", "Path=/", `Max-Age=${30 * 24 * 60 * 60}`]) expect(setCookie[0]).toContain(flag);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(atob(setCookie[0]!.split("base64-")[1]!.split(";")[0]!)).not.toContain("nakato"); // tokens only
  });

  it.each([
    ["too many requests", 429, { code: "over_request_rate_limit" }],
    ["a server error", 503, { code: "unexpected_failure" }],
    ["a wrong key of ours", 401, { message: "Invalid API key" }],
    ["an answer that isn't an Auth answer", 400, "<html>"],
  ])("keeps the session on %s, even when it has run out", async (_, status, body) => {
    answer(status, body);
    for (const left of [300, -300]) {
      const { setCookie, seen } = await visit(cookiesFor(session(left)));
      expect(setCookie).toEqual([]);
      expect(seen?.refresh_token).toBe("old-refresh");
    }
    expect(logged).toHaveBeenCalled();
  });

  it("keeps the session when Supabase can't be reached", async () => {
    auth.mockRejectedValue(new TypeError("fetch failed for old-refresh"));
    const { setCookie, seen } = await visit(cookiesFor(session(-300)));
    expect(setCookie).toEqual([]);
    expect(seen?.refresh_token).toBe("old-refresh");
  });

  it.each(["refresh_token_not_found", "session_not_found", "user_banned"])("removes a session that is over: %s", async (code) => {
    answer(400, { code });
    const { setCookie, seen } = await visit(cookiesFor(session(300)));
    expect(seen).toBeNull();
    expect(setCookie).toHaveLength(1);
    expect(setCookie[0]).toMatch(/^kitabo-session=;/);
    expect(setCookie[0]).toContain("Max-Age=0");
  });

  it("removes a cookie it can't read", async () => {
    const { setCookie, seen } = await visit([{ name: SESSION_COOKIE, value: "nonsense" }]);
    expect(seen).toBeNull();
    expect(setCookie[0]).toContain("Max-Age=0");
    expect(auth).not.toHaveBeenCalled();
  });
});
