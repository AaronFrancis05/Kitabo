import { describe, expect, it } from "vitest";
import { addDays, businessDate, daysInclusive, fiscalYear, parseBusinessDate as d } from "../src/dates.ts";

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
