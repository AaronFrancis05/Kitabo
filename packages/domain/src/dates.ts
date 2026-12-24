// Business dates and fiscal years (invariant 4). Instants are UTC; the business date is derived
// in the business's time zone, which is passed in (Africa/Kampala for UG), never hard-coded.
// Nothing here reads the clock: every function takes the instant or date it works on.

declare const businessDateBrand: unique symbol;
/** A calendar date "YYYY-MM-DD" in the business's time zone. Sorts correctly as a string. */
export type BusinessDate = string & { readonly [businessDateBrand]: true };

export type FiscalYear = { label: string; start: BusinessDate; end: BusinessDate; days: number };

const DAY_MS = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

function fromUtcMs(ms: number): BusinessDate {
  const d = new Date(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}` as BusinessDate;
}

function toUtcMs(date: BusinessDate): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/** Validates "YYYY-MM-DD" as a real calendar date (rejects 2026-02-30). */
export function parseBusinessDate(text: string): BusinessDate {
  const m = DATE.exec(text);
  if (!m) throw new RangeError(`Not a YYYY-MM-DD date: ${JSON.stringify(text)}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1000 || fromUtcMs(Date.UTC(y, mo - 1, d)) !== text) {
    throw new RangeError(`Not a real calendar date: ${text}`);
  }
  return text as BusinessDate;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The calendar date of `instant` in `timeZone` (an IANA name such as "Africa/Kampala"). */
export function businessDate(instant: Date, timeZone: string): BusinessDate {
  if (Number.isNaN(instant.getTime())) throw new RangeError("Invalid instant");
  const parts = formatterFor(timeZone).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return parseBusinessDate(`${get("year")}-${get("month")}-${get("day")}`);
}

export function addDays(date: BusinessDate, days: number): BusinessDate {
  if (!Number.isSafeInteger(days)) throw new RangeError("days must be an integer");
  return fromUtcMs(toUtcMs(date) + days * DAY_MS);
}

/** Days from a to b counting both ends: daysInclusive(x, x) = 1. Throws if b is before a. */
export function daysInclusive(a: BusinessDate, b: BusinessDate): number {
  if (b < a) throw new RangeError(`${b} is before ${a}`);
  return (toUtcMs(b) - toUtcMs(a)) / DAY_MS + 1;
}

/**
 * The fiscal year containing `date`. `startMonthDay` is "MM-DD" from the country pack
 * (UG: "07-01", so FY 2026/27 runs 2026-07-01 to 2027-06-30).
 */
export function fiscalYear(date: BusinessDate, startMonthDay: string): FiscalYear {
  if (!/^\d{2}-\d{2}$/.test(startMonthDay) || startMonthDay === "02-29") {
    throw new RangeError(`Bad fiscal year start: ${startMonthDay}`);
  }
  parseBusinessDate(`2001-${startMonthDay}`); // a real date in a non-leap year
  const year = Number(date.slice(0, 4));
  const startYear = date.slice(5) >= startMonthDay ? year : year - 1;
  const start = parseBusinessDate(`${pad(startYear, 4)}-${startMonthDay}`);
  const end = addDays(parseBusinessDate(`${pad(startYear + 1, 4)}-${startMonthDay}`), -1);
  const label = startMonthDay === "01-01" ? `${startYear}` : `${startYear}/${pad((startYear + 1) % 100, 2)}`;
  return { label, start, end, days: daysInclusive(start, end) };
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();
function timeFormatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = timeFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    timeFormatters.set(timeZone, f);
  }
  return f;
}

/** How far `timeZone`'s wall clock is ahead of UTC at `ms` (whole seconds). */
function zoneOffsetMs(ms: number, timeZone: string): number {
  const parts = timeFormatterFor(timeZone).formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? NaN);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wall - (ms - (((ms % 1000) + 1000) % 1000));
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * The instant of a wall-clock time `YYYY-MM-DDTHH:MM[:SS]` read in `timeZone` (a statement's printed
 * time, invariant 4). Throws on a malformed or impossible time. In a gap or overlap of a zone with
 * daylight saving the result is one of the valid readings; Africa/Kampala has neither.
 */
