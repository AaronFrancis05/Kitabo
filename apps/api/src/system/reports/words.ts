// B25 · A stored report as the words on the page, exactly as the approved Figma frames say them
// (page 18 Report PDF; design/b25/strings.json is the same data read back from Figma). Pure.
// No tax figure is ever given (invariant 14), and a wallet is never named by its phone (invariant 12).
import { currencies } from "@kitabo/country-packs";
import { currencyCode, money, type BusinessDate } from "@kitabo/domain";
import { formatMoney } from "@kitabo/domain/display";
import type { ReportFigures } from "./figures.ts";

export type TableRow = { kind: "line" | "total"; cells: string[] };
export type ReportWords = {
  shop: string;
  title: string;
  range: string;
  made: string;
  lead_label: string;
  lead: string;
  /** Read this before the profit: cash sales are missing (D13). */
  note: string | null;
  waiting: [string, string] | null;
  all_answered: string | null;
  comment: { label: string; text: string } | null;
  profit: { title: string; head: string[]; rows: TableRow[] };
  wallets: { title: string; head: string[]; rows: TableRow[]; notes: string[] };
  sources: { title: string; rows: Array<[string, string]> };
  footer: [string, string];
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const day = (d: BusinessDate) => Number(d.slice(8));
const month = (d: BusinessDate) => MONTHS[Number(d.slice(5, 7)) - 1]!;
export { month as monthName };
const year = (d: BusinessDate) => d.slice(0, 4);
const long = (d: BusinessDate) => `${day(d)} ${month(d)} ${year(d)}`;
const short = (d: BusinessDate) => `${day(d)} ${month(d).slice(0, 3)}`;
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const big = (minor: string) => BigInt(minor);
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const lastDay = (d: BusinessDate) => new Date(Date.UTC(Number(year(d)), Number(d.slice(5, 7)), 0)).getUTCDate();

/** "Your November report. You earned UGX 2,771,500.": the same words and figure as the page's lead. */
export function reportCaption(f: ReportFigures, today: BusinessDate): string {
  const { lead_label, lead } = reportWords(f, today);
  const which = `${month(f.start)}${year(f.start) === year(today) ? "" : ` ${year(f.start)}`} report`;
  const upTo = day(f.end) === lastDay(f.end) ? "" : `, up to the ${ordinal(day(f.end))}`;
  return `Your ${which}${upTo}. ${lead_label}${big(f.totals.profit) < 0n ? ":" : ""} ${lead}.`.replace(/\u00a0/g, " ");
}
export const reportFileName = (f: ReportFigures): string => `Kitabo report ${f.start.slice(0, 7)}.pdf`;

/** Whole percentages that add up to 100: the largest remainders get what rounding down left over. */
function shares(parts: bigint[], whole: bigint): bigint[] {
  const out = parts.map((p) => (p * 100n) / whole);
  let left = 100n - out.reduce((a, b) => a + b, 0n);
  const order = parts.map((p, i) => [(p * 100n) % whole, i] as const).sort(([a, i], [b, j]) => (a === b ? i - j : a > b ? -1 : 1));
  for (const [, i] of order) if (left > 0n) { out[i]! += 1n; left -= 1n; }
  return out;
}

const exponentOf = (code: string): number => {
  const exponent = currencies.find((c) => c.code === code)?.exponent;
  if (exponent === undefined) throw new Error("report: unknown currency");
  return exponent;
};
/** "UGX 47,500" for a comment's sentence: never negative, with plain spaces. */
export const sayMoney = (code: string) => (minor: bigint): string =>
  formatMoney(money(minor < 0n ? -minor : minor, currencyCode(code)), "en", exponentOf(code)).replace(/\u00a0/g, " ");

/** `made`: the Kampala date the report was made on. */
export function reportWords(f: ReportFigures, made: BusinessDate): ReportWords {
  const currency = currencyCode(f.currency);
  const exponent = exponentOf(f.currency);
  /** "UGX 47,500": with its currency, in a sentence or as the lead. Never negative there. */
  const withCode = (minor: bigint) => formatMoney(money(minor < 0n ? -minor : minor, currency), "en", exponent);
  /** "-47,500": in a column that names the currency. */
  const plain = (minor: string) => formatMoney(money(big(minor), currency), "en", exponent).replace(/[^\d.,-]/g, "");
  const signed = (minor: string) => (big(minor) > 0n ? `+${plain(minor)}` : plain(minor));

  const loss = big(f.totals.profit) < 0n;
  const whole = day(f.end) === lastDay(f.end);
  const monthYear = `${month(f.start)} ${year(f.start)}`;
  const n = f.waiting.count;
  const beforeMonth = MONTHS[(Number(f.start.slice(5, 7)) + 10) % 12]!;

  const line = (label: string, now: string, then: string | null, kind: TableRow["kind"] = "line"): TableRow =>
    ({ kind, cells: [label, plain(now), ...(f.before ? [plain(then ?? "0")] : [])] });
  const other = big(f.totals.other_income) !== 0n || big(f.before?.other_income ?? "0") !== 0n;

  const unknown = (why: ReportFigures["wallets"][number]["why"]) => (why === "disagrees" ? "Not shown" : "Not known");
  const balance = (label: string, key: "opening" | "closing", kind: TableRow["kind"]): TableRow => ({
    kind, cells: [label, ...[{ ...f.all_wallets, why: null }, ...f.wallets].map((w) => (w[key] === null ? unknown(w.why) : plain(w[key])))],
  });
  type FlowKey = "operating" | "financing" | "transfers" | "waiting_in" | "waiting_out";
  const flow = (label: string, key: FlowKey, out = false): TableRow[] => {
    // A line that is 0 in every wallet says nothing, except the shop's own.
    if (key !== "operating" && f.wallets.every((w) => big(w[key]) === 0n)) return [];
    return [{ kind: "line", cells: [label, ...[f.all_wallets, ...f.wallets].map((w) => signed(out ? (-big(w[key])).toString() : w[key]))] }];
  };
  const waitingRows = [...flow("Waiting, money in", "waiting_in"), ...flow("Waiting, money out", "waiting_out", true)];

  const proofs = ([["Statements that balance", f.proof.statements], ["Receipts", f.proof.receipts], ["Your voice notes and messages", f.proof.messages]] as const)
    .filter(([, a]) => big(a) !== 0n);
  // A share means nothing once refunds make a part negative.
  const percents = proofs.every(([, a]) => big(a) > 0n) ? shares(proofs.map(([, a]) => big(a)), proofs.reduce((t, [, a]) => t + big(a), 0n) || 1n) : null;

  return {
    shop: f.shop,
    title: whole ? monthYear : `${monthYear}, up to the ${ordinal(day(f.end))}`,
    range: day(f.end) === 1 ? long(f.end) : `1 to ${long(f.end)}`,
    made: `Made on ${long(made)}`,
    lead_label: loss ? "Your costs were more than your sales" : "You earned",
    lead: withCode(big(f.totals.profit)),
    note: f.counts_only === null ? null
      : `${f.counts_only.length > 0 ? `This counts ${list(f.counts_only)} only. ` : ""}Add your cash sales to see what you really earned.`,
    waiting: n === 0 ? null : [
      `${n} ${n === 1 ? "item still needs" : "items still need"} your answer (${withCode(big(f.waiting.total))})`,
      n === 1 ? "It isn’t in the profit below." : "They aren’t in the profit below.",
    ],
    all_answered: n === 0 ? "Nothing is waiting for your answer." : null,
    comment: f.comment === null ? null : { label: "Written by AI from the figures on this page", text: f.comment },
    profit: {
      title: "Profit",
      head: [f.currency, month(f.start), ...(f.before ? [beforeMonth] : [])],
      rows: [
        line("Sales", f.totals.sales, f.before?.sales ?? null),
        ...(other ? [line("Other income", f.totals.other_income, f.before?.other_income ?? null)] : []),
        ...f.costs.map((c) => line(c.name, c.amount, c.before)),
        line("Total costs", f.totals.costs, f.before?.costs ?? null, "total"),
        line(loss ? "Profit or loss" : "You earned", f.totals.profit, f.before?.profit ?? null, "total"),
      ],
    },
    wallets: {
      title: "Money in your wallets",
      head: [f.currency, "All wallets", ...f.wallets.map((w) => w.name)],
      rows: [
        balance(`Money on ${short(f.start)}`, "opening", "line"),
        ...flow("From the shop", "operating"),
        ...flow("Your own money and loans", "financing"),
        ...flow("Moved between your wallets", "transfers"),
        ...waitingRows,
        balance(`Money on ${short(f.end)}`, "closing", "total"),
      ],
      notes: [
        ...f.wallets.filter((w) => !w.cash).flatMap((w) =>
          w.why === "starts_later" ? [`Your ${w.name} statement starts on ${day(w.starts!.date)} ${month(w.starts!.date)}, with ${big(w.starts!.balance) < 0n ? "-" : ""}${withCode(big(w.starts!.balance))}. Kitabo doesn’t know what you had before.`]
          : w.why === "disagrees" ? [`${w.name}’s balance doesn’t match its last statement, so one statement may be missing. Send it and ask for this report again.`]
          // Not on an approved frame: the frames have no wallet that no statement has reached yet.
          : w.why === "no_start" ? [`Kitabo doesn’t know how much was in ${w.name}. Send a statement that covers this month.`]
          : []),
        ...(f.wallets.some((w) => w.cash) ? ["Kitabo doesn’t know how much cash you started with, so it can’t show a total for all wallets."] : []),
        ...(waitingRows.length > 0 ? ["Waiting items change what is in a wallet, so they are counted here but not in the profit."] : []),
      ],
    },
    sources: {
      title: "Where your sales come from",
      rows: proofs.map(([label, a], i) => [percents ? `${label}, ${percents[i]}%` : label, plain(a)]),
    },
    footer: ["Stock is counted when you pay for it. Made by Kitabo from records the shop sent.", "Not checked by MTN, Airtel or an accountant."],
  };
}
