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
});
