// B19 D5: the public terms and privacy pages linked from the WhatsApp consent message.
import { describe, expect, it } from "vitest";
import { testApp, testEnv } from "../helpers.ts";

const PATHS = ["/legal/terms", "/legal/privacy"] as const;

describe("GET /legal/*", () => {
  for (const path of PATHS) {
    it(`${path}: 200 plain text with the consent version, no sign-in`, async () => {
      const res = await testApp({ env: testEnv({ CONSENT_VERSION: "2027-01-test" }) }).request(path);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("public, max-age=300");
      expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      const text = await res.text();
      expect(text).toContain("Draft, version 2027-01-test");
      // Invariant 14: any tax mention carries the label.
      if (/tax/i.test(text)) expect(text).toContain("estimate, not tax advice");
    });

    it(`${path}: shows the default version when none is set`, async () => {
      expect(await (await testApp().request(path)).text()).toContain("Draft, version 2026-12-draft-2");
    });

    it(`${path}: refuses other methods`, async () => {
      for (const method of ["POST", "PUT", "DELETE"]) {
        const res = await testApp().request(path, { method });
        expect([404, 405]).toContain(res.status);
      }
    });
  }

  it("/legal/privacy names every processor, Sunbird included (B22, ADR-0021)", async () => {
    const text = await (await testApp().request("/legal/privacy")).text();
    for (const name of ["Meta", "Supabase", "Vercel", "Anthropic", "Groq", "Sunbird"]) expect(text).toContain(name);
    expect(text).toMatch(/Sunbird keeps the recordings/);
  });

  it("serves nothing else under /legal", async () => {
    expect((await testApp().request("/legal/cookies")).status).toBe(404);
    expect((await testApp().request("/legal")).status).toBe(404);
  });
});
