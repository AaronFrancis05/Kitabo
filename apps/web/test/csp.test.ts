import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "../src/csp.ts";

const base = { nonce: "abc", authOrigin: "https://auth.example.test" };

describe("contentSecurityPolicy", () => {
  it("is strict in production", () => {
    const csp = contentSecurityPolicy({ ...base, dev: false });
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic';");
    expect(csp).toContain("style-src 'self' 'nonce-abc';");
    expect(csp).toContain("connect-src 'self' https://auth.example.test;");
    expect(csp).not.toContain("unsafe");
  });

  it("never allows inline scripts, not even in development", () => {
    const script = contentSecurityPolicy({ ...base, dev: true }).split("; ").find((d) => d.startsWith("script-src"));
    expect(script).toContain("'unsafe-eval'");
    expect(script).not.toContain("unsafe-inline");
  });
});
