// B25 · Everything one monthly report prints, worked out once and stored (ADR-0051). Pure: no clock, env or I/O.
// The PDF, the API and the caption all read this object, so they can't disagree. The maths is packages/domain
// (domain.md §3, §10); this picks what goes in and refuses books that contradict themselves.
import { createHash } from "node:crypto";
import { ugCategories } from "@kitabo/country-packs";
import {
  addDays, CASH_FLOW_VERSION, currencyCode, KIND_RULES, money, parseBusinessDate, PERIOD_PL_VERSION, periodCashFlow, periodTotals,
  type BusinessDate, type DateRange, type Flows, type Money, type PeriodTotals,
} from "@kitabo/domain";
import { z } from "zod";
import type { PeriodFacts, ReportFacts } from "./store.ts";

/** Stored in `reports.domain_version` and in the figures: the rules these numbers came from. */
export const REPORT_RULES = `${PERIOD_PL_VERSION} ${CASH_FLOW_VERSION}`;

const Signed = z.string().regex(/^-?\d{1,30}$/);
const Unsigned = z.string().regex(/^\d{1,30}$/);
const Day = z.string().transform((s) => parseBusinessDate(s));
const Totals = z.object({ sales: Signed, other_income: Signed, costs: Signed, profit: Signed }).strict();
const FlowSums = { operating: Signed, financing: Signed, transfers: Signed, waiting_in: Unsigned, waiting_out: Unsigned };

/** Money is minor units as strings (invariant 3). */
export const ReportFigures = z.object({
  v: z.literal(1),
  rules: z.string().min(1),
  shop: z.string().min(1),
  currency: z.string().regex(/^[A-Z]{3}$/),
  start: Day,
  end: Day,
  totals: Totals,
  /** The whole month before; null when it isn't fully in the books, or when this month isn't over. */
  before: Totals.nullable(),
  costs: z.array(z.object({ code: z.string().min(1), name: z.string().min(1), amount: Signed, before: Signed.nullable() }).strict()),
  wallets: z.array(z.object({
    name: z.string().min(1), cash: z.boolean(), opening: Signed.nullable(), ...FlowSums, closing: Signed.nullable(),
    why: z.enum(["no_start", "starts_later", "disagrees"]).nullable(),
    /** What the statement started with, when it starts inside the period. */
    starts: z.object({ date: Day, balance: Signed }).strict().nullable(),
  }).strict()),
  all_wallets: z.object({ opening: Signed.nullable(), ...FlowSums, closing: Signed.nullable() }).strict(),
  waiting: z.object({ count: z.number().int().nonnegative(), total: Unsigned }).strict(),
  /** Confirmed sales by their best proof. They add up to `totals.sales`. */
  proof: z.object({ statements: Signed, receipts: Signed, messages: Signed }).strict(),
  /** The wallets this counts, when no cash income was recorded (D13); else null. */
  counts_only: z.array(z.string().min(1)).nullable(),
  comment: z.string().min(1).nullable(),
}).strict();
export type ReportFigures = z.infer<typeof ReportFigures>;

/** Names are typed by people: no control or direction characters, single spaces. Never cut. */
export function cleanName(name: string, fallback: string): string {
  return name.normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim() || fallback;
}

const PACK = z.object({ categories: z.array(z.object({ code: z.string() })) }).parse(ugCategories).categories.map((c) => c.code);
const packOrder = (code: string) => (PACK.includes(code) ? PACK.indexOf(code) : PACK.length);
const text = (m: Money) => m.minor.toString();
const monthEnd = (start: BusinessDate): BusinessDate => {
  const [y, m] = [Number(start.slice(0, 4)), Number(start.slice(5, 7))];
  return addDays(parseBusinessDate(m === 12 ? `${y + 1}-01-01` : `${start.slice(0, 5)}${String(m + 1).padStart(2, "0")}-01`), -1);
};
/** Is the period a finished calendar month? Then it can stand next to the month before. */
export const isWholeMonth = ({ start, end }: DateRange): boolean => monthEnd(start) === end;

