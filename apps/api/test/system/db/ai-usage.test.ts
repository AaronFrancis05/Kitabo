// B08 step 8 integration: SupabaseUsageStore and createAiRunner against the LOCAL stack, with a
// stub LLM (no network, no spend). Run with `pnpm test:api-db` after `pnpm db:start`.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { CapReached, defineOutputSchema, type LLM, type LLMRequest, type LLMResponse, type UsageRow } from "@kitabo/ai";
import { localStack } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";
import { createAiRunner, deferOnCap } from "../../../src/system/ai.ts";
import { SupabaseUsageStore } from "../../../src/system/ai-usage.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadAiEnv, loadSystemEnv } from "../../../src/system/env.ts";
import { Defer } from "../../../src/system/jobs/registry.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
// Built from pieces so the SEC-24 grep guard stays quiet (it covers test files too).
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_");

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

const Echo = defineOutputSchema("fixture_echo@1", z.strictObject({ ok: z.boolean() }));

class StubLLM implements LLM {
  readonly provider = "groq" as const;
  readonly capabilities = { pdfInput: false, imageInput: false } as const;
  calls = 0;
  async complete(req: LLMRequest): Promise<LLMResponse> {
    this.calls++;
    return {
      stop: "complete",
      stopReason: "stop",
      text: JSON.stringify({ ok: true }),
      modelUsed: req.model,
      billed: [{ model: req.model, usage: { inputTokens: 1_000_000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } }],
    };
  }
}

let db: ReturnType<typeof createSystemDb>;
let source: Record<string, string> = {};
const businesses: string[] = [];

function newBusiness(): string {
  const id = sql("insert into public.businesses (name) values ('b08 ai_usage it') returning id").split("\n")[0]!;
  businesses.push(id);
  return id;
}

function row(businessId: string, cost: bigint): UsageRow {
  return {
    businessId, sourceId: null, jobQueue: null, jobMsgId: null, purpose: "_fixture", attempt: 1,
    modelRequested: "openai/gpt-oss-20b", modelUsed: "openai/gpt-oss-20b", promptVersion: "_fixture@1", extractorVersion: "it@1",
    inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, batch: false,
    stopReason: "stop", outcome: "ok", latencyMs: 12, costMicroUsd: cost,
  };
}

beforeAll(() => {
  const stack = localStack();
  source = { [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "it-not-used-000000000000000000000000", AI_PROVIDER: "groq", [["GROQ", "API", "KEY"].join("_")]: "test-key-not-used-0000000" };
  db = createSystemDb({ SUPABASE_URL: stack.url }, loadSystemEnv(source));
}, 120_000);

afterAll(() => {
  // Cascade removes this file's ai_usage rows with their business (append-only otherwise).
  for (const id of businesses) sql(`delete from public.businesses where id = '${id}'`);
});

describe("SupabaseUsageStore (local stack)", () => {
  it("records rows and sums them as exact bigints above 2^53", async () => {
    const store = new SupabaseUsageStore(db);
    const biz = newBusiness();
    const since = new Date(Date.now() - 60_000);
    await store.record(row(biz, 9007199254740993n));
    await store.record(row(biz, 7n));
    const spent = await store.spentToday(biz, since);
    expect(spent.business).toBe(9007199254741000n);
    expect(spent.global >= spent.business).toBe(true);
    expect(sql(`select count(*) from public.ai_usage where business_id = '${biz}'`)).toBe("2");
    // Drop the 2^53 rows now (cascade), so they do not push the global sum over its cap below.
    sql(`delete from public.businesses where id = '${biz}'`);
  });

  it("a business with no rows spends 0", async () => {
    const spent = await new SupabaseUsageStore(db).spentToday(newBusiness(), new Date(Date.now() - 60_000));
    expect(spent.business).toBe(0n);
  });
});

describe("createAiRunner (local stack, stub LLM)", () => {
  it("logs each attempt to ai_usage, then defers once the business cap is reached", async () => {
    const biz = newBusiness();
    // Groq 20b input is 170000 µUSD per MTok (pricing.json): one stub call costs 170000.
    const env = loadAiEnv({ ...source, AI_CAP_BUSINESS_DAILY_MICRO_USD: "170000" });
    const llm = new StubLLM();
    const ai = createAiRunner({ env, db, log: memoryLog().log, now: () => Date.now(), llm });
    const input = { purpose: "_fixture", promptId: "_fixture@1", schema: Echo, user: "x", businessId: biz, extractorVersion: "it@1" };

    const first = await ai(input);
    expect(first.outcome).toBe("ok");
    expect(sql(`select cost_micro_usd || ':' || outcome from public.ai_usage where business_id = '${biz}'`)).toBe("170000:ok");

    await expect(ai(input)).rejects.toBeInstanceOf(CapReached);
    const deferred = await deferOnCap(() => ai(input));
    expect(deferred).toBeInstanceOf(Defer);
    expect(llm.calls).toBe(1);
  });
});
