import { describe, expect, it } from "vitest";
import { addDays, parseBusinessDate, resolvePeriod, type NamedPeriod } from "../src/dates.ts";

const on = (today: string, period: NamedPeriod) => {
  const r = resolvePeriod(period, parseBusinessDate(today));
  return r && `${r.start} ${r.end}`;
};

describe("resolvePeriod (invariant 4: today is passed in)", () => {
  it.each<[string, string, NamedPeriod, string | null]>([
    ["a Thursday: today", "2026-12-24", "today", "2026-12-24 2026-12-24"],
    ["yesterday", "2026-12-24", "yesterday", "2026-12-23 2026-12-23"],
    ["this week ends today", "2026-12-24", "this_week", "2026-12-21 2026-12-24"],
    ["last week, Monday to Sunday", "2026-12-24", "last_week", "2026-12-14 2026-12-20"],
    ["on a Monday, this week is one day", "2026-12-21", "this_week", "2026-12-21 2026-12-21"],
    ["on a Monday, last week", "2026-12-21", "last_week", "2026-12-14 2026-12-20"],
    ["on a Sunday, this week is whole", "2026-12-27", "this_week", "2026-12-21 2026-12-27"],
    ["on a Sunday, last week", "2026-12-27", "last_week", "2026-12-14 2026-12-20"],
    ["this month so far", "2026-12-24", "this_month", "2026-12-01 2026-12-24"],
    ["last month", "2026-12-24", "last_month", "2026-11-01 2026-11-30"],
    ["on the 31st, last month has 30 days", "2026-10-31", "last_month", "2026-09-01 2026-09-30"],
    ["on the 31st, this month", "2026-10-31", "this_month", "2026-10-01 2026-10-31"],
    ["1 January: yesterday is last year", "2027-01-01", "yesterday", "2026-12-31 2026-12-31"],
    ["1 January: this week starts last year", "2027-01-01", "this_week", "2026-12-28 2027-01-01"],
    ["1 January: last month is December", "2027-01-01", "last_month", "2026-12-01 2026-12-31"],
    ["leap February", "2028-03-31", "last_month", "2028-02-01 2028-02-29"],
    ["ordinary February", "2027-03-31", "last_month", "2027-02-01 2027-02-28"],
    ["a named month already over this year", "2026-12-24", { month: 11 }, "2026-11-01 2026-11-30"],
    ["the current month by name stops today", "2026-12-24", { month: 12 }, "2026-12-01 2026-12-24"],
    ["a month that hasn't started is last year's", "2027-01-05", { month: 12 }, "2026-12-01 2026-12-31"],
    ["a month with its year", "2026-12-24", { month: 2, year: 2024 }, "2024-02-01 2024-02-29"],
    ["the current month with its year stops today", "2026-12-24", { month: 12, year: 2026 }, "2026-12-01 2026-12-24"],
    ["a month and year still to come", "2026-12-24", { month: 1, year: 2027 }, null],
    ["a later month of this year, named with the year", "2026-10-31", { month: 11, year: 2026 }, null],
  ])("%s", (_name, today, period, want) => expect(on(today, period)).toBe(want));

  it("refuses a month that doesn't exist", () => {
    expect(() => on("2026-12-24", { month: 13 })).toThrow(RangeError);
    expect(() => on("2026-12-24", { month: 0 })).toThrow(RangeError);
  });

  it("property: over four years, start ≤ end ≤ today and at most 31 days", () => {
    const named: NamedPeriod[] = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", ...Array.from({ length: 12 }, (_, i) => ({ month: i + 1 }))];
    let today = parseBusinessDate("2026-01-01");
    for (let i = 0; i < 1461; i++, today = addDays(today, 1)) {
      for (const p of named) {
        const r = resolvePeriod(p, today)!;
        if (!(r.start <= r.end && r.end <= today && r.end <= addDays(r.start, 30))) throw new Error(`${today} ${JSON.stringify(p)}: ${r.start} ${r.end}`);
      }
    }
  });
});
