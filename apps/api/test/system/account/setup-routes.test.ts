// B23 step 6: POST /v1/account/setup in isolation: a fake store, the real JWT check (local keys),
// the real user write budget over a fake UserDb. The database side is in test/system/db/account-setup.test.ts.
import { describe, expect, it } from "vitest";
import { ErrorResponse } from "@kitabo/contracts";
import { LIMITS } from "../../../src/limits.ts";
import {
  accountRoutes,
  AccountSetupStoreError,
  type AccountSetupStore,
  type SetupInput,
  type SetupResult,
} from "../../../src/system/account/setup-routes.ts";
import { localJwks, mint, USER_ID } from "../../auth-keys.ts";
import { fakeDb } from "../../fake-db.ts";
import { memoryLog, TEST_ENV_SOURCE, testApp } from "../../helpers.ts";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER_USER = "22222222-2222-4222-8222-222222222222";
const BODY = { shop_name: " Nakato Stores ", wallets: ["mtn", "airtel"], agree: true };

function setup(answer: () => Promise<SetupResult> = async () => ({ result: "ok", businessId: BIZ })) {
  const calls: { userId: string; input: SetupInput }[] = [];
  const store: AccountSetupStore = {
    async setup(userId, input) {
      calls.push({ userId, input });
      return answer();
    },
  };
  const mem = memoryLog();
  const fake = fakeDb();
  const account = accountRoutes({ store, userDb: fake.factory, rateLimitKeySecret: TEST_ENV_SOURCE.RATE_LIMIT_KEY_SECRET });
  const app = testApp({ jwks: localJwks, account, log: mem.log });
  const post = async (body: unknown, token?: string, origin: string = TEST_ENV_SOURCE.WEB_ORIGIN) =>
    app.request("/v1/account/setup", {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return { post, calls, fake, mem };
}

describe("POST /v1/account/setup (B23, ADR-0023)", () => {
  it("201 with the business id; the store gets the JWT user and the trimmed input", async () => {
    const { post, calls } = setup();
    const res = await post(BODY, await mint());
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ business_id: BIZ });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(calls).toEqual([{ userId: USER_ID, input: { shopName: "Nakato Stores", wallets: ["mtn", "airtel"] } }]);
  });

  it("a body naming another user is ignored: the store still gets the JWT user (invariant 1)", async () => {
    const { post, calls } = setup();
    const res = await post({ ...BODY, user_id: OTHER_USER, p_user_id: OTHER_USER }, await mint());
    expect(res.status).toBe(201);
    expect(calls.map((c) => c.userId)).toEqual([USER_ID]);
  });

  it("409 already_set_up when the person owns a shop", async () => {
    const { post } = setup(async () => ({ result: "already_set_up", businessId: BIZ }));
    const res = await post(BODY, await mint());
    expect(res.status).toBe(409);
    const body = ErrorResponse.parse(await res.json());
    expect(body.code).toBe("already_set_up");
    expect(JSON.stringify(body)).not.toContain(BIZ);
  });

  it("401 without a token, and the store is never called", async () => {
    const { post, calls } = setup();
    const res = await post(BODY);
    expect(res.status).toBe(401);
    expect(ErrorResponse.parse(await res.json()).code).toBe("unauthorized");
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["not JSON", "{"],
    ["no consent", { ...BODY, agree: false }],
    ["a bad wallet", { ...BODY, wallets: ["mpesa"] }],
    ["a link in the name", { ...BODY, shop_name: "www.x.test" }],
  ])("400 for %s, and the store is never called", async (_label, body) => {
    const { post, calls } = setup();
    const res = await post(body, await mint());
    expect(res.status).toBe(400);
    expect(ErrorResponse.parse(await res.json()).code).toBe("invalid_request");
    expect(calls).toHaveLength(0);
  });

  it("400 when the database refuses an input (22023); 500 for any other store error, with no SQL in the body", async () => {
    const refused = setup(async () => { throw new AccountSetupStoreError("account_setup: 22023", "22023"); });
    expect((await refused.post(BODY, await mint())).status).toBe(400);
    const broken = setup(async () => { throw new AccountSetupStoreError("account_setup: 42501", "42501"); });
    const res = await broken.post(BODY, await mint());
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("account_setup");
  });

  it("spends the per-user write budget: limit + 1 is 429", async () => {
    const { post } = setup();
    const token = await mint();
    for (let i = 0; i < LIMITS.userWrite.limit; i++) expect((await post(BODY, token)).status).toBe(201);
    expect((await post(BODY, token)).status).toBe(429);
  });

  it("a cross-site Origin is refused before the store is called (SEC-11)", async () => {
    const { post, calls } = setup();
    expect((await post(BODY, await mint(), "https://evil.test")).status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});
