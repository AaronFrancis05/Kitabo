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
