// B23 step 7: the Connect routes in isolation: a fake store, the real JWT, fresh-session, budget and
// role checks (local keys, fake UserDb). The database side is in test/system/db/connect-routes.test.ts.
import { describe, expect, it } from "vitest";
import { ConnectStartResponse, ErrorResponse, type ConnectStatus } from "@kitabo/contracts";
import type { MemberRole } from "../../../../src/db.ts";
import { LIMITS } from "../../../../src/limits.ts";
import { CODE_TTL_S, parseCode, sha256 } from "../../../../src/system/whatsapp/connect/code.ts";
import { connectRoutes, ConnectStoreError, type ConnectStore, type StartResult } from "../../../../src/system/whatsapp/connect/routes.ts";
import { localJwks, mint, USER_ID } from "../../../auth-keys.ts";
import { fakeDb } from "../../../fake-db.ts";
import { memoryLog, TEST_ENV_SOURCE, testApp } from "../../../helpers.ts";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER_USER = "22222222-2222-4222-8222-222222222222";
const CONNECT_ID = "33333333-3333-4333-8333-333333333333";
const BOT = "256700000123";

interface Opts {
  role?: MemberRole | null;
  start?: (n: number) => StartResult;
  status?: ConnectStatus;
  disconnect?: "ok" | "not_connected";
  codes?: string[];
}

function setup(opts: Opts = {}) {
  const starts: { userId: string; businessId: string; hash: string; expiresAt: Date }[] = [];
  const reads: { id: string; userId: string }[] = [];
  const cuts: string[] = [];
  const store: ConnectStore = {
    async start(userId, businessId, codeHash, expiresAt) {
      starts.push({ userId, businessId, hash: codeHash.toString("hex"), expiresAt });
      return opts.start?.(starts.length) ?? { result: "ok", id: CONNECT_ID };
    },
    async status(id, userId) {
      reads.push({ id, userId });
      return opts.status ?? "waiting";
    },
    async disconnect(userId) {
      cuts.push(userId);
      return opts.disconnect ?? "ok";
    },
  };
  const mem = memoryLog();
  const role = opts.role === undefined ? "owner" : opts.role;
  const fake = fakeDb({ roles: role === null ? {} : { [BIZ]: role } });
  const codes = [...(opts.codes ?? [])];
  const whatsapp = connectRoutes({
    store,
    userDb: fake.factory,
    rateLimitKeySecret: TEST_ENV_SOURCE.RATE_LIMIT_KEY_SECRET,
    botNumber: BOT,
    now: () => Date.now(),
    ...(codes.length > 0 ? { drawCode: () => codes.shift()! } : {}),
  });
  const app = testApp({ jwks: localJwks, whatsapp, log: mem.log });
  const call = (method: string, path: string, token?: string, body?: unknown, origin: string = TEST_ENV_SOURCE.WEB_ORIGIN) =>
    app.request(`/v1/whatsapp${path}`, {
      method,
      headers: { Origin: origin, "Content-Type": "application/json", ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }) },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
  return { call, starts, reads, cuts, mem };
}

/** A token whose last sign-in was `ageS` seconds ago. */
const signedIn = (ageS = 5, method = "password") => mint({ claims: { amr: [{ method, timestamp: Math.floor(Date.now() / 1000) - ageS }] } });
const codeOf = async (res: Response) => ErrorResponse.parse(await res.json()).code;