export function zonedLocalToInstant(local: string, timeZone: string): Date {
  const m = LOCAL.exec(local);
  if (!m) throw new RangeError(`Not a YYYY-MM-DDTHH:MM time: ${JSON.stringify(local)}`);
  parseBusinessDate(`${m[1]}-${m[2]}-${m[3]}`);
  const [h, mi, s] = [Number(m[4]), Number(m[5]), Number(m[6] ?? "0")];
  if (h > 23 || mi > 59 || s > 59) throw new RangeError(`Not a real time: ${local}`);
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, mi, s);
  let ms = wall - zoneOffsetMs(wall, timeZone);
  ms = wall - zoneOffsetMs(ms, timeZone);
  return new Date(ms);
}

/** Upper bound of the jitter added after midnight, so deferred jobs don't all wake at once (ADR-0013 §3). */
export const MIDNIGHT_JITTER_MS = 30 * 60 * 1000;

/**
 * The first local midnight in `timeZone` strictly after `now`, plus a jitter of
 * floor(rand × 30 min). Spend-capped jobs wait until then (ADR-0013 §3, ADR-0003 §8).
 * Pure: the clock (`now`) and the random number (`rand`, in [0, 1)) are passed in (invariant 4).
 */
export function nextLocalMidnightWithJitter(now: Date, timeZone: string, rand: number): Date {
  const nowMs = now.getTime();
  if (Number.isNaN(nowMs)) throw new RangeError("Invalid instant");
  if (!(rand >= 0 && rand < 1)) throw new RangeError("rand must be in [0, 1)");
  const tomorrow = addDays(businessDate(now, timeZone), 1);
  const wallMidnight = toUtcMs(tomorrow);
  // Correct the guess once more at the found instant, for zones whose offset changes that day.
  let midnight = wallMidnight - zoneOffsetMs(wallMidnight, timeZone);
  midnight = wallMidnight - zoneOffsetMs(midnight, timeZone);
  return new Date(midnight + Math.floor(rand * MIDNIGHT_JITTER_MS));
}

/** A stretch of time as people name it. Weeks run Monday to Sunday; `month` is 1–12. */
export type NamedPeriod =
  | "today" | "yesterday" | "this_week" | "last_week" | "this_month" | "last_month"
  | { readonly month: number; readonly year?: number };

export type DateRange = { readonly start: BusinessDate; readonly end: BusinessDate };

/**
 * The dates `period` means on `today`, both ends included. It never runs past today, so a week or month
 * still going ends today. A month with no year is the latest one that has started: on 24 December 2026,
 * "November" is November 2026. Null: a month and year that haven't started yet.
 */
export function resolvePeriod(period: NamedPeriod, today: BusinessDate): DateRange | null {
  const upToToday = (start: BusinessDate, end: BusinessDate): DateRange => ({ start, end: end < today ? end : today });
  const monthOf = (year: number, month: number): DateRange => {
    const start = parseBusinessDate(`${pad(year, 4)}-${pad(month, 2)}-01`);
    const next = month === 12 ? `${pad(year + 1, 4)}-01-01` : `${pad(year, 4)}-${pad(month + 1, 2)}-01`;
    return upToToday(start, addDays(parseBusinessDate(next), -1));
  };
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  if (typeof period === "object") {
    if (!Number.isInteger(period.month) || period.month < 1 || period.month > 12) throw new RangeError(`Not a month: ${period.month}`);
    const y = period.year ?? (period.month <= month ? year : year - 1);
    if (y > year || (y === year && period.month > month)) return null;
    return monthOf(y, period.month);
  }
  const monday = addDays(today, -((new Date(toUtcMs(today)).getUTCDay() + 6) % 7));
  switch (period) {
    case "today": return { start: today, end: today };
    case "yesterday": return { start: addDays(today, -1), end: addDays(today, -1) };
    case "this_week": return { start: monday, end: today };
    case "last_week": return { start: addDays(monday, -7), end: addDays(monday, -1) };
    case "this_month": return monthOf(year, month);
    case "last_month": return month === 1 ? monthOf(year - 1, 12) : monthOf(year, month - 1);
  }
}
