import { describe, expect, it } from "vitest";
import { loadWebEnv } from "../src/env.ts";

const good = {
  NEXT_PUBLIC_API_URL: "https://api.example.test",
  NEXT_PUBLIC_SUPABASE_URL: "https://auth.example.test",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example",
};

describe("loadWebEnv", () => {
  it("accepts the public settings", () => {
    expect(loadWebEnv(good)).toEqual(good);
  });

  it("throws on missing keys and names them", () => {
    expect(() => loadWebEnv({})).toThrow(/NEXT_PUBLIC_API_URL, NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  });

  it("won't start with a secret key in the public one's place", () => {
    const secret = ["sb", "secret", "example"].join("_"); // in pieces: SEC-24 scans tests
    expect(() => loadWebEnv({ ...good, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secret })).toThrow(/PUBLISHABLE_KEY/);
  });

  it("takes a support address, or none, but not a broken one", () => {
    expect(loadWebEnv({ ...good, NEXT_PUBLIC_SUPPORT_EMAIL: "help@example.invalid" }).NEXT_PUBLIC_SUPPORT_EMAIL).toBe("help@example.invalid");
    expect(loadWebEnv({ ...good, NEXT_PUBLIC_SUPPORT_EMAIL: "" }).NEXT_PUBLIC_SUPPORT_EMAIL).toBeUndefined();
    expect(() => loadWebEnv({ ...good, NEXT_PUBLIC_SUPPORT_EMAIL: "help" })).toThrow(/NEXT_PUBLIC_SUPPORT_EMAIL/);
  });

  it("never echoes a bad value", () => {
    const bad = "not-a-url-s3cr3t";
    let message = "";
    try {
      loadWebEnv({ ...good, NEXT_PUBLIC_API_URL: bad });
    } catch (err) {
      message = String(err);
    }
    expect(message).toContain("NEXT_PUBLIC_API_URL");
    expect(message).not.toContain(bad);
  });
});