const BASE = { mtn_momo: "MTN", airtel_money: "Airtel" } as Record<string, string>;
/** "MTN", "Airtel", "Bank", "Cash"; a second one is "MTN 2". Never a phone number (invariant 12). */
function walletNames(wallets: ReportFacts["wallets"]): string[] {
  const seen = new Map<string, number>();
  return wallets.map((w) => {
    const base = w.kind === "cash" ? "Cash" : w.kind === "bank" ? "Bank" : (BASE[w.provider ?? ""] ?? "Wallet");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} ${n}`;
  });
}

/** `comment`: the month's sentence or two with the figures filled in, or null. */
export function reportFigures(facts: ReportFacts, range: DateRange, comment: string | null): ReportFigures {
  const currency = currencyCode(facts.period.currency);
  const of = (minor: string) => money(BigInt(minor), currency);
  const totalsOf = (p: PeriodFacts) => periodTotals(p.sums.map((s) => ({ kind: s.kind, direction: s.direction, category: s.category, amount: of(s.total) })), currency);
  const now = totalsOf(facts.period);

  // A second column needs the whole month before in the books: their first record is from its 1st or earlier.
  const beforeStart = `${addDays(range.start, -1).slice(0, 8)}01`;
  const comparable = isWholeMonth(range) && facts.earliest !== null && facts.earliest <= beforeStart && facts.before.sums.length > 0;
  const then = comparable ? totalsOf(facts.before) : null;

  const flow = periodCashFlow(
    facts.wallets.map((w) => ({
      id: w.id, agrees: w.agrees,
      start: w.start && { date: w.start.date, balance: of(w.start.balance), before: of(w.start.before), inside: of(w.start.inside) },
    })),
    facts.wallets.flatMap((w) => w.sums.map((s) => ({ accountId: w.id, kind: s.kind, direction: s.direction, waiting: s.waiting, amount: of(s.total) }))),
    range, currency,
  );
  // Three readings of the same rows. If they differ, a query is wrong, and no figure may be printed.
  if (flow.total.operating.minor !== now.profit.minor) throw new Error("report: the wallets and the profit disagree");
  if (flow.total.waitingIn.minor + flow.total.waitingOut.minor !== BigInt(facts.period.waiting_total)) throw new Error("report: the wallets and the waiting items disagree");
  const { statements, receipts, messages } = facts.proof;
  if (BigInt(statements) + BigInt(receipts) + BigInt(messages) !== now.sales.minor) throw new Error("report: the proofs and the sales disagree");

  const names = walletNames(facts.wallets);
  const sums = (f: Flows) => ({
    operating: text(f.operating), financing: text(f.financing), transfers: text(f.transfers),
    waiting_in: text(f.waitingIn), waiting_out: text(f.waitingOut),
  });
  const cashIncome = facts.wallets.some((w) => w.kind === "cash" && w.sums.some((s) => !s.waiting && s.direction === "in" && KIND_RULES[s.kind].pl === "income"));

  return ReportFigures.parse({
    v: 1, rules: REPORT_RULES, shop: cleanName(facts.shop, "Your shop"), currency, start: range.start, end: range.end,
    totals: totalsText(now), before: then && totalsText(then), costs: costLines(now, then, facts.categories),
    wallets: flow.wallets.map((w, i) => {
      const { kind, start } = facts.wallets[i]!;
      return {
        name: names[i]!, cash: kind === "cash", opening: w.opening && text(w.opening), ...sums(w), closing: w.closing && text(w.closing),
        why: w.why, starts: w.why === "starts_later" ? { date: start!.date, balance: start!.balance } : null,
      };
    }),
    all_wallets: { opening: flow.total.opening && text(flow.total.opening), ...sums(flow.total), closing: flow.total.closing && text(flow.total.closing) },
    waiting: { count: facts.period.waiting, total: facts.period.waiting_total },
    proof: { statements, receipts, messages },
    counts_only: cashIncome ? null : names.filter((_, i) => facts.wallets[i]!.kind !== "cash" && facts.wallets[i]!.sums.some((s) => !s.waiting)),
    comment,
  } satisfies z.input<typeof ReportFigures>);
}

const totalsText = (t: PeriodTotals) => ({ sales: text(t.sales), other_income: text(t.otherIncome), costs: text(t.costs), profit: text(t.profit) });

/** Biggest first; equal ones in the country pack's order, then the shop's own categories by code. */
function costLines(now: PeriodTotals, then: PeriodTotals | null, names: Record<string, string>): ReportFigures["costs"] {
  const codes = [...new Set([...now.costsByCategory.keys(), ...(then?.costsByCategory.keys() ?? [])])];
  return codes
    .map((code) => ({ code, amount: now.costsByCategory.get(code)?.minor ?? 0n, before: then && (then.costsByCategory.get(code)?.minor ?? 0n) }))
    .filter((c) => c.amount !== 0n || (c.before ?? 0n) !== 0n)
    .sort((a, b) => (a.amount === b.amount ? packOrder(a.code) - packOrder(b.code) || (a.code < b.code ? -1 : 1) : a.amount > b.amount ? -1 : 1))
    .map((c) => ({ code: c.code, name: cleanName(names[c.code] ?? "", "Other cost"), amount: c.amount.toString(), before: c.before === null ? null : c.before.toString() }));
}

/** The same JSON for the same content, whatever order its keys were made in. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v !== null && typeof v === "object") return `{${Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(",")}}`;
  return JSON.stringify(v);
}

/** Same hash = same PDF (ADR-0051 §1). The figures hold the shop's name, the comment and the rules. */
export function inputsHash(figures: ReportFigures, layoutVersion: string): string {
  return createHash("sha256").update(canonical({ figures, layout: layoutVersion })).digest("hex");
}
