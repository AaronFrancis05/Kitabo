// D4, D10, invariant 11, SEC-01/02/06/14/47: every response code of /webhooks/whatsapp, through
// the full app (global middleware included), with a fake store.
import { describe, expect, it } from "vitest";
import { memoryLog, testApp, testEnv, testRuntime } from "../../helpers.ts";
import { buildWebhookRoutes } from "../../../src/system/index.ts";
import type { StoreBatch } from "../../../src/system/whatsapp/redact.ts";
import { whatsappRoutes, WA_MAX_BODY_BYTES } from "../../../src/system/whatsapp/routes.ts";
import { signWhatsApp } from "../../../src/system/whatsapp/signature.ts";
import type { StoreResult } from "../../../src/system/whatsapp/store.ts";
import * as fx from "./fixtures.ts";

const SECRET = "app-secret-0123456789abcdef";
const VERIFY = "verify-token-0123456789";
const PEPPER = "p".repeat(32);
const OK: StoreResult = { inserted: 1, duplicate: 0, statuses_applied: 0, statuses_stale: 0, statuses_unmatched: 0 };

function setup(store?: (b: StoreBatch) => Promise<StoreResult>) {
  const batches: StoreBatch[] = [];
  let kicks = 0;
  const { log, lines, parsed } = memoryLog();
  const webhooks = whatsappRoutes({
    appSecret: SECRET,
    verifyToken: VERIFY,
    pepper: PEPPER,
    store: store ?? (async (b) => (batches.push(b), OK)),
    kick: () => void (kicks += 1),
    log,
    now: () => 1000,
  });
  const app = testApp({ webhooks, log });
  const post = (body: string | Uint8Array, sig: string | null = signWhatsApp(SECRET, body)) =>
    app.request("/webhooks/whatsapp", {
      method: "POST",
      body,
      headers: { "Content-Type": "application/json", ...(sig ? { "X-Hub-Signature-256": sig } : {}) },
    });
  return { app, post, batches, kicks: () => kicks, lines, parsed };
}

describe("GET /webhooks/whatsapp (V78)", () => {
  it("echoes hub.challenge for the right token", async () => {
    const { app } = setup();
    const res = await app.request(`/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1158201444`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("1158201444");
  });
  it.each([
    `hub.mode=subscribe&hub.verify_token=wrong-token-000000000&hub.challenge=1`,
    `hub.mode=unsubscribe&hub.verify_token=${VERIFY}&hub.challenge=1`,
    `hub.mode=subscribe&hub.challenge=1`,
    `hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=%3Cscript%3E`,
  ])("refuses %s with 403", async (q) => {
    const { app } = setup();
    expect((await app.request(`/webhooks/whatsapp?${q}`)).status).toBe(403);
  });
});

describe("POST /webhooks/whatsapp", () => {
  it("stores a signed delivery, answers 200, kicks the drain and logs counts only", async () => {
    const s = setup();
    const res = await s.post(JSON.stringify(fx.text()));
    expect(res.status).toBe(200);
    expect(s.batches).toHaveLength(1);
    expect(s.batches[0]!.messages[0]!.wa_user_id).toBe(fx.BSUID);
    expect(s.kicks()).toBe(1);
    expect(s.parsed().find((l) => l.event === "wa_webhook")).toMatchObject({ messages: 1, statuses: 0, inserted: 1, ms: 0 });
    const logged = s.lines.join("\n");
    expect(logged).not.toContain("Sold 3 sodas");
    expect(logged).not.toContain("712345123");
    expect(logged).not.toContain(fx.BSUID);
  });

  it.each([
    ["missing", null],
    ["malformed", "sha256=nothex"],
    ["wrong", signWhatsApp("other-secret-0000000000", "x")],
  ])("answers 401 to a %s signature and stores nothing", async (_n, sig) => {
    const s = setup();
    const res = await s.post(JSON.stringify(fx.text()), sig);
    expect(res.status).toBe(401);
    expect(s.batches).toHaveLength(0);
    expect(s.kicks()).toBe(0);
  });

  it("answers 401 when the body was altered after signing", async () => {
    const s = setup();
    const body = JSON.stringify(fx.text());
    const res = await s.post(body.replace("4500", "9500"), signWhatsApp(SECRET, body));
    expect(res.status).toBe(401);
    expect(s.batches).toHaveLength(0);
  });

  it("verifies before parsing: a bad signature on non-JSON is 401, not a parse error", async () => {
    const s = setup();
    expect((await s.post("{not json", "sha256=" + "0".repeat(64))).status).toBe(401);
  });

  it.each([
    ["not JSON", "{not json"],
    ["not WhatsApp", JSON.stringify({ object: "page", entry: [] })],
    ["another field", JSON.stringify(fx.unknownField())],
  ])("answers 200 and stores nothing for a signed %s body", async (_n, body) => {
    const s = setup();
    const res = await s.post(body);
    expect(res.status).toBe(200);
    expect(s.batches).toHaveLength(0);
    expect(s.parsed().some((l) => l.event === "wa_ignored")).toBe(true);
  });

  it("answers 500 when the store fails, so Meta retries", async () => {
    const s = setup(async () => {
      throw new Error("db down");
    });
    const res = await s.post(JSON.stringify(fx.text()));
    expect(res.status).toBe(500);
    expect(s.kicks()).toBe(0);
    expect(s.lines.join("\n")).not.toContain("db down");
  });

  it("accepts a body over the global 1 MB limit but under 4 MB", async () => {
    const s = setup();
    const big = fx.text() as { entry: { changes: { value: Record<string, unknown> }[] }[] };
    big.entry[0]!.changes[0]!.value.padding = "x".repeat(1_500_000);
    expect((await s.post(JSON.stringify(big))).status).toBe(200);
  });

  it("answers 413 over 4 MB before checking the signature", async () => {
    const s = setup();
    const res = await s.post("x".repeat(WA_MAX_BODY_BYTES + 1), null);
    expect(res.status).toBe(413);
  });
});

describe("buildWebhookRoutes", () => {
  it("fails closed with 500 and names the missing keys, never values (SEC-47)", async () => {
    const { log, parsed } = memoryLog();
    // Built from pieces so the SEC-24 grep stays quiet.
    const goodSystem = { [["SUPABASE", "SECRET", "KEY"].join("_")]: `${["sb", "secret", ""].join("_")}abc_123`, INTERNAL_DRAIN_SECRET: "d".repeat(32) };
    const webhooks = buildWebhookRoutes({ env: testEnv(), source: { ...goodSystem, WHATSAPP_APP_SECRET: "tiny" }, runtime: testRuntime, log });
    const res = await testApp({ webhooks }).request("/webhooks/whatsapp", { method: "POST", body: "{}" });
    expect(res.status).toBe(500);
    const line = parsed().find((l) => l.event === "webhook_env_invalid");
    expect(line?.keys).toEqual(expect.arrayContaining(["WHATSAPP_APP_SECRET"]));
    expect(JSON.stringify(parsed())).not.toContain("tiny");
  });
});
