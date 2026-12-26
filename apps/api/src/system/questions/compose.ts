// B31 · The answers in words (plan B31 "Replies", D3–D6). Pure: no clock, no env, no I/O. The maths is
// packages/domain (domain.md §10). The same words as the Monday message (B24): "Money in" is income and "Money
// out" is costs, so the two never disagree. No tax figure is ever given here (invariant 14).
import { currencies } from "@kitabo/country-packs";
import { currencyCode, money, periodTotals, type BusinessDate, type DateRange, type Money } from "@kitabo/domain";
import { formatMoney } from "@kitabo/domain/display";
import { MAX_REPLY_CHARS } from "../whatsapp/send.ts";
import type { Question } from "./match.ts";
import type { BooksFacts } from "./store.ts";

export const QUESTION_COPY = {
  help: "I can tell you your sales, costs and what you earned. Try: How much did I sell this week? Or: How much did I spend on transport last month?",
  correction: "I can't change a saved payment from chat yet.",
  not_owner: "Only the shop's owner can ask for sales and profit here.",
  tax: "Your tax estimate isn't ready yet. I can tell you your sales and what you earned.",
} as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "24 Dec", "21 to 24 Dec", "28 Nov to 4 Dec"; a year where the dates aren't all in today's year. */
export function rangeText({ start, end }: DateRange, today: BusinessDate): string {
  const [day, month, year] = [(d: BusinessDate) => String(Number(d.slice(8))), (d: BusinessDate) => MONTHS[Number(d.slice(5, 7)) - 1]!, (d: BusinessDate) => d.slice(0, 4)];
  const last = `${day(end)} ${month(end)}${year(end) === year(today) && year(start) === year(end) ? "" : ` ${year(end)}`}`;
  if (start === end) return last;
  if (year(start) !== year(end)) return `${day(start)} ${month(start)} ${year(start)} to ${last}`;
  return month(start) === month(end) ? `${day(start)} to ${last}` : `${day(start)} ${month(start)} to ${last}`;
}

/** "UGX 612,000", or "-UGX 5,000" when refunds are larger. Exact for any size. */
function amount(m: Money): string {
  const exponent = currencies.find((c) => c.code === m.currency)?.exponent;
  if (exponent === undefined) throw new Error("questions: unknown currency");
  return formatMoney(m, "en", exponent).replace(/\u00a0/g, " ");
}

export interface AnswerInput {
  question: Exclude<Question, { type: "tax" | "report" }>;
  facts: BooksFacts;
  range: DateRange;
  today: BusinessDate;
  /** The category's name in the pack, for a category question. */
  categoryName: string | null;
}

export function answerText({ question, facts, range, today, categoryName }: AnswerInput): string {
  const currency = currencyCode(facts.currency);
  const t = periodTotals(facts.sums.map((s) => ({ kind: s.kind, direction: s.direction, category: s.category, amount: money(BigInt(s.total), currency) })), currency);
  const dates = rangeText(range, today);
  const lines: string[] = [];

  // Nothing recorded is said in words, never as "Sales: UGX 0".
  if (facts.sums.length === 0) {
    lines.push(`I have no confirmed records for ${dates}.`);
  } else if (question.type === "sales") {
    lines.push(facts.sums.some((s) => s.kind === "sale") ? `Sales, ${dates}: ${amount(t.sales)}.` : `I have no confirmed sales for ${dates}.`);
  } else if (question.type === "costs") {
    lines.push(t.costsByCategory.size > 0 ? `Costs, ${dates}: ${amount(t.costs)}.` : `I have no confirmed costs for ${dates}.`);
  } else if (question.type === "category") {
    const [name, spent] = [categoryName ?? question.category, t.costsByCategory.get(question.category)];
    lines.push(spent ? `${name}, ${dates}: ${amount(spent)}.` : `I have no confirmed costs under ${name} for ${dates}.`);
  } else {
    const income = money(t.sales.minor + t.otherIncome.minor, currency);
    lines.push(
      t.profit.minor > 0n ? `You earned ${amount(t.profit)}, ${dates}.`
      : t.profit.minor < 0n ? `Your costs were more than your sales: ${amount(money(-t.profit.minor, currency))}, ${dates}.`
      : income.minor === 0n && t.costs.minor === 0n ? `No sales or costs confirmed, ${dates}.` // only loans, own money or transfers
      : `The same amount came in and went out, ${dates}.`,
      `Money in: ${amount(income)}`, `Money out: ${amount(t.costs)}`,
      "Loans, your own money and transfers are left out.",
    );
  }
  if (facts.waiting > 0) {
    const one = facts.waiting === 1;
    lines.push(`${facts.waiting} ${one ? "item still needs" : "items still need"} your answer (${amount(money(BigInt(facts.waiting_total), currency))}), so ${one ? "it isn't" : "they aren't"} counted.`);
  }
  if (facts.latest !== null) lines.push(`Your latest record is from ${rangeText({ start: facts.latest, end: facts.latest }, today)}.`);

  const text = lines.join("\n");
  if ([...text].length > MAX_REPLY_CHARS) throw new Error("questions: over the reply limit"); // the largest-amount tests keep this unreachable
  return text;
}
