import { MeResponse } from "@kitabo/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { returnTo } from "../src/account/paths.ts";
import { callApi } from "../src/server/api.ts";
import { sessionCookies } from "../src/server/session-cookie.ts";

let left = 3600;
let pass: string | undefined;
vi.mock("next/headers", () => ({
  headers: async () => new Headers(pass ? { "x-vercel-oidc-token": pass } : {}),
  cookies: async () => ({ getAll: () => (left === 0 ? [] : sessionCookies([], { access_token: "the-token", refresh_token: "r", expires_at: Date.now() / 1000 + left })) }),
}));

const api = vi.fn<typeof fetch>();
const logged = vi.spyOn(console, "warn").mockImplementation(() => {});
const answer = (status: number, body: unknown) => api.mockImplementation(async () => Response.json(body, { status }));
const refused = (code: string) => ({ code, message: "about 256700000000", request_id: "0b8f7f3e-6a55-4c3e-9b54-3f6f0a1f8f10" });

beforeEach(() => {
  left = 3600;
  pass = undefined;
  vi.stubEnv("NEXT_PUBLIC_API_URL", "https://api.example.test/");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://auth.example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_example");
  vi.stubGlobal("fetch", api);
});
afterEach(() => {
  expect(JSON.stringify(logged.mock.calls)).not.toMatch(/the-token|the-pass|2567/);
  vi.clearAllMocks();
});

describe("callApi", () => {
  it("calls as the signed-in person and checks the answer against the contract", async () => {
    answer(200, { shops: [], whatsapp: { phone_masked: null }, extra: "dropped" });
    expect(await callApi("/v1/me", MeResponse)).toEqual({ ok: true, data: { shops: [], whatsapp: { phone_masked: null } } });
    const [url, init] = api.mock.calls[0]!;
    expect(url).toBe("https://api.example.test/v1/me");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer the-token" });
  });

  it("shows Vercel's pass when there is one, beside the person's own token", async () => {
    answer(200, { shops: [], whatsapp: { phone_masked: null } });
    await callApi("/v1/me", MeResponse);
    expect(api.mock.calls[0]![1]?.headers).not.toHaveProperty("x-vercel-trusted-oidc-idp-token");
    pass = "the-pass";
    await callApi("/v1/me", MeResponse);
    expect(api.mock.calls[1]![1]?.headers).toMatchObject({ "x-vercel-trusted-oidc-idp-token": "the-pass", Authorization: "Bearer the-token" });
  });

  it("doesn't call without a session, or with one that has run out", async () => {
    left = 0;
    expect(await callApi("/v1/me", MeResponse)).toEqual({ ok: false, code: "signed_out" });
    left = -5;
    expect(await callApi("/v1/me", MeResponse)).toEqual({ ok: false, code: "unavailable" });
    expect(api).not.toHaveBeenCalled();
  });

  it.each([
    [401, refused("unauthorized"), "signed_out"],
    [401, refused("reauth_required"), "reauth_required"],
    [409, refused("already_set_up"), "already_set_up"],
    [429, refused("rate_limited"), "rate_limited"],
    [500, refused("internal"), "internal"],
    [502, "<html>", "unavailable"],
    [200, { shops: "none" }, "unavailable"],
  ])("turns %i %j into %s", async (status, body, code) => {
    answer(status, body);
    expect(await callApi("/v1/me", MeResponse)).toEqual({ ok: false, code });
  });

  it("answers when the API can't be reached", async () => {
    api.mockRejectedValue(new Error("connect failed with the-token"));
    expect(await callApi("/v1/me", MeResponse)).toEqual({ ok: false, code: "unavailable" });
  });
});

describe("returnTo", () => {
  it.each(["//evil.example", "https://evil.example", "/home/../x", "/home?x=1", "/preview", "", undefined, ["/home"]])("refuses %j", (next) => {
    expect(returnTo(next)).toBeUndefined();
  });
  it("follows our own", () => expect(returnTo("/connect")).toBe("/connect"));
});
