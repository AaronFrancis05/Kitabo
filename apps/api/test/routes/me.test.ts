import { describe, expect, it } from "vitest";
import { ErrorResponse, MeResponse } from "@kitabo/contracts";
import { localJwks, mint } from "../auth-keys.ts";
import { fakeDb } from "../fake-db.ts";
import { testApp } from "../helpers.ts";

const get = async (db = fakeDb(), headers?: Record<string, string>) =>
  testApp({ jwks: localJwks, userDb: db.factory }).request("/v1/me", { headers: headers ?? { Authorization: `Bearer ${await mint()}` } });

describe("GET /v1/me", () => {
  it("needs a sign-in", async () => {
    const res = await get(fakeDb(), {});
    expect(res.status).toBe(401);
    expect(ErrorResponse.parse(await res.json()).code).toBe("unauthorized");
  });

  it("answers someone who has no shop yet", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(MeResponse.parse(await res.json())).toEqual({ shops: [], whatsapp: { phone_masked: null } });
  });

  it("gives the shops and the masked number, from a server with no Origin header (ADR-0054)", async () => {
    const shops = [{ business_id: "11111111-1111-4111-8111-111111111111", name: "Sample Shop", role: "owner" as const }];
    const res = await get(fakeDb({ me: { shops, phoneMasked: "2567XXXXX123" } }));
    expect(await res.json()).toEqual({ shops, whatsapp: { phone_masked: "2567XXXXX123" } });
  });

  it("stops at 120 reads a minute", async () => {
    const db = fakeDb();
    for (let i = 0; i < 120; i++) expect((await get(db)).status).toBe(200);
    expect((await get(db)).status).toBe(429);
  });
});
