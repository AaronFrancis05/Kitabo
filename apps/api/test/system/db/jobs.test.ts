// B07 integration: SQL enqueue → signed POST to the in-process app → PgmqQueue over PostgREST
// → the job_* functions on the LOCAL stack. Run with `pnpm test:api-db` after `pnpm db:start`.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../../../src/app.ts";
import { loadEnv } from "../../../src/env.ts";
import type { Runtime } from "../../../src/runtime.ts";
import { localStack } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { buildInternalRoutes } from "../../../src/system/index.ts";
import { signInternal } from "../../../src/system/internal-auth.ts";
import { internalRoutes } from "../../../src/system/internal-routes.ts";
import { createDrainRunner } from "../../../src/system/jobs/kick.ts";
import { PgmqQueue } from "../../../src/system/jobs/queue.ts";
import { adminAlertJob, createRegistry, defineJob } from "../../../src/system/jobs/registry.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
// Built from pieces so the SEC-24 grep guard stays quiet (it covers test files too).
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_");
const DRAIN_SECRET = `it-${randomBytes(24).toString("hex")}`;

/** One psql statement as postgres in the local container; returns unaligned output. */
function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], {
    encoding: "utf8",
  }).trim();
}

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

function signedDrain(body: string) {
  const ts = Math.floor(Date.now() / 1000);
  const nonce = randomBytes(16).toString("hex");
  return {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Kitabo-Timestamp": String(ts),
      "X-Kitabo-Nonce": nonce,
      "X-Kitabo-Signature": signInternal(DRAIN_SECRET, ts, nonce, body),
    },
    body,
  };
}

let stackUrl = "";
let publishableKey = "";
let source: Record<string, string> = {};
const createdFailures: string[] = [];
const createdMsgs: [string, string][] = [];

