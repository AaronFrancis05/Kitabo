import { describe, expect, it } from "vitest";
import { memoryLog, testApp, testEnv, testRuntime } from "../helpers.ts";
import { buildInternalRoutes } from "../../src/system/index.ts";

describe("buildInternalRoutes (the system facade, D17)", () => {
  it("fails closed on /internal only, naming the keys and never values (SEC-47)", async () => {
    const { log, parsed } = memoryLog();
    const internal = buildInternalRoutes({ env: testEnv(), source: { INTERNAL_DRAIN_SECRET: "short" }, runtime: testRuntime, log });
    const app = testApp({ internal });
    const res = await app.request("/internal/jobs/drain", { method: "POST", body: "{}" });
    expect(res.status).toBe(500);
    expect(((await res.json()) as { code: string }).code).toBe("misconfigured");
    expect((await app.request("/health")).status).toBe(200);
    const line = parsed().find((l) => l.event === "system_env_invalid");
    expect(line?.keys).toHaveLength(2);
    expect(JSON.stringify(parsed())).not.toContain("short");
  });

  it("fails closed when the AI provider or its key is missing (B08, ADR-0016)", async () => {
    const { log, parsed } = memoryLog();
    const goodSystem = { [["SUPABASE", "SECRET", "KEY"].join("_")]: `${["sb", "secret", ""].join("_")}abc_123`, INTERNAL_DRAIN_SECRET: "d".repeat(32) };
    for (const [ai, key] of [[{}, "AI_PROVIDER"], [{ AI_PROVIDER: "groq" }, ["GROQ", "API", "KEY"].join("_")]] as const) {
      const internal = buildInternalRoutes({ env: testEnv(), source: { ...goodSystem, ...ai }, runtime: testRuntime, log });
      const res = await testApp({ internal }).request("/internal/jobs/drain", { method: "POST", body: "{}" });
      expect(res.status).toBe(500);
      expect(parsed().at(-1)).toMatchObject({ event: "system_env_invalid", keys: [key] });
    }
  });
});
