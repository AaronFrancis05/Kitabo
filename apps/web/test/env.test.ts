import { describe, expect, it } from "vitest";
import { loadWebEnv } from "../src/env.ts";

describe("loadWebEnv", () => {
  it("accepts an https API URL", () => {
    expect(loadWebEnv({ NEXT_PUBLIC_API_URL: "https://api.example.test" }).NEXT_PUBLIC_API_URL).toBe(
      "https://api.example.test",
    );
  });

  it("throws on a missing key and names it", () => {
    expect(() => loadWebEnv({})).toThrow(/NEXT_PUBLIC_API_URL/);
  });

  it("takes a support address, or none, but not a broken one", () => {
    const NEXT_PUBLIC_API_URL = "https://api.example.test";
    expect(loadWebEnv({ NEXT_PUBLIC_API_URL, NEXT_PUBLIC_SUPPORT_EMAIL: "help@example.invalid" }).NEXT_PUBLIC_SUPPORT_EMAIL).toBe("help@example.invalid");
    expect(loadWebEnv({ NEXT_PUBLIC_API_URL, NEXT_PUBLIC_SUPPORT_EMAIL: "" }).NEXT_PUBLIC_SUPPORT_EMAIL).toBeUndefined();
    expect(() => loadWebEnv({ NEXT_PUBLIC_API_URL, NEXT_PUBLIC_SUPPORT_EMAIL: "help" })).toThrow(/NEXT_PUBLIC_SUPPORT_EMAIL/);
  });

  it("never echoes a bad value", () => {
    const bad = "not-a-url-s3cr3t";
    expect(() => loadWebEnv({ NEXT_PUBLIC_API_URL: bad })).toThrow(/NEXT_PUBLIC_API_URL/);
    try {
      loadWebEnv({ NEXT_PUBLIC_API_URL: bad });
    } catch (err) {
      expect(String(err)).not.toContain(bad);
    }
  });
});
