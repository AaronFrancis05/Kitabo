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

  it("half a Sunbird setup turns voice off with a warning naming the key; the jobs still run (B22 D7)", () => {
    const { log, parsed } = memoryLog();
    const k = (...p: string[]) => p.join("_");
    const source = {
      [k("SUPABASE", "SECRET", "KEY")]: `${k("sb", "secret", "")}abc_123`, INTERNAL_DRAIN_SECRET: "d".repeat(32),
      AI_PROVIDER: "groq", [k("GROQ", "API", "KEY")]: "k".repeat(40),
      [k("WHATSAPP", "ACCESS", "TOKEN")]: "t".repeat(40), [k("WHATSAPP", "APP", "SECRET")]: "a".repeat(32),
      [k("WHATSAPP", "VERIFY", "TOKEN")]: "v".repeat(32), WHATSAPP_PHONE_NUMBER_ID: "1".repeat(15),
      WHATSAPP_GRAPH_VERSION: "v23.0", [k("PHONE", "HASH", "PEPPER")]: "p".repeat(43),
    };
    const warned = (extra: Record<string, string>, event = "voice_notes_disabled") => {
      buildInternalRoutes({ env: testEnv(), source: { ...source, ...extra }, runtime: testRuntime, log });
      const lines = parsed();
      expect(lines.filter((l) => l.event === "whatsapp_jobs_disabled" || l.event === "system_env_invalid")).toEqual([]);
      return lines.filter((l) => l.event === event).map((l) => l.keys);
    };
    expect(warned({})).toEqual([]);
    expect(warned({ SUNBIRD_API_KEY: "s".repeat(40), SUNBIRD_MICRO_USD_PER_MINUTE: "15000" })).toEqual([]);
    expect(warned({ SUNBIRD_API_KEY: "s".repeat(40) })).toEqual([["SUNBIRD_MICRO_USD_PER_MINUTE"]]);
    // B25: the comment needs Claude. With Groq, or a typo, reports go out without one and nothing else stops.
    expect(warned({ REPORT_COMMENT_ENABLED: "false" }, "report_comments_disabled")).toEqual([]);
    expect(warned({ REPORT_COMMENT_ENABLED: "true" }, "report_comments_disabled")).toEqual([["REPORT_COMMENT_ENABLED"]]);
  });
});
