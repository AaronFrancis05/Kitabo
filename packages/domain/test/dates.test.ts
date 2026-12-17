import { describe, expect, it } from "vitest";
import {
  addDays,
  businessDate,
  daysInclusive,
  fiscalYear,
  MIDNIGHT_JITTER_MS,
  nextLocalMidnightWithJitter,
  parseBusinessDate as d,
  zonedLocalToInstant,
} from "../src/dates.ts";

const KLA = "Africa/Kampala";
const at = (iso: string) => new Date(iso);

describe("businessDate in Africa/Kampala (UTC+3, no DST)", () => {
  it("flips to the next date at 21:00:00Z", () => {
    expect(businessDate(at("2026-12-14T20:59:59.999Z"), KLA)).toBe("2026-12-14");
    expect(businessDate(at("2026-12-14T21:00:00Z"), KLA)).toBe("2026-12-15");
  });

  it("30 June 20:59:59Z is still FY 2025/26; 21:00Z is 1 July, FY 2026/27", () => {
    const before = businessDate(at("2026-06-30T20:59:59Z"), KLA);
    const after = businessDate(at("2026-06-30T21:00:00Z"), KLA);
    expect(before).toBe("2026-06-30");
    expect(after).toBe("2026-07-01");
    expect(fiscalYear(before, "07-01").label).toBe("2025/26");
    expect(fiscalYear(after, "07-01").label).toBe("2026/27");
  });

  it("pins the offset: every 5 hours for two years equals the UTC date of instant + 3h", () => {
    const start = Date.UTC(2026, 0, 1);
    for (let ms = start; ms < start + 2 * 366 * 86_400_000; ms += 5 * 3_600_000 + 7_000) {
      const shifted = new Date(ms + 3 * 3_600_000).toISOString().slice(0, 10);
      expect(businessDate(new Date(ms), KLA)).toBe(shifted);
    }
  });

  it("takes the zone as data (UTC for comparison) and rejects bad input", () => {
    expect(businessDate(at("2026-12-14T21:00:00Z"), "UTC")).toBe("2026-12-14");
    expect(() => businessDate(new Date(Number.NaN), KLA)).toThrow(RangeError);
    expect(() => businessDate(at("2026-12-14T21:00:00Z"), "Not/AZone")).toThrow(RangeError);
  });
});

describe("parseBusinessDate", () => {
  it.each(["2026-02-30", "2027-02-29", "2026-13-01", "2026-00-10", "2026-1-01", "26-01-01", "2026-01-01T00:00", ""])(
    "rejects %j",
    (s) => expect(() => d(s)).toThrow(RangeError),
  );
  it("accepts real dates, including 29 Feb in a leap year", () => {
    expect(d("2028-02-29")).toBe("2028-02-29");
    expect(d("2026-12-31")).toBe("2026-12-31");
  });
});

describe("day arithmetic", () => {
  it("addDays crosses months, years and leap days", () => {
    expect(addDays(d("2026-12-31"), 1)).toBe("2027-01-01");
    expect(addDays(d("2028-03-01"), -1)).toBe("2028-02-29");
    expect(addDays(d("2026-07-01"), 364)).toBe("2027-06-30");
    expect(() => addDays(d("2026-07-01"), 1.5)).toThrow(RangeError);
  });

  it("daysInclusive counts both ends", () => {
    expect(daysInclusive(d("2026-07-01"), d("2026-07-01"))).toBe(1);
    expect(daysInclusive(d("2026-07-01"), d("2026-07-30"))).toBe(30);
    expect(daysInclusive(d("2026-07-01"), d("2027-06-30"))).toBe(365);
    expect(() => daysInclusive(d("2026-07-02"), d("2026-07-01"))).toThrow(RangeError);
  });
});

describe("fiscalYear (UG: 1 July – 30 June)", () => {
  it("FY 2026/27 has 365 days; FY 2027/28 has 366 (contains 29 Feb 2028)", () => {
    expect(fiscalYear(d("2026-12-14"), "07-01")).toEqual({ label: "2026/27", start: "2026-07-01", end: "2027-06-30", days: 365 });
    expect(fiscalYear(d("2028-02-29"), "07-01")).toEqual({ label: "2027/28", start: "2027-07-01", end: "2028-06-30", days: 366 });
  });

  it("edges: 1 July starts a year, 30 June ends one; the century label wraps", () => {
    expect(fiscalYear(d("2027-07-01"), "07-01").label).toBe("2027/28");
    expect(fiscalYear(d("2027-06-30"), "07-01").label).toBe("2026/27");
    expect(fiscalYear(d("2099-08-01"), "07-01").label).toBe("2099/00");
  });

  it("a calendar-year pack and bad starts", () => {
    expect(fiscalYear(d("2026-12-31"), "01-01")).toEqual({ label: "2026", start: "2026-01-01", end: "2026-12-31", days: 365 });
    expect(() => fiscalYear(d("2026-12-31"), "02-29")).toThrow(RangeError);
    expect(() => fiscalYear(d("2026-12-31"), "7-1")).toThrow(RangeError);
    expect(() => fiscalYear(d("2026-12-31"), "02-30")).toThrow(RangeError);
  });
});

