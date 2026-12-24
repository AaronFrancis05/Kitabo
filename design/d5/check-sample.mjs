// Proves the D5/D6 sample data adds up, then writes every display string to strings.json.
// Uses the real domain code (ledger, reconcile, tax), so mock-ups can't disagree with the product.
// Run: node design/d5/check-sample.mjs   (exit 1 and no write when anything fails)
import { readFileSync, writeFileSync } from "node:fs";
import {
  KIND_RULES, addDays, businessDate, checkTransferPair, currencyCode, estimateTax, isAllowed, ledgerAmount, money,
  parseBusinessDate, plEffect, reconcileStatement, turnoverEffect, validateTaxRules, zonedLocalToInstant,
} from "../../packages/domain/src/index.ts";

const read = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
const data = read("./sample-data.json");
const categories = read("../../packages/country-packs/ug/categories.json").categories;
const rules = validateTaxRules(read("../../packages/country-packs/ug/tax.json"));

const failures = [];
const fail = (what) => failures.push(what);
const cur = currencyCode(data.shop.currency);
const tz = data.shop.time_zone;
const minor = (text, where) => {
  if (typeof text !== "string" || !/^\d+$/.test(text)) { fail(`${where}: not a whole-number string`); return 0n; }
  return BigInt(text);
};

// 1. Every row: integer > 0, a direction the kind allows, a known category and a proof.
const rows = data.transactions.map((t) => {
  const amount = minor(t.amount_minor, t.id);
  if (amount <= 0n) fail(`${t.id}: amount must be > 0`);
  if (t.direction !== "in" && t.direction !== "out") fail(`${t.id}: bad direction`);
  if (!KIND_RULES[t.kind] || !isAllowed(t.kind, t.direction)) fail(`${t.id}: ${t.kind} ${t.direction} not allowed`);
  const cat = categories.find((c) => c.code === t.category);
  if (!cat) fail(`${t.id}: unknown category ${t.category}`);
  // A question about the kind may carry a category guess that doesn't fit yet; a confirmed row may not.
  else if (t.status === "confirmed" && !cat.allowed_kinds.includes(t.kind)) fail(`${t.id}: ${t.category} doesn't allow ${t.kind}`);
  if (!t.locator && !t.implied_leg) fail(`${t.id}: no proof locator`);
  if (t.status === "needs_review" && !t.question) fail(`${t.id}: needs review without a question`);
  const instant = zonedLocalToInstant(t.occurred_at_local, tz);
  return { ...t, instant, date: businessDate(instant, tz), categoryName: cat?.name_en ?? "", ledger: { kind: t.kind, direction: t.direction, amount: ledgerAmount(amount > 0n ? amount : 1n, cur), accountId: t.account } };
});
rows.forEach((r, i) => { if (i && r.instant < rows[i - 1].instant) fail(`${r.id}: out of time order`); });

// 2. Each wallet reconciles line by line against its running balance, to its closing balance.
for (const a of data.accounts) {
  const res = reconcileStatement({
    openingMinor: minor(a.opening_minor, a.id), closingMinor: minor(a.closing_minor, a.id),
    lines: rows.filter((r) => r.account === a.id).map((r) => ({
      direction: r.direction, amountMinor: BigInt(r.amount_minor), feeMinor: 0n, balanceAfterMinor: minor(r.balance_after_minor, r.id),
    })),
  });
  for (const f of res.failures) {
    const id = "line" in f ? ` at ${rows.filter((r) => r.account === a.id)[f.line].id}` : "";
    fail(`${a.name}: ${f.check}${id}`);
  }
}

// 3. Transfers are pairs; only the fee is a cost (invariant 6).
const groups = Map.groupBy(rows.filter((r) => r.kind === "transfer"), (r) => r.transfer_group);
for (const [g, legs] of groups) {
  const pair = legs.length === 2 ? checkTransferPair(legs[0].ledger, legs[1].ledger) : { ok: false, reason: "not a pair" };
  if (!pair.ok) fail(`transfer ${g}: ${pair.reason}`);
}

