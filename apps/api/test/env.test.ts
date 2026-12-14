import { describe, expect, it } from "vitest";
import { EnvError, loadEnv } from "../src/env.ts";

describe("loadEnv", () => {
  it("applies defaults", () => {
    expect(loadEnv({ KITABO_ENV: "test" })).toEqual({ KITABO_ENV: "test", PORT: 3000, GIT_SHA: "dev" });
  });

  it("takes GIT_SHA from VERCEL_GIT_COMMIT_SHA", () => {
    expect(loadEnv({ KITABO_ENV: "preview", VERCEL_GIT_COMMIT_SHA: "f00d" }).GIT_SHA).toBe("f00d");
  });

  it("throws on a missing KITABO_ENV and names the key", () => {
    expect(() => loadEnv({})).toThrow(EnvError);
    expect(() => loadEnv({})).toThrow(/KITABO_ENV/);
  });

  it("never echoes a bad value", () => {
    const secretish = "s3cr3t-value-do-not-print";
    try {
      loadEnv({ KITABO_ENV: secretish, PORT: secretish });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      expect((err as EnvError).keys).toEqual(["KITABO_ENV", "PORT"]);
      expect(String(err)).not.toContain(secretish);
      expect(JSON.stringify(err)).not.toContain(secretish);
    }
  });
});