describe("POST /v1/whatsapp/connect (B23, ADR-0023)", () => {
  it("201 with the code, its link and a 10-minute expiry; the store gets the JWT user and only the hash", async () => {
    const { call, starts, mem } = setup();
    const before = Date.now();
    const res = await call("POST", "/connect", await signedIn(), { business_id: BIZ, user_id: OTHER_USER });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = ConnectStartResponse.parse(await res.json());
    expect(body.connect_id).toBe(CONNECT_ID);
    const link = new URL(body.wa_me_url);
    expect(link.pathname).toBe(`/${BOT}`);
    expect(link.searchParams.get("text")).toBe(`Connect ${body.code}`);

    const canonical = parseCode(link.searchParams.get("text")!)!;
    expect(starts).toHaveLength(1);
    expect(starts[0]).toMatchObject({ userId: USER_ID, businessId: BIZ, hash: sha256("code", canonical).toString("hex") });
    const ttlMs = Date.parse(body.expires_at) - before;
    expect(ttlMs).toBeGreaterThanOrEqual(CODE_TTL_S * 1000);
    expect(ttlMs).toBeLessThan(CODE_TTL_S * 1000 + 5_000);
    // Invariant 12: the plain code is in no log line.
    expect(mem.lines.join("\n")).not.toContain(body.code);
    expect(mem.lines.join("\n")).not.toContain(canonical);
  });

  it("staff may connect; an accountant gets 403 and a stranger 404, before the store is called", async () => {
    expect((await setup({ role: "staff" }).call("POST", "/connect", await signedIn(), { business_id: BIZ })).status).toBe(201);
    for (const [role, status, code] of [["accountant", 403, "forbidden"], ["sacco_viewer", 403, "forbidden"], [null, 404, "not_found"]] as const) {
      const { call, starts } = setup({ role });
      const res = await call("POST", "/connect", await signedIn(), { business_id: BIZ });
      expect(res.status).toBe(status);
      expect(await codeOf(res)).toBe(code);
      expect(starts).toHaveLength(0);
    }
  });

  it.each(["password", "oauth", "otp"])("a recent %s sign-in may start", async (method) => {
    expect((await setup().call("POST", "/connect", await signedIn(5, method), { business_id: BIZ })).status).toBe(201);
  });

  it("needs a sign-in under 15 minutes old (SEC-10), and a token at all", async () => {
    const { call, starts } = setup();
    const stale = await call("POST", "/connect", await signedIn(16 * 60), { business_id: BIZ });
    expect(stale.status).toBe(401);
    expect(await codeOf(stale)).toBe("reauth_required");
    const none = await call("POST", "/connect", undefined, { business_id: BIZ });
    expect(none.status).toBe(401);
    expect(await codeOf(none)).toBe("unauthorized");
    expect(starts).toHaveLength(0);
  });

  it("409 already_connected; 403 when the database refuses the role", async () => {
    const taken = await setup({ start: () => ({ result: "already_connected" }) }).call("POST", "/connect", await signedIn(), { business_id: BIZ });
    expect(taken.status).toBe(409);
    expect(await codeOf(taken)).toBe("already_connected");
    const refused = await setup({ start: () => ({ result: "not_member" }) }).call("POST", "/connect", await signedIn(), { business_id: BIZ });
    expect(refused.status).toBe(403);
  });

  it("draws again when a code is taken, and gives up with a plain 500 after three", async () => {
    const again = setup({ codes: ["AAAA1111", "BBBB2222"], start: (n) => (n === 1 ? { result: "code_taken" } : { result: "ok", id: CONNECT_ID }) });
    const res = await again.call("POST", "/connect", await signedIn(), { business_id: BIZ });
    expect(ConnectStartResponse.parse(await res.json()).code).toBe("BBBB-2222");
    expect(again.starts.map((s) => s.hash)).toEqual(["AAAA1111", "BBBB2222"].map((c) => sha256("code", c).toString("hex")));

    const never = setup({ start: () => ({ result: "code_taken" }) });
    const failed = await never.call("POST", "/connect", await signedIn(), { business_id: BIZ });
    expect(failed.status).toBe(500);
    expect(never.starts).toHaveLength(3);
    expect(await failed.text()).not.toContain("wa_connect");
  });

  it.each([
    ["not JSON", "{"],
    ["no shop", {}],
    ["a shop id that is no uuid", { business_id: "1" }],
  ])("400 for %s", async (_label, body) => {
    const { call, starts } = setup();
    const res = await call("POST", "/connect", await signedIn(), body);
    expect(res.status).toBe(400);
    expect(await codeOf(res)).toBe("invalid_request");
    expect(starts).toHaveLength(0);
  });

  it("5 starts per person, the 6th is 429 with Retry-After; status and disconnect have their own budgets", async () => {
    const { call, starts } = setup();
    const token = await signedIn();
    expect(LIMITS.connectStart).toEqual({ limit: 5, windowS: 900 });
    for (let i = 0; i < 5; i++) expect((await call("POST", "/connect", token, { business_id: BIZ })).status).toBe(201);
    const over = await call("POST", "/connect", token, { business_id: BIZ });
    expect(over.status).toBe(429);
    expect(over.headers.get("retry-after")).toBe("900");
    expect(starts).toHaveLength(5);
    expect((await call("GET", `/connect/${CONNECT_ID}`, token)).status).toBe(200);
    expect((await call("DELETE", "/connection", token)).status).toBe(200);
  });

  it("a cross-site Origin is refused for start and disconnect (SEC-11)", async () => {
    const { call, starts, cuts } = setup();
    expect((await call("POST", "/connect", await signedIn(), { business_id: BIZ }, "https://evil.test")).status).toBe(403);
    expect((await call("DELETE", "/connection", await signedIn(), undefined, "https://evil.test")).status).toBe(403);
    expect([...starts, ...cuts]).toHaveLength(0);
  });
});

describe("GET /v1/whatsapp/connect/:id and DELETE /v1/whatsapp/connection", () => {
  it("status asks as the JWT user, without a fresh sign-in", async () => {
    const { call, reads } = setup({ status: "confirming" });
    const res = await call("GET", `/connect/${CONNECT_ID}`, await signedIn(3600));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "confirming" });
    expect(reads).toEqual([{ id: CONNECT_ID, userId: USER_ID }]);
  });

  it("status: 400 for a bad id, 401 without a token", async () => {
    const { call, reads } = setup();
    expect((await call("GET", "/connect/1", await signedIn())).status).toBe(400);
    expect((await call("GET", `/connect/${CONNECT_ID}`)).status).toBe(401);
    expect(reads).toHaveLength(0);
  });

  it("disconnect cuts the JWT user's own link; a repeat says not_connected; 401 without a token", async () => {
    const first = setup();
    const res = await first.call("DELETE", "/connection", await signedIn(3600));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "disconnected" });
    expect(first.cuts).toEqual([USER_ID]);
    expect(await (await setup({ disconnect: "not_connected" }).call("DELETE", "/connection", await signedIn())).json()).toEqual({ status: "not_connected" });
    const anon = setup();
    expect((await anon.call("DELETE", "/connection")).status).toBe(401);
    expect(anon.cuts).toHaveLength(0);
  });

  it("a store failure is a plain 500", async () => {
    const { call } = setup({ start: () => { throw new ConnectStoreError("wa_connect_start: 42501"); } });
    const res = await call("POST", "/connect", await signedIn(), { business_id: BIZ });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("wa_connect_start");
  });
});
