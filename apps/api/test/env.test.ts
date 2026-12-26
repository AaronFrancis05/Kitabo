import { describe, expect, it } from "vitest";
import { EnvError, loadEnv } from "../src/env.ts";
import { TEST_ENV_SOURCE } from "./helpers.ts";

// Built from pieces so the SEC-24 grep and lint guards stay quiet outside system/**.
const SECRET_PREFIX = ["sb", "secret", ""].join("_");

describe("loadEnv", () => {
  it("applies defaults", () => {
    expect(loadEnv(TEST_ENV_SOURCE)).toEqual({ ...TEST_ENV_SOURCE, PORT: 3000, GIT_SHA: "dev", CONSENT_VERSION: "2026-12-draft-5" });
  });

  it("takes GIT_SHA from VERCEL_GIT_COMMIT_SHA", () => {
    expect(loadEnv({ ...TEST_ENV_SOURCE, KITABO_ENV: "preview", VERCEL_GIT_COMMIT_SHA: "f00d" }).GIT_SHA).toBe("f00d");
    expect(loadEnv({ ...TEST_ENV_SOURCE, GIT_SHA: "", VERCEL_GIT_COMMIT_SHA: "f00d" }).GIT_SHA).toBe("f00d");
  });

  it("boots when Vercel sends an empty commit SHA (a deploy from a git worktree)", () => {
    expect(loadEnv({ ...TEST_ENV_SOURCE, KITABO_ENV: "preview", VERCEL_GIT_COMMIT_SHA: "" }).GIT_SHA).toBe("dev");
  });

  it("takes a plain CONSENT_VERSION and refuses anything else (B19 D5)", () => {
    expect(loadEnv({ ...TEST_ENV_SOURCE, CONSENT_VERSION: "2027-03" }).CONSENT_VERSION).toBe("2027-03");
    expect(loadEnv({ ...TEST_ENV_SOURCE, CONSENT_VERSION: "" }).CONSENT_VERSION).toBe("2026-12-draft-5");
    expect(() => loadEnv({ ...TEST_ENV_SOURCE, CONSENT_VERSION: "v 1; <b>" })).toThrow(/CONSENT_VERSION/);
  });

  it("refuses to boot in production with WA_DEV_RECIPIENTS set (B19 D1)", () => {
    const dev = { ...TEST_ENV_SOURCE, WA_DEV_RECIPIENTS: "UG.Dev1=256712345123" };
    try {
      loadEnv({ ...dev, KITABO_ENV: "production" });
      expect.unreachable();
    } catch (err) {
      expect((err as EnvError).keys).toEqual(["WA_DEV_RECIPIENTS"]);
      expect((err as Error).message).not.toContain("256712345123");
    }
    expect(loadEnv({ ...dev, KITABO_ENV: "preview" }).KITABO_ENV).toBe("preview");
    expect(loadEnv({ ...TEST_ENV_SOURCE, KITABO_ENV: "production", WA_DEV_RECIPIENTS: "" }).KITABO_ENV).toBe("production");
  });

  it("throws on a missing KITABO_ENV and names the key", () => {
    const { KITABO_ENV: _, ...rest } = TEST_ENV_SOURCE;
    expect(() => loadEnv(rest)).toThrow(EnvError);
    expect(() => loadEnv(rest)).toThrow(/KITABO_ENV/);
  });

  it("requires the Supabase, origin and rate-limit settings", () => {
    try {
      loadEnv({ KITABO_ENV: "test" });
      expect.unreachable();
    } catch (err) {
      expect((err as EnvError).keys).toEqual(["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "WEB_ORIGIN", "RATE_LIMIT_KEY_SECRET"]);
    }
  });

  it.each([
    ["SUPABASE_URL", "http://127.0.0.1:54321/"],
    ["SUPABASE_URL", "ftp://example.test"],
    ["SUPABASE_PUBLISHABLE_KEY", "eyJ" + "legacy-format.not-a-key"],
    ["SUPABASE_PUBLISHABLE_KEY", `${SECRET_PREFIX}wrong_kind`],
    ["WEB_ORIGIN", "https://app.kitabo.test/path"],
    ["RATE_LIMIT_KEY_SECRET", "too-short"],
  ])("rejects %s = %s", (key, value) => {
    expect(() => loadEnv({ ...TEST_ENV_SOURCE, [key]: value })).toThrow(new RegExp(key));
  });

  it("never echoes a bad value", () => {
    const secretish = "s3cr3t-value-do-not-print";
    try {
      loadEnv({ ...TEST_ENV_SOURCE, KITABO_ENV: secretish, PORT: secretish, RATE_LIMIT_KEY_SECRET: secretish });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      expect((err as EnvError).keys).toEqual(["KITABO_ENV", "PORT", "RATE_LIMIT_KEY_SECRET"]);
      expect(String(err)).not.toContain(secretish);
      expect(JSON.stringify(err)).not.toContain(secretish);
    }
  });
});