// 4. Totals: confirmed rows only (domain.md §10); money in − money out = profit, weekly and in total.
const confirmed = rows.filter((r) => r.status === "confirmed");
const totalsOf = (list) => {
  let inn = 0n, out = 0n;
  for (const r of list) { const e = plEffect(r.ledger).minor; if (e > 0n) inn += e; else out -= e; }
  return { inn, out, profit: inn - out };
};
const same = (where, got, want) => { if (got !== minor(want, where)) fail(`${where}: rows give ${got}, file says ${want}`); };
const weeks = data.weeks.map((w) => {
  const from = parseBusinessDate(w.from), to = addDays(from, 6);
  const t = totalsOf(confirmed.filter((r) => r.date >= from && r.date <= to));
  same(`week ${from} money in`, t.inn, w.money_in_minor);
  same(`week ${from} money out`, t.out, w.money_out_minor);
  same(`week ${from} profit`, t.profit, w.profit_minor);
  return { from, to, ...t };
});
const all = totalsOf(confirmed);
same("total money in", all.inn, data.totals.money_in_minor);
same("total money out", all.out, data.totals.money_out_minor);
same("total profit", all.profit, data.totals.profit_minor);
if (weeks.reduce((s, w) => s + w.profit, 0n) !== all.profit) fail("the weeks don't add up to the total");

// 5. Tax estimate, by the product's own code and dated rules (invariant 14).
const turnover = confirmed.reduce((s, r) => s + turnoverEffect(r.ledger).minor, 0n) + minor(data.tax.turnover_before_period_minor, "tax");
const tax = estimateTax({ turnoverToDate: money(turnover, cur), asOf: parseBusinessDate(data.as_of), firstTxDate: parseBusinessDate(data.tax.first_tx_date), rules });
if (tax.kind !== "ok") fail(`tax estimate is ${tax.kind}`);

// 6. The chart scale covers every bar in whole steps, and the chat's question is about an item in review.
const ch = { max: minor(data.chart.max_minor, "chart"), step: minor(data.chart.step_minor, "chart"), px: data.chart.plot_px };
if (ch.step <= 0n || ch.max % ch.step !== 0n) fail("chart: the scale isn't in whole steps");
for (const w of weeks) if (w.inn > ch.max || w.out > ch.max) fail(`chart: week ${w.from} is taller than the scale`);
const stmt = rows.filter((r) => r.account === "mtn" && r.source === "momo_statement");
const asked = stmt.find((r) => r.id === data.chat.question_about);
if (!(data.chat.times_local.answer < data.chat.times_local.weekly)) fail("chat: the weekly message counts a statement that was sent after it");
if (asked?.status !== "needs_review") fail("chat: the question isn't about a statement row in review");

