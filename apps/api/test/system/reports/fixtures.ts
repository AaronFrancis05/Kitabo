// The four approved report frames (Figma page 18) as the facts the database would give, built from the same
// invented data design/b25/check-report.mjs uses. `FRAMES[x].words` is what the frame says, read back from Figma.
import { readFileSync } from "node:fs";
import { parseBusinessDate, type DateRange, type Direction, type Kind } from "@kitabo/domain";
import type { ReportFacts } from "../../../src/system/reports/store.ts";
import type { ReportWords } from "../../../src/system/reports/words.ts";

const read = (rel: string) => JSON.parse(readFileSync(new URL(`../../../../../design/${rel}`, import.meta.url), "utf8"));
const d5 = read("d5/sample-data.json"), d6 = read("d6/sample-screens.json"), data = read("b25/sample-report.json"), strings = read("b25/strings.json");
const pack = read("../packages/country-packs/ug/categories.json").categories as Array<{ code: string; name_en: string }>;

type Wallet = "mtn" | "airtel" | "cash";
type Proof = "statements" | "receipts" | "messages";
export type Row = { wallet: Wallet; kind: Kind; direction: Direction; category: string; amount: bigint; waiting?: boolean; proof?: Proof };
type Start = { date: string; balance: string; agrees?: boolean } | null;

const costKind = (code: string): Kind => (code === "stock" ? "stock_purchase" : /_charges$/.test(code) ? "fee" : "expense");
export const costRows = (wallet: Wallet, costs: Record<string, string>): Row[] =>
  Object.entries(costs).map(([category, a]) => ({ wallet, kind: costKind(category), direction: "out", category, amount: BigInt(a) }));
const net = (r: Row) => (r.direction === "in" ? r.amount : -r.amount);
const total = (rows: Row[], of: (r: Row) => bigint = (r) => r.amount) => rows.reduce((t, r) => t + of(r), 0n).toString();

