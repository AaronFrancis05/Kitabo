// End-to-end proof of the B06 chain against local Supabase: token → role → RLS → money as text.
import { beforeAll, describe, expect, it } from "vitest";
import { ErrorResponse, MeResponse, TransactionSummary } from "@kitabo/contracts";
import { LIMITS } from "../../src/limits.ts";
import { localApp, localStack, seed, signUp } from "./helpers.ts";

type Ctx = Awaited<ReturnType<typeof setup>>;
let t: Ctx;

async function setup() {
  const stack = localStack();
  const [aOwner, aViewer, bOwner, limited, nobody] = await Promise.all(
    ["a-owner", "a-viewer", "b-owner", "limited", "nobody"].map((l) => signUp(stack, l)),
  );
  const ids = {
    biz_a: crypto.randomUUID(), biz_b: crypto.randomUUID(),
    acc_a: crypto.randomUUID(), acc_b: crypto.randomUUID(),
    src_a: crypto.randomUUID(), src_b: crypto.randomUUID(),
    txn_a: crypto.randomUUID(), txn_b: crypto.randomUUID(),
  };
  seed({ ...ids, a_owner: aOwner!.id, a_viewer: aViewer!.id, b_owner: bOwner!.id, run: crypto.randomUUID().slice(0, 8) });
  return { ...localApp(stack), ids, aOwner: aOwner!, aViewer: aViewer!, bOwner: bOwner!, limited: limited!, nobody: nobody! };
}

const get = (path: string, token: string) => t.app.request(path, { headers: { Authorization: `Bearer ${token}` } });
const txnPath = (biz: string, id: string) => `/v1/businesses/${biz}/transactions/${id}`;

beforeAll(async () => {
  t = await setup();
}, 60_000);

describe("GET /v1/me (local Supabase, F04)", { timeout: 30_000 }, () => {
  const me = async (token: string) => MeResponse.parse(await (await get("/v1/me", token)).json());

  it("gives an owner their own shop once, though they may read their members' rows", async () => {
    expect(await me(t.aOwner.token)).toEqual({
      shops: [{ business_id: t.ids.biz_a, name: "IT Shop A", role: "owner" }],
      whatsapp: { phone_masked: "2567XXXXX101" },
    });
  });

  it("gives another member of that shop their own role and number, and another shop's owner only theirs", async () => {
    expect(await me(t.aViewer.token)).toEqual({
      shops: [{ business_id: t.ids.biz_a, name: "IT Shop A", role: "sacco_viewer" }],
      whatsapp: { phone_masked: "2567XXXXX102" },
    });
    expect((await me(t.bOwner.token)).shops.map((s) => s.business_id)).toEqual([t.ids.biz_b]);
  });

  it("answers someone with no profile and no shop, and never sends the phone's hash", async () => {
    expect(await me(t.nobody.token)).toEqual({ shops: [], whatsapp: { phone_masked: null } });
    expect(await (await get("/v1/me", t.aOwner.token)).text()).not.toContain("a-owner");
  });
});

describe("GET /v1/businesses/:businessId/transactions/:id (local Supabase)", { timeout: 30_000 }, () => {
  it("gives owner A their transaction with the exact amount as a string", async () => {
    const res = await get(txnPath(t.ids.biz_a, t.ids.txn_a), t.aOwner.token);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('"minor":"9007199254740993"');
    const body = TransactionSummary.parse(JSON.parse(text));
    expect(body.amount).toEqual({ minor: "9007199254740993", currency: "UGX" });
    expect(body.business_id).toBe(t.ids.biz_a);
    expect(body.business_date).toBe("2026-03-03");
  });

  it("404s when A asks for B's transaction id under A's business", async () => {
    const res = await get(txnPath(t.ids.biz_a, t.ids.txn_b), t.aOwner.token);
    expect(res.status).toBe(404);
    expect(ErrorResponse.parse(await res.json()).code).toBe("not_found");
  });

  it("404s when A uses B's businessId in the path", async () => {
    const res = await get(txnPath(t.ids.biz_b, t.ids.txn_b), t.aOwner.token);
    expect(res.status).toBe(404);
  });

  it("403s a sacco_viewer of A (the select policy excludes that role)", async () => {
    const res = await get(txnPath(t.ids.biz_a, t.ids.txn_a), t.aViewer.token);
    expect(res.status).toBe(403);
  });

  it("401s a garbage token", async () => {
    const res = await get(txnPath(t.ids.biz_a, t.ids.txn_a), "garbage.not.jwt");
    expect(res.status).toBe(401);
  });

  it("400s a non-uuid id", async () => {
    const res = await get(txnPath(t.ids.biz_a, "123"), t.aOwner.token);
    expect(res.status).toBe(400);
  });

  it(`429s request ${LIMITS.userRead.limit + 1} within one window`, async () => {
    // Fixed 60 s windows: start early in a minute so the burst can't straddle a boundary.
    const s = new Date().getUTCSeconds();
    if (s > 40) await new Promise((r) => setTimeout(r, (61 - s) * 1000));
    const statuses: number[] = [];
    for (let i = 0; i <= LIMITS.userRead.limit; i++) {
      statuses.push((await get(txnPath(t.ids.biz_a, t.ids.txn_a), t.limited.token)).status);
    }
    // `limited` is not a member of A: each request spends the user budget, then 404s.
    expect(statuses.slice(0, LIMITS.userRead.limit).every((s) => s === 404)).toBe(true);
    const last = await get(txnPath(t.ids.biz_a, t.ids.txn_a), t.limited.token);
    expect(statuses.at(-1)).toBe(429);
    expect(last.status).toBe(429);
    expect(Number(last.headers.get("retry-after"))).toBeGreaterThan(0);
  }, 90_000);

  it("logged no token and no raw path", () => {
    const all = t.mem.lines.join("\n");
    expect(all).not.toContain(t.aOwner.token);
    expect(all).not.toContain(t.ids.txn_a);
    expect(all).toContain("/v1/businesses/:businessId/transactions/:id");
  });
});
