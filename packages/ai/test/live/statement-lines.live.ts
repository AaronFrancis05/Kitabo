// B12 step 13 (Groq) and step 14 (Anthropic, waits for a key): the INVENTED two-page statement
// through statementLinesLlm on the real provider named by AI_PROVIDER. Skips without a key.
// No real data (SEC-35). Prints counts only, never the document or the model's output.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AnthropicLLM } from "../../src/anthropic-llm.ts";
import { statementLinesLlm } from "../../src/extractors/statement-lines.ts";
import { GroqLLM } from "../../src/groq-llm.ts";
import type { LLM } from "../../src/llm.ts";
import { MemoryUsageStore, memoryLog } from "../helpers.ts";
import { PAGE_1, PAGE_2 } from "../statement-fixtures.ts";

const provider = process.env.AI_PROVIDER;
const key = provider === "anthropic" ? process.env[["ANTHROPIC", "API", "KEY"].join("_")] : process.env[["GROQ", "API", "KEY"].join("_")];
const ready = (provider === "anthropic" || provider === "groq") && !!key;

describe.skipIf(!ready)(`live statement_lines_llm (${provider ?? "no provider"})`, () => {
  it("reads the invented statement: schema-valid, located, and it reconciles", async () => {
    const llm: LLM = provider === "anthropic" ? new AnthropicLLM({ apiKey: key }) : new GroqLLM({ apiKey: key });
    const usage = new MemoryUsageStore();
    // The plan's session cap: USD 0.10.
    const deps = { llm, usage, caps: { businessDailyMicroUsd: 100_000n, globalDailyMicroUsd: 100_000n }, log: memoryLog(), now: () => Date.now(), rand: Math.random };
    const r = await statementLinesLlm([PAGE_1, PAGE_2], { businessId: randomUUID(), currencyExponent: 0 }, deps);

    console.log(JSON.stringify({
      status: r.status,
      pages: r.pages.map((p) => p.status),
      candidates: r.candidates.length,
      locators: r.candidates.map((c) => `${c.locator.page}:${c.locator.line}`),
      reviewReasons: r.candidates.map((c) => c.review_reasons.length),
      reconciled: r.reconciliation?.ok ?? null,
      failures: r.reconciliation?.failures.map((f) => f.check) ?? [],
      rerunPage: r.reconciliation?.rerunPage ?? null,
      instructionsSeen: r.flags.instructions_seen,
      tokens: r.phoneTokens.size,
      calls: usage.rows.map((u) => ({ model: u.modelUsed, outcome: u.outcome, in: u.inputTokens, out: u.outputTokens, cacheRead: u.cacheReadInputTokens, costMicroUsd: u.costMicroUsd.toString() })),
    }));

    expect(r.status).toBe("ok");
    expect(r.candidates).toHaveLength(4);
    expect(r.candidates.map((c) => c.amount_minor)).toEqual([50_000n, 30_000n, 20_000n, 15_000n]);
    expect(r.reconciliation?.ok).toBe(true);
  });
});
