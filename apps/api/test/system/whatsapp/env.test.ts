// SEC-47: bad WhatsApp settings name the keys and never echo the values.
import { describe, expect, it } from "vitest";
import { EnvError } from "../../../src/env.ts";
import { loadWhatsAppEnv } from "../../../src/system/env.ts";

export const GOOD_WA_ENV = {
  WHATSAPP_APP_SECRET: "a".repeat(32),
  WHATSAPP_VERIFY_TOKEN: "v".repeat(24),
  WHATSAPP_ACCESS_TOKEN: "t".repeat(40),
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  PHONE_HASH_PEPPER: "p".repeat(32),
  TERMS_URL: "https://kitabo.test/legal/terms",
  PRIVACY_URL: "https://kitabo.test/legal/privacy",
};

const DEV = "UG.Dev1=256712345123,UG.Dev2=+256701234567";

function keysOf(fn: () => unknown): string[] {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(EnvError);
    expect(String((err as Error).message)).not.toContain("tooshort");
    return [...(err as EnvError).keys];
  }
  throw new Error("expected EnvError");
}

describe("loadWhatsAppEnv", () => {
  it("accepts good settings and defaults the Graph version to v27.0", () => {
    const env = loadWhatsAppEnv(GOOD_WA_ENV);
    expect(env.WHATSAPP_GRAPH_VERSION).toBe("v27.0");
    expect(env.ADMIN_WA_USER_ID).toBeUndefined();
    expect(env.WA_DEV_RECIPIENTS.size).toBe(0);
  });
  it("names every missing key", () => {
    expect(keysOf(() => loadWhatsAppEnv({})).sort()).toEqual([
      "PHONE_HASH_PEPPER",
      "PRIVACY_URL",
      "TERMS_URL",
      "WHATSAPP_ACCESS_TOKEN",
      "WHATSAPP_APP_SECRET",
      "WHATSAPP_PHONE_NUMBER_ID",
      "WHATSAPP_VERIFY_TOKEN",
    ]);
  });
  it("requires https consent links (B19 D5)", () => {
    expect(keysOf(() => loadWhatsAppEnv({ ...GOOD_WA_ENV, TERMS_URL: "http://kitabo.test/legal/terms" }))).toEqual(["TERMS_URL"]);
    expect(keysOf(() => loadWhatsAppEnv({ ...GOOD_WA_ENV, PRIVACY_URL: "not a url" }))).toEqual(["PRIVACY_URL"]);
  });

  describe("WA_DEV_RECIPIENTS (B19 D1)", () => {
    it("parses BSUID=phone pairs into a map of E.164 numbers outside production", () => {
      for (const KITABO_ENV of ["development", "test", "preview"]) {
        const env = loadWhatsAppEnv({ ...GOOD_WA_ENV, KITABO_ENV, WA_DEV_RECIPIENTS: DEV });
        expect([...env.WA_DEV_RECIPIENTS]).toEqual([
          ["UG.Dev1", "+256712345123"],
          ["UG.Dev2", "+256701234567"],
        ]);
      }
    });
    it("is refused in production, or with no KITABO_ENV, without echoing the phones", () => {
      for (const KITABO_ENV of ["production", undefined]) {
        try {
          loadWhatsAppEnv({ ...GOOD_WA_ENV, KITABO_ENV, WA_DEV_RECIPIENTS: DEV });
          expect.unreachable();
        } catch (err) {
          expect((err as EnvError).keys).toEqual(["WA_DEV_RECIPIENTS"]);
          expect((err as Error).message).not.toMatch(/[0-9]{7,}/);
        }
      }
    });
    it("refuses a bad, repeated or over-long list", () => {
      for (const bad of ["UG.Dev1", "256712345123=UG.Dev1", "UG.Dev1=abc", "UG.Dev1=256712345123,UG.Dev1=256701234567", ",", Array.from({ length: 6 }, (_, i) => `UG.D${i}=25671234512${i}`).join(",")]) {
        expect(keysOf(() => loadWhatsAppEnv({ ...GOOD_WA_ENV, KITABO_ENV: "test", WA_DEV_RECIPIENTS: bad }))).toEqual(["WA_DEV_RECIPIENTS"]);
      }
    });
    it("treats an empty value as unset, even in production", () => {
      expect(loadWhatsAppEnv({ ...GOOD_WA_ENV, KITABO_ENV: "production", WA_DEV_RECIPIENTS: " " }).WA_DEV_RECIPIENTS.size).toBe(0);
    });
  });
  it("treats empty strings as missing", () => {
    expect(keysOf(() => loadWhatsAppEnv({ ...GOOD_WA_ENV, WHATSAPP_APP_SECRET: "" }))).toEqual(["WHATSAPP_APP_SECRET"]);
  });
  it("refuses a short pepper without echoing it", () => {
    expect(keysOf(() => loadWhatsAppEnv({ ...GOOD_WA_ENV, PHONE_HASH_PEPPER: "tooshort" }))).toEqual(["PHONE_HASH_PEPPER"]);
  });
  it("refuses an admin address that is a phone, not a BSUID", () => {
    expect(keysOf(() => loadWhatsAppEnv({ ...GOOD_WA_ENV, ADMIN_WA_USER_ID: "256712345123" }))).toEqual(["ADMIN_WA_USER_ID"]);
    expect(loadWhatsAppEnv({ ...GOOD_WA_ENV, ADMIN_WA_USER_ID: "UG.Admin1" }).ADMIN_WA_USER_ID).toBe("UG.Admin1");
  });
  it("refuses a malformed Graph version", () => {
    expect(keysOf(() => loadWhatsAppEnv({ ...GOOD_WA_ENV, WHATSAPP_GRAPH_VERSION: "27" }))).toEqual(["WHATSAPP_GRAPH_VERSION"]);
  });
});
