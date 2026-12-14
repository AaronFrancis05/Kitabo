// SEC-36 / invariant 11: the drain is verified before its body is parsed, and every failure is
// the same generic 401 that runs no job.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryLog, testApp } from "../helpers.ts";
import { signInternal } from "../../src/system/internal-auth.ts";
import { internalRoutes, INTERNAL_MAX_BODY_BYTES } from "../../src/system/internal-routes.ts";
import type { DrainRunner } from "../../src/system/jobs/kick.ts";
import type { Runtime } from "../../src/runtime.ts";
import { DRAIN_VECTOR } from "./drain-vector.ts";

const SECRET = DRAIN_VECTOR.secret;
const NOW_S = 1_765_700_000;

function setup() {
  const nonces = new Set<string>();
  const drains: (readonly string[] | undefined)[] = [];
  const pending: Promise<unknown>[] = [];
  const runtime: Runtime = { waitUntil: (p) => void pending.push(p), deadline: () => null };
  const runDrain: DrainRunner = async (queues) => {
    drains.push(queues);
    return null;
  };
  const useNonce = async (n: string) => (nonces.has(n) ? false : (nonces.add(n), true));
  const { log, parsed } = memoryLog();
  const app = testApp({
    log,
    runtime,
    internal: internalRoutes({ secret: SECRET, useNonce, runDrain, runtime, now: () => NOW_S * 1000 }),
  });
  return { app, drains, pending, nonces, parsed };
}

function signed(body = "{}", opts: { ts?: number; nonce?: string; secret?: string; sigBody?: string } = {}) {
  const ts = opts.ts ?? NOW_S;
  const nonce = opts.nonce ?? randomBytes(16).toString("hex");
  return {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Kitabo-Timestamp": String(ts),
      "X-Kitabo-Nonce": nonce,
      "X-Kitabo-Signature": signInternal(opts.secret ?? SECRET, ts, nonce, opts.sigBody ?? body),
    },
    body,
  };
}

async function expectGeneric401(res: Response) {
  expect(res.status).toBe(401);
  const body = (await res.json()) as Record<string, unknown>;
  expect(body).toEqual({ code: "unauthorized", message: "Unauthorized", request_id: expect.any(String) });
}

describe("POST /internal/jobs/drain", () => {
  it("a valid signed request is accepted and starts one drain", async () => {
    const { app, drains, pending } = setup();
    const res = await app.request("/internal/jobs/drain", signed());
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: "accepted" });
    await Promise.all(pending);
    expect(drains).toEqual([undefined]);
  });

  it("passes a queue filter through", async () => {
    const { app, drains, pending } = setup();
    expect((await app.request("/internal/jobs/drain", signed('{"queues":["notify","ingest"]}'))).status).toBe(202);
    await Promise.all(pending);
    expect(drains).toEqual([["notify", "ingest"]]);
  });

  it("the shared vector verifies (SQL signing and TS verifying agree)", () => {
    const v = DRAIN_VECTOR;
    expect(signInternal(v.secret, v.ts, v.nonce, v.body)).toBe(v.sig);
  });

  const cases: [string, () => RequestInit][] = [
    ["a bad signature", () => signed("{}", { secret: "x".repeat(40) })],
    ["a stale timestamp (61 s)", () => signed("{}", { ts: NOW_S - 61 })],
    ["a future timestamp (61 s)", () => signed("{}", { ts: NOW_S + 61 })],
    ["a body tampered after signing", () => signed('{"queues":["notify"]}', { sigBody: "{}" })],
    ["no signature header", () => { const r = signed(); delete (r.headers as Record<string, string>)["X-Kitabo-Signature"]; return r; }],
    ["no timestamp header", () => { const r = signed(); delete (r.headers as Record<string, string>)["X-Kitabo-Timestamp"]; return r; }],
    ["no nonce header", () => { const r = signed(); delete (r.headers as Record<string, string>)["X-Kitabo-Nonce"]; return r; }],
    ["a short nonce", () => signed("{}", { nonce: "abcd" })],
    ["a truncated signature", () => { const r = signed(); const h = r.headers as Record<string, string>; h["X-Kitabo-Signature"] = h["X-Kitabo-Signature"]!.slice(0, 32); return r; }],
  ];
  it.each(cases)("%s → generic 401, no drain, no nonce spent", async (_name, req) => {
    const { app, drains, pending, nonces } = setup();
    await expectGeneric401(await app.request("/internal/jobs/drain", req()));
    await Promise.all(pending);
    expect(drains).toEqual([]);
    expect(nonces.size).toBe(0);
  });

  it("a reused nonce (replay) → 401 and no second drain", async () => {
    const { app, drains, pending } = setup();
    const req = signed();
    expect((await app.request("/internal/jobs/drain", req)).status).toBe(202);
    await expectGeneric401(await app.request("/internal/jobs/drain", req));
    await Promise.all(pending);
    expect(drains).toHaveLength(1);
  });

  it("a signed but malformed body → 400 after verification, no drain", async () => {
    const { app, drains } = setup();
    expect((await app.request("/internal/jobs/drain", signed('{"queues":["nope"]}'))).status).toBe(400);
    expect((await app.request("/internal/jobs/drain", signed("not json"))).status).toBe(400);
    expect(drains).toEqual([]);
  });

  it("refuses a body over 16 KiB", async () => {
    const { app } = setup();
    const big = JSON.stringify({ pad: "x".repeat(INTERNAL_MAX_BODY_BYTES) });
    expect((await app.request("/internal/jobs/drain", signed(big))).status).toBe(413);
  });

  it("is not reachable without the internal sub-app, and needs no JWT", async () => {
    const res = await testApp().request("/internal/jobs/drain", signed());
    expect(res.status).toBe(404);
  });

  it("never logs the signature or nonce", async () => {
    const { app, parsed } = setup();
    const req = signed();
    await app.request("/internal/jobs/drain", req);
    const text = JSON.stringify(parsed());
    expect(text).not.toContain((req.headers as Record<string, string>)["X-Kitabo-Signature"]);
    expect(text).not.toContain((req.headers as Record<string, string>)["X-Kitabo-Nonce"]);
  });
});
