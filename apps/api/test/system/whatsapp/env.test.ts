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
};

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
  });
  it("names every missing key", () => {
    expect(keysOf(() => loadWhatsAppEnv({})).sort()).toEqual(
      ["PHONE_HASH_PEPPER", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN"],
    );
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
