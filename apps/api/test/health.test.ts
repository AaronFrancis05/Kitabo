import { describe, expect, it } from "vitest";
import { HealthResponse } from "@kitabo/contracts";
import { createApp } from "../src/app.ts";
import { loadEnv } from "../src/env.ts";
import { testRuntime } from "./helpers.ts";

describe("GET /health", () => {
  it("returns 200 with a HealthResponse body", async () => {
    const env = loadEnv({ KITABO_ENV: "test", GIT_SHA: "abc123", VERCEL_REGION: "fra1" });
    const res = await createApp({ env, runtime: testRuntime }).request("/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(HealthResponse.parse(await res.json())).toEqual({
      status: "ok",
      env: "test",
      version: "abc123",
      region: "fra1",
    });
  });

  it("reports a null region off Vercel", async () => {
    const env = loadEnv({ KITABO_ENV: "development" });
    const res = await createApp({ env, runtime: testRuntime }).request("/health");
    expect(HealthResponse.parse(await res.json()).region).toBeNull();
  });

  it("returns a generic 404 body for unknown paths", async () => {
    const env = loadEnv({ KITABO_ENV: "test" });
    const res = await createApp({ env, runtime: testRuntime }).request("/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ code: "not_found", message: "Not found" });
  });
});