describe("nextLocalMidnightWithJitter (spend-cap deferral, ADR-0013 §3)", () => {
  const next = (iso: string, rand: number) => nextLocalMidnightWithJitter(at(iso), KLA, rand).toISOString();

  it("before 21:00Z it is the same UTC day's 21:00Z (00:00 Kampala)", () => {
    expect(next("2026-12-14T08:15:00Z", 0)).toBe("2026-12-14T21:00:00.000Z");
    expect(next("2026-12-14T20:59:59.999Z", 0)).toBe("2026-12-14T21:00:00.000Z");
  });

  it("at or after 21:00Z it is the next day's 21:00Z (strictly after now)", () => {
    expect(next("2026-12-14T21:00:00Z", 0)).toBe("2026-12-15T21:00:00.000Z");
    expect(next("2026-12-14T23:30:00Z", 0)).toBe("2026-12-15T21:00:00.000Z");
  });

  it("adds floor(rand × 30 min) of jitter, never reaching 30 min", () => {
    expect(next("2026-12-14T08:00:00Z", 0.5)).toBe("2026-12-14T21:15:00.000Z");
    const max = nextLocalMidnightWithJitter(at("2026-12-14T08:00:00Z"), KLA, 0.999999999).getTime();
    expect(max - at("2026-12-14T21:00:00Z").getTime()).toBeLessThan(MIDNIGHT_JITTER_MS);
    expect(max - at("2026-12-14T21:00:00Z").getTime()).toBeGreaterThan(MIDNIGHT_JITTER_MS - 1000);
  });

  it("crosses the year boundary", () => {
    expect(next("2026-12-31T20:00:00Z", 0)).toBe("2026-12-31T21:00:00.000Z"); // 00:00 1 Jan 2027 Kampala
    expect(next("2026-12-31T22:00:00Z", 0)).toBe("2027-01-01T21:00:00.000Z"); // already 1 Jan in Kampala
  });

  it("follows the zone it is given (UTC)", () => {
    expect(nextLocalMidnightWithJitter(at("2026-12-14T08:00:00Z"), "UTC", 0).toISOString()).toBe("2026-12-15T00:00:00.000Z");
  });

  it("refuses rand outside [0, 1) and invalid instants", () => {
    expect(() => nextLocalMidnightWithJitter(at("2026-12-14T08:00:00Z"), KLA, 1)).toThrow(RangeError);
    expect(() => nextLocalMidnightWithJitter(at("2026-12-14T08:00:00Z"), KLA, -0.1)).toThrow(RangeError);
    expect(() => nextLocalMidnightWithJitter(at("2026-12-14T08:00:00Z"), KLA, Number.NaN)).toThrow(RangeError);
    expect(() => nextLocalMidnightWithJitter(new Date(Number.NaN), KLA, 0)).toThrow(RangeError);
  });
});

describe("zonedLocalToInstant (a printed statement time, invariant 4)", () => {
  it("reads Kampala wall time as UTC+3", () => {
    expect(zonedLocalToInstant("2026-12-02T10:03", KLA).toISOString()).toBe("2026-12-02T07:03:00.000Z");
    expect(zonedLocalToInstant("2027-01-01T00:30:15", KLA).toISOString()).toBe("2026-12-31T21:30:15.000Z");
  });
  it("handles a zone with daylight saving", () => {
    expect(zonedLocalToInstant("2026-07-01T12:00", "Europe/London").toISOString()).toBe("2026-07-01T11:00:00.000Z");
    expect(zonedLocalToInstant("2026-12-01T12:00", "Europe/London").toISOString()).toBe("2026-12-01T12:00:00.000Z");
  });
  it("rejects malformed or impossible times", () => {
    for (const bad of ["2026-12-02 10:03", "2026-02-30T10:00", "2026-12-02T24:00", "2026-12-02T10:60", "x"]) {
      expect(() => zonedLocalToInstant(bad, KLA)).toThrow(RangeError);
    }
  });
});