if (failures.length) {
  console.error(`FAIL: ${failures.length}`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

// ---- Display strings: always Intl, never typed. The space after UGX is U+00A0. ----
const fmt = (opts) => new Intl.NumberFormat("en-UG", { style: "currency", currency: cur, currencyDisplay: "code", ...opts });
const plain = (n) => fmt().format(n);
const signed = (n) => fmt({ signDisplay: "exceptZero" }).format(n);
const day = (d, opts) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", ...opts }).format(new Date(`${d}T00:00:00Z`));
const time = (i) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(i);
const change = (now, before) => now === before ? "Same as last week" : `${plain(now > before ? now - before : before - now)} ${now > before ? "more" : "less"} than last week`;
const last = weeks.at(-1), prev = weeks.at(-2);
const review = rows.filter((r) => r.status === "needs_review");
const compact = (n) => new Intl.NumberFormat("en-UG", { notation: "compact" }).format(n);
const barPx = (n) => Math.round((Number(n) * ch.px * 100) / Number(ch.max)) / 100;
const clock = (local) => time(zonedLocalToInstant(local, tz));
const stmtReview = stmt.filter((r) => r.status === "needs_review").length;
const effect = (r) => (r.direction === "in" ? 1n : -1n) * BigInt(r.amount_minor);

const strings = {
  _note: "Generated by check-sample.mjs. Don't edit. Paste into Figma as is: the space after UGX is U+00A0.",
  shop: data.shop.name,
  zero: plain(0n),
  period: `${day(data.period.from)} to ${day(data.period.to)}`,
  saved_at: time(zonedLocalToInstant(data.saved_at_local, tz)),
  accounts: data.accounts.map((a) => ({ id: a.id, name: a.name, opening: plain(BigInt(a.opening_minor)), closing: plain(BigInt(a.closing_minor)) })),
  transactions: rows.map((r) => ({
    id: r.id, date: day(r.date), day: day(r.date, { weekday: "short" }), time: time(r.instant), who: r.counterparty, category: r.categoryName,
    account: data.accounts.find((a) => a.id === r.account).name, amount: signed(effect(r)), amount_plain: plain(BigInt(r.amount_minor)),
    balance_after: plain(BigInt(r.balance_after_minor)), status: r.status, ...(r.question ? { question: r.question } : {}),
  })),
  weeks: weeks.map((w, i) => ({
    label: `${day(w.from)} to ${day(w.to)}`, money_in: plain(w.inn), money_out: plain(w.out), profit: plain(w.profit),
    ...(i ? { profit_change: change(w.profit, weeks[i - 1].profit), money_in_change: change(w.inn, weeks[i - 1].inn), money_out_change: change(w.out, weeks[i - 1].out) } : {}),
  })),
  last_week: { profit: plain(last.profit), profit_change: change(last.profit, prev.profit), money_in: plain(last.inn), money_out: plain(last.out) },
  totals: { money_in: plain(all.inn), money_out: plain(all.out), profit: plain(all.profit) },
  review: { count: String(review.length), amount: plain(review.reduce((s, r) => s + BigInt(r.amount_minor), 0n)) },
  tax: {
    label: "Estimate, not tax advice", year: tax.fiscalYear, turnover_to_date: plain(tax.tToDate.minor), turnover_projected: plain(tax.tProj.minor),
    with_records: plain(tax.withRecords.minor), without_records: plain(tax.withoutRecords.minor), saving: plain(tax.saving.minor), rules_verified: tax.verified,
  },
  // Bar heights are px on a plot plot_px high. Ticks are short ("1.2M"), so the chart's title or caption says UGX.
  chart: {
    plot_px: ch.px,
    ticks: Array.from({ length: Number(ch.max / ch.step) + 1 }, (_, i) => compact(BigInt(i) * ch.step)),
    bars: weeks.map((w) => ({ x: day(w.from), in_px: barPx(w.inn), out_px: barPx(w.out) })),
  },
  // The bot's own words: summaryText, questionMessage and answerReply in apps/api/src/system/books.
  chat: {
    day: day(data.chat.times_local.statement.slice(0, 10), { weekday: "short" }),
    weekly_day: day(data.chat.times_local.weekly.slice(0, 10), { weekday: "short" }),
    file: data.chat.statement_file, file_meta: `PDF, ${data.chat.statement_pages} pages`,
    times: Object.fromEntries(Object.entries(data.chat.times_local).map(([k, v]) => [k, clock(v)])),
    summary: `I read 1 upload and found ${stmt.length} payments.\nYour statement balances: the opening and closing balances match the payments.\n${stmtReview} payment needs your answer before it goes in your books.`,
    question: `${day(asked.date, { year: "numeric" })}: you received ${plain(BigInt(asked.amount_minor))} from ${asked.counterparty}.\nI think it's a sale (${asked.categoryName}). Is that right?`,
    buttons: ["Yes", "No, change", "Not mine"],
    answer: "Yes",
    reply: "Got it: a sale.",
  },
  // Longest cases, for layout tests only (DESIGN.md, Layout). Not sample-shop figures.
  stress: {
    money: plain(150_000_000n), money_in: signed(150_000_000n), money_out: signed(-150_000_000n),
    who: rows.reduce((a, r) => (r.counterparty.length > a.length ? r.counterparty : a), ""),
  },
};
// The flat list the Figma audit compares against (step 13).
const money_strings = new Set();
const collect = (v) => {
  if (typeof v === "string") for (const m of v.match(/[+-]?UGX\u00a0[\d,]+/g) ?? []) money_strings.add(m);
  else if (v && typeof v === "object") Object.values(v).forEach(collect);
};
collect(strings);
strings.money_strings = [...money_strings].sort();
writeFileSync(new URL("./strings.json", import.meta.url), JSON.stringify(strings, null, 2) + "\n");

console.log(`OK: ${rows.length} rows, ${review.length} in review, ${groups.size} transfer pair, ${data.accounts.length} wallets reconcile`);
for (const w of strings.weeks) console.log(`  ${w.label}: in ${w.money_in}, out ${w.money_out}, earned ${w.profit}`);
console.log(`  Total: in ${strings.totals.money_in} − out ${strings.totals.money_out} = ${strings.totals.profit}`);
console.log(`  Tax ${strings.tax.year}: ${strings.tax.with_records} with records, ${strings.tax.without_records} without (${strings.tax.label})`);
console.log(`  strings.json: ${strings.money_strings.length} money strings`);