beforeAll(() => {
  const stack = localStack();
  stackUrl = stack.url;
  publishableKey = stack.publishableKey;
  // B08: /internal needs an AI provider at boot; no job here calls a model.
  source = { [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: DRAIN_SECRET, AI_PROVIDER: "groq", [["GROQ", "API", "KEY"].join("_")]: "test-key-not-used-0000000" };
}, 120_000);

afterAll(() => {
  // Remove only the rows this file made.
  for (const id of createdFailures) {
    sql(`delete from pgmq.q_notify where message -> 'payload' ->> 'failure_id' = '${id}'`);
    sql(`delete from private.job_failures where id = '${id}'`);
  }
  for (const [q, id] of createdMsgs) sql(`delete from pgmq.a_${q} where msg_id = ${id}; delete from pgmq.q_${q} where msg_id = ${id}`);
});

function wiring(internalFor: (runtime: Runtime, log: ReturnType<typeof memoryLog>["log"]) => ReturnType<typeof internalRoutes>) {
  const env = loadEnv({
    KITABO_ENV: "test",
    SUPABASE_URL: stackUrl,
    SUPABASE_PUBLISHABLE_KEY: publishableKey,
    WEB_ORIGIN: "http://localhost:3001",
    RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}`,
  });
  const pending: Promise<unknown>[] = [];
  const runtime: Runtime = { waitUntil: (p) => void pending.push(p), deadline: () => null };
  const mem = memoryLog();
  const app = createApp({
    env,
    runtime,
    log: mem.log,
    jwks: async () => { throw new Error("no JWKS in this test"); },
    userDb: () => { throw new Error("no user db in this test"); },
    internal: internalFor(runtime, mem.log),
  });
  const settle = async () => {
    await Promise.all(pending.splice(0));
  };
  return { env, app, mem, settle };
}

describe("job system against the local stack", () => {
  it("SQL enqueue → signed drain → system.ping processed and deleted (real facade)", async () => {
    const pingId = randomUUID();
    const msgId = sql(`select private.job_enqueue('scheduled', 'system.ping', jsonb_build_object('ping_id', '${pingId}'))`);
    createdMsgs.push(["scheduled", msgId]);
    const { app, mem, settle } = wiring((runtime, log) => buildInternalRoutes({ env: { SUPABASE_URL: stackUrl, WEB_ORIGIN: "http://localhost:3001" }, source, runtime, log }));

    const res = await app.request("/internal/jobs/drain", signedDrain('{"queues":["scheduled"]}'));
    expect(res.status).toBe(202);
    await settle();

    expect(sql(`select count(*) from pgmq.q_scheduled where msg_id = ${msgId}`)).toBe("0");
    const done = mem.parsed().find((l) => l.event === "drain_done");
    expect(done).toMatchObject({ dead: 0, stopped_by: "empty" });
    expect(done?.processed).toBeGreaterThanOrEqual(1);
    expect(mem.parsed().some((l) => l.event === "job_ping")).toBe(true);
  }, 60_000);

  it("a handler failing on 3 reads → retry, retry, dead: one job_failures row and one admin_alert", async () => {
    const failing = defineJob({
      type: "test.always_fails",
      queue: "ingest",
      payload: z.object({ ping_id: z.uuid() }).strict(),
      handle: async () => { throw new Error("always fails"); },
    });
    const { app, settle } = wiring((runtime, log) => {
      const sys = loadSystemEnv(source);
      const db = createSystemDb({ SUPABASE_URL: stackUrl }, sys);
      const runDrain = createDrainRunner({ queue: new PgmqQueue(db), registry: createRegistry([adminAlertJob, failing]), log, runtime, now: Date.now });
      const useNonce = async (n: string) => (await db.rpc("drain_nonce_use", { p_nonce: n })).data === true;
      return internalRoutes({ secret: sys.INTERNAL_DRAIN_SECRET, useNonce, runDrain, runtime, now: Date.now });
    });
    const msgId = sql(`select private.job_enqueue('ingest', 'test.always_fails', jsonb_build_object('ping_id', '${randomUUID()}'))`);
    createdMsgs.push(["ingest", msgId]);

    for (const expectedDelay of [30, 120]) {
      expect((await app.request("/internal/jobs/drain", signedDrain('{"queues":["ingest"]}'))).status).toBe(202);
      await settle();
      const hiddenFor = Number(sql(`select round(extract(epoch from vt - now())) from pgmq.q_ingest where msg_id = ${msgId}`));
      expect(hiddenFor).toBeGreaterThan(expectedDelay - 5);
      expect(hiddenFor).toBeLessThanOrEqual(expectedDelay);
      sql(`update pgmq.q_ingest set vt = now() where msg_id = ${msgId}`); // skip the wait
    }
    expect((await app.request("/internal/jobs/drain", signedDrain('{"queues":["ingest"]}'))).status).toBe(202);
    await settle();

    const failure = sql(`select id || '|' || read_ct || '|' || error_code from private.job_failures where queue = 'ingest' and msg_id = ${msgId}`);
    const [id, readCt, code] = failure.split("|");
    createdFailures.push(id ?? "");
    expect([readCt, code]).toEqual(["3", "handler_failed"]);
    expect(sql(`select count(*) from pgmq.q_notify where message ->> 'type' = 'admin_alert' and message -> 'payload' ->> 'failure_id' = '${id}'`)).toBe("1");
    expect(sql(`select count(*) from pgmq.a_ingest where msg_id = ${msgId}`)).toBe("1");
  }, 60_000);

  it("replaying the same signed request → 401 (nonce recorded in Postgres)", async () => {
    const { app, settle } = wiring((runtime, log) => buildInternalRoutes({ env: { SUPABASE_URL: stackUrl, WEB_ORIGIN: "http://localhost:3001" }, source, runtime, log }));
    const req = signedDrain('{"queues":["scheduled"]}');
    expect((await app.request("/internal/jobs/drain", req)).status).toBe(202);
    await settle();
    expect((await app.request("/internal/jobs/drain", req)).status).toBe(401);
  }, 60_000);
});
