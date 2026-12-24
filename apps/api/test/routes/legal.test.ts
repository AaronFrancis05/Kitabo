// B19 D5: the public terms and privacy pages, which web setup asks people to agree to (B23).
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
      expect(await (await testApp().request(path)).text()).toContain("Draft, version 2026-12-draft-5");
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

  it("/legal/privacy tells what B23 keeps: the email, Google, the connected number and the 7-day purge (ADR-0023)", async () => {
    // Lines are wrapped for reading, so match on the text with the breaks folded.
    const text = (await (await testApp().request("/legal/privacy")).text()).replace(/\s+/g, " ");
    expect(text).toContain("Your email address is kept with your sign-in account, not in your books");
    expect(text).toContain("Google tells Kitabo your email address, your name and your profile picture");
    expect(text).toContain("You can connect one WhatsApp number to your account");
    expect(text).toContain("If you never connect, these are deleted 7 days after your first message");
  });

  it("/legal/privacy tells about the Monday message, what is kept and how to stop it (B24, ADR-0050, SEC-48)", async () => {
    const text = (await (await testApp().request("/legal/privacy")).text()).replace(/\s+/g, " ");
    expect(text).toContain("a summary of the past week, on Monday morning");
    expect(text).toContain("Send STOP to end this summary and START to get it again");
    expect(text).toContain("Kitabo keeps those totals and whether the message was sent");
  });

  it("/legal/privacy tells about monthly reports: what is in one, the kept copy and Meta's 30 days (B25, V228)", async () => {
    const text = (await (await testApp().request("/legal/privacy")).text()).replace(/\s+/g, " ");
    expect(text).toContain("makes a PDF with the shop's name and that month's totals");
    expect(text).toContain("Kitabo keeps a copy of each report it makes");
    expect(text).toContain("uploaded to Meta first, and Meta keeps that upload for 30 days");
  });

  it("neither page describes the retired chat sign-up (B19)", async () => {
    for (const path of PATHS) expect(await (await testApp().request(path)).text()).not.toMatch(/No thanks|same message|during sign-up/);
  });

  it("serves nothing else under /legal", async () => {
    expect((await testApp().request("/legal/cookies")).status).toBe(404);
    expect((await testApp().request("/legal")).status).toBe(404);
  });
});
