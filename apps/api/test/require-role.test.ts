import { describe, expect, it } from "vitest";
import { ErrorResponse } from "@kitabo/contracts";
import { requireRole } from "../src/middleware/require-role.ts";
import { userDb } from "../src/middleware/user-db.ts";
import { localJwks, mint } from "./auth-keys.ts";
import { fakeDb } from "./fake-db.ts";
import { testApp } from "./helpers.ts";

const BIZ = "11111111-1111-4111-8111-111111111111";

async function call(roles: NonNullable<Parameters<typeof fakeDb>[0]>["roles"], businessId = BIZ) {
  const a = testApp({ jwks: localJwks });
  a.get("/v1/businesses/:businessId/thing", userDb(fakeDb({ roles }).factory), requireRole(["owner", "accountant"]), (c) => c.json({ ok: true }));
  return a.request(`/v1/businesses/${businessId}/thing`, { headers: { Authorization: `Bearer ${await mint()}` } });
}

describe("requireRole (SEC-17)", () => {
  it("lets a member with an allowed role through", async () => {
    expect((await call({ [BIZ]: "accountant" })).status).toBe(200);
  });

  it("returns 403 to a member with the wrong role", async () => {
    const res = await call({ [BIZ]: "staff" });
    expect(res.status).toBe(403);
    expect(ErrorResponse.parse(await res.json()).code).toBe("forbidden");
  });

  it("returns 404 to a non-member, the same as a business that doesn't exist", async () => {
    const res = await call({});
    expect(res.status).toBe(404);
    expect(ErrorResponse.parse(await res.json()).code).toBe("not_found");
  });

  it("returns 404 for a businessId that isn't a uuid", async () => {
    expect((await call({ [BIZ]: "owner" }, "not-a-uuid")).status).toBe(404);
  });
});