function grouped<K extends string>(rows: Row[], key: (r: Row) => K): Row[][] {
  const m = new Map<K, Row[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return [...m.values()];
}
function period(rows: Row[], waiting?: number): ReportFacts["period"] {
  const done = rows.filter((r) => !r.waiting), wait = rows.filter((r) => r.waiting);
  return {
    currency: "UGX", waiting: waiting ?? wait.length, waiting_total: total(wait), latest: null,
    sums: grouped(done, (r) => `${r.kind} ${r.direction} ${r.category}`).map((g) => ({ kind: g[0]!.kind, direction: g[0]!.direction, category: g[0]!.category, total: total(g) })),
  };
}

export function factsFrom(o: { shop: string; rows: Row[]; before?: Row[]; earliest: string; starts: Partial<Record<Wallet, Start>>; waiting?: number }): ReportFacts {
  const ids: Record<Wallet, string> = { mtn: "00000000-0000-4000-8000-000000000001", airtel: "00000000-0000-4000-8000-000000000002", cash: "00000000-0000-4000-8000-000000000003" };
  const sales = o.rows.filter((r) => r.kind === "sale" && !r.waiting);
  const proof = (p: Proof) => total(sales.filter((r) => (r.proof ?? "messages") === p), net);
  return {
    shop: o.shop, period: period(o.rows, o.waiting), before: period(o.before ?? []), earliest: parseBusinessDate(o.earliest),
    categories: Object.fromEntries(pack.map((c) => [c.code, c.name_en])),
    wallets: (Object.keys(o.starts) as Wallet[]).map((w) => {
      const rows = o.rows.filter((r) => r.wallet === w), s = o.starts[w];
      return {
        id: ids[w], kind: w === "cash" ? "cash" as const : "mobile_money" as const, provider: { mtn: "mtn_momo", airtel: "airtel_money", cash: null }[w],
        start: s ? { date: parseBusinessDate(s.date), balance: s.balance, before: "0", inside: total(rows, net) } : null, agrees: s?.agrees ?? true,
        sums: grouped(rows, (r) => `${r.kind} ${r.direction} ${r.waiting}`).map((g) => ({ kind: g[0]!.kind, direction: g[0]!.direction, waiting: g[0]!.waiting ?? false, total: total(g) })),
      };
    }),
    proof: { statements: proof("statements"), receipts: proof("receipts"), messages: proof("messages") }, comment: null,
  };
}

const d5Rows = (from: string, to: string, only: Wallet[]): Row[] =>
  (d5.transactions as Array<Record<string, string>>).filter((t) => t.occurred_at_local!.slice(0, 10) >= from && t.occurred_at_local!.slice(0, 10) <= to && only.includes(t.account as Wallet))
    .map((t) => ({ wallet: t.account as Wallet, kind: t.kind as Kind, direction: t.direction as Direction, category: t.category ?? "uncategorised", amount: BigInt(t.amount_minor!), waiting: t.status === "needs_review", proof: /_statement$/.test(t.source!) ? "statements" : "messages" }));
/** The balance a wallet's statement printed before its first line on or after `date`. */
const printed = (w: Wallet, date: string): string => {
  const t = d5.transactions.find((x: Record<string, string>) => x.account === w && x.occurred_at_local! >= date && x.balance_after_minor !== undefined);
  return (BigInt(t.balance_after_minor) - (t.direction === "in" ? 1n : -1n) * BigInt(t.amount_minor)).toString();
};
const way = (v: string): { direction: Direction; amount: bigint } => (v.startsWith("-") ? { direction: "out", amount: BigInt(v.slice(1)) } : { direction: "in", amount: BigInt(v) });

const early = data.november_1_to_22, WALLETS: Wallet[] = ["mtn", "airtel", "cash"];
const november: Row[] = [
  ...WALLETS.flatMap((w): Row[] => [
    { wallet: w, kind: "sale", direction: "in", category: "sales", amount: BigInt(early.sales[w]), proof: w === "cash" ? "messages" : "statements" },
    ...costRows(w, early.costs[w]),
    { wallet: w, kind: "transfer", category: "own_transfer", ...way(early.transfers[w]) },
  ]),
  { wallet: "cash", kind: "drawing", category: "owner_drawings", ...way(early.own_money.cash) },
  ...d5Rows("2026-11-23", "2026-11-30", WALLETS),
];
const octoberSales = d6.months.list.find((m: { from: string }) => m.from === "2026-10-01").sales_minor as string;
const sale = (amount: string, wallet: Wallet = "mtn", proof: Proof = "statements"): Row => ({ wallet, kind: "sale", direction: "in", category: "sales", amount: BigInt(amount), proof });
const other = (amount: string): Row => ({ wallet: "mtn", kind: "other_income", direction: "in", category: "other_income", amount: BigInt(amount) });

const x = data.stress;
// All costs on MTN; the sales then split so each wallet moves by what the design says. Proofs as the design gives them.
const loss: Row[] = [
  ...costRows("mtn", x.costs), other(x.other_income),
  sale("57100000"), sale("31650000", "airtel"), sale("23920000", "cash"), sale("5930000", "cash", "receipts"), sale("29650000", "cash", "messages"),
  { wallet: "mtn", kind: "loan_in", category: "loan_received", ...way(x.wallets.mtn.own_money) },
  { wallet: "cash", kind: "drawing", category: "owner_drawings", ...way(x.wallets.cash.own_money) },
  { wallet: "mtn", kind: "transfer", category: "own_transfer", ...way(x.wallets.mtn.transfers) },
  { wallet: "cash", kind: "transfer", category: "own_transfer", ...way(x.wallets.cash.transfers) },
  { wallet: "mtn", kind: "sale", category: "sales", ...way(x.wallets.mtn.waiting_in), waiting: true },
  { wallet: "cash", kind: "expense", category: "transport", ...way(x.wallets.cash.waiting_out), waiting: true },
];

export type Frame = { facts: ReportFacts; range: DateRange; made: string; comment: string | null; words: ReportWords };
const range = (start: string, end: string): DateRange => ({ start: parseBusinessDate(start), end: parseBusinessDate(end) });
const shop = d5.shop.name as string;
export const FRAMES: Record<"full_month" | "so_far" | "first_month" | "loss", Frame> = {
  full_month: {
    facts: factsFrom({ shop, rows: november, before: [sale(octoberSales), ...costRows("mtn", data.october.costs)], earliest: "2026-08-01",
      starts: { mtn: { date: "2026-11-01", balance: early.opening.mtn }, airtel: { date: "2026-11-01", balance: early.opening.airtel }, cash: null } }),
    range: range("2026-11-01", "2026-11-30"), made: "2026-12-01", comment: strings.full_month.comment.text, words: strings.full_month,
  },
  so_far: {
    facts: factsFrom({ shop, rows: d5Rows("2026-12-01", "2026-12-20", WALLETS), before: november, earliest: "2026-08-01",
      starts: { mtn: { date: "2026-12-01", balance: printed("mtn", "2026-12-01") }, airtel: { date: "2026-12-01", balance: printed("airtel", "2026-12-01") }, cash: null } }),
    range: range("2026-12-01", "2026-12-20"), made: "2026-12-20", comment: null, words: strings.so_far,
  },
  first_month: {
    facts: factsFrom({ shop, rows: d5Rows("2026-11-23", "2026-11-30", ["mtn"]), earliest: "2026-11-23",
      starts: { mtn: { date: "2026-11-23", balance: printed("mtn", "2026-11-23") }, cash: null } }),
    range: range("2026-11-01", "2026-11-30"), made: "2026-12-01", comment: null, words: strings.first_month,
  },
  loss: {
    facts: factsFrom({ shop: x.shop, rows: loss, before: [sale(x.before.sales), other(x.before.other_income), ...costRows("mtn", x.before.costs)], earliest: "2027-02-01", waiting: x.waiting_items,
      starts: { mtn: { date: x.from, balance: x.wallets.mtn.opening }, airtel: { date: x.from, balance: "1", agrees: false }, cash: null } }),
    range: range(x.from, x.to), made: x.made, comment: null, words: strings.loss,
  },
};
