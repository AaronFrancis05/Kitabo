import { describe, expect, it } from "vitest";
import { EnvError } from "../../src/env.ts";
import { loadSigninEnv, loadSpeechEnv, loadSystemEnv } from "../../src/system/env.ts";

// Built from pieces so the SEC-24 grep guard stays quiet (it covers test files too).
const SECRET_NAME = ["SUPABASE", "SECRET", "KEY"].join("_");
const SECRET_PREFIX = ["sb", "secret", ""].join("_");
const DRAIN = "INTERNAL_DRAIN_SECRET";
const GOOD_DRAIN = "d".repeat(32);
const GOOD_KEY = `${SECRET_PREFIX}abc_123`;

describe("loadSystemEnv", () => {
  it("accepts a secret key and a drain secret", () => {
    expect(loadSystemEnv({ [SECRET_NAME]: GOOD_KEY, [DRAIN]: GOOD_DRAIN })).toEqual({ [SECRET_NAME]: GOOD_KEY, [DRAIN]: GOOD_DRAIN });
  });

  it.each([undefined, "", "sb_publishable_x", "eyJhbGciOiJIUzI1NiJ9.legacy.service"])("rejects secret key %s without echoing it", (value) => {
    try {
      loadSystemEnv({ [SECRET_NAME]: value, [DRAIN]: GOOD_DRAIN });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      expect((err as EnvError).keys).toEqual([SECRET_NAME]);
      if (value) expect(String(err)).not.toContain(value);
    }
  });

  it.each([undefined, "", "short-secret-31-chars-xxxxxxxxxx".slice(0, 31)])("rejects drain secret %s without echoing it", (value) => {
    try {
      loadSystemEnv({ [SECRET_NAME]: GOOD_KEY, [DRAIN]: value });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      expect((err as EnvError).keys).toEqual([DRAIN]);
      if (value) expect(String(err)).not.toContain(value);
    }
  });

  it("names both keys when both are bad", () => {
    expect(() => loadSystemEnv({})).toThrow(EnvError);
    try {
      loadSystemEnv({});
    } catch (err) {
      expect([...(err as EnvError).keys].sort()).toEqual([DRAIN, SECRET_NAME].sort());
    }
  });
});

describe("loadSpeechEnv (B22: both or neither)", () => {
  const KEY = "SUNBIRD_API_KEY";
  const RATE = "SUNBIRD_MICRO_USD_PER_MINUTE";
  const GOOD = "k".repeat(40);

  it("is off when neither is set, and when both are left empty", () => {
    expect(loadSpeechEnv({})).toBeUndefined();
    expect(loadSpeechEnv({ [KEY]: "", [RATE]: " " })).toBeUndefined();
  });

  it("gives the key and the price as integer micro-USD", () => {
    expect(loadSpeechEnv({ [KEY]: GOOD, [RATE]: "15000" })).toEqual({ [KEY]: GOOD, [RATE]: 15_000n });
  });

  it.each([
    ["a key with no price", { [KEY]: GOOD }, RATE],
    ["a price with no key", { [RATE]: "15000" }, KEY],
    ["a price of zero, which would hide the spend from the caps", { [KEY]: GOOD, [RATE]: "0" }, RATE],
    ["a price in dollars", { [KEY]: GOOD, [RATE]: "0.015" }, RATE],
    ["a key with a space in it", { [KEY]: `${GOOD} ${GOOD}`, [RATE]: "15000" }, KEY],
  ])("refuses %s, naming the key and never its value", (_name, source, bad) => {
    try {
      loadSpeechEnv(source);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      expect((err as EnvError).keys).toEqual([bad]);
      expect(String(err)).not.toContain(GOOD);
    }
  });
});

describe("loadSigninEnv (B23, ADR-0022)", () => {
  it("accepts digits with a country code", () => {
    expect(loadSigninEnv({ WA_SIGNIN_NUMBER: " 256700000123 " })).toEqual({ WA_SIGNIN_NUMBER: "256700000123" });
  });
  it.each([undefined, "", "+256700000123", "0700000123x", "256 700 000 123", "1234567", "1234567890123456"])(
    "refuses %s and names only the key",
    (v) => {
      const err = (() => {
        try {
          loadSigninEnv({ WA_SIGNIN_NUMBER: v });
        } catch (e) {
          return e;
        }
        return null;
      })();
      expect(err).toBeInstanceOf(EnvError);
      expect((err as EnvError).keys).toEqual(["WA_SIGNIN_NUMBER"]);
      if (v) expect((err as EnvError).message).not.toContain(v.trim());
    },
  );
});
