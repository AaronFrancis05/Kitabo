// B24 · From the week's sums to the figures, and from the figures to the template's values (plan B24, D4, D15).
// Pure: no clock, no env, no I/O. The profit rules are in packages/domain (domain.md §10); this only words them.
import { ugWhatsAppTemplates } from "@kitabo/country-packs";
import { addDays, currencyCode, money, parseBusinessDate, PERIOD_PL_VERSION, periodPl, type BusinessDate } from "@kitabo/domain";
import { amountText } from "../books/review.ts";
import { exponentOf } from "../books/review-loop.ts";
import type { TemplateMessage } from "../whatsapp/messenger.ts";
import { templateMessage, validateTemplates } from "../whatsapp/templates.ts";
import type { WeeklyFacts, WeeklyFigures } from "./store.ts";

const template = (() => {
  const t = validateTemplates(ugWhatsAppTemplates).get("weekly_summary_v1");
  if (t === undefined) throw new Error("weekly: the pack has no weekly_summary_v1");
  return t;
})();

/** D2: nothing confirmed and nothing waiting, so there is nothing to say. */
export const isQuiet = (f: WeeklyFacts): boolean => f.sums.length === 0 && f.waiting === 0;

export function weeklyFigures(f: WeeklyFacts): WeeklyFigures {
  const currency = currencyCode(f.currency);
  const pl = periodPl(f.sums.map((s) => ({ kind: s.kind, direction: s.direction, amount: money(BigInt(s.total), currency) })), currency);
  return {
    income: pl.income.minor.toString(), costs: pl.costs.minor.toString(), profit: pl.profit.minor.toString(),
    waiting: f.waiting, waiting_total: f.waiting_total, currency: f.currency, domain_version: PERIOD_PL_VERSION,
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayMonth = (d: BusinessDate): string => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

/** "14 Dec to 20 Dec" for the week that starts on that Monday. */
export function weekLabel(weekStart: string): string {
  const start = parseBusinessDate(weekStart);
  return `${dayMonth(start)} to ${dayMonth(addDays(start, 6))}`;
}

/** The message for one summary. A loss is said in words, never as "You earned -UGX 81,000". */
export function weeklyMessage(weekStart: string, f: WeeklyFigures): TemplateMessage {
  const exponent = exponentOf(f.currency);
  const amount = (minor: string): string =>
    minor.startsWith("-") ? `-${amountText(minor.slice(1), f.currency, exponent)}` : amountText(minor, f.currency, exponent);
  const profit = BigInt(f.profit);
  const result =
    profit > 0n ? `You earned ${amount(f.profit)}`
    : profit < 0n ? `Your costs were more than your sales: ${amount((-profit).toString())}`
    : BigInt(f.income) === 0n ? "No sales or costs confirmed" // only loans, own money, transfers or waiting items
    : "The same amount came in and went out";
  const waiting =
    f.waiting === 0 ? "Nothing needs your answer"
    : `${f.waiting} ${f.waiting === 1 ? "item still needs" : "items still need"} your answer (${amount(f.waiting_total)})`;
  return templateMessage(template, { week: weekLabel(weekStart), result, in: amount(f.income), out: amount(f.costs), waiting });
}
