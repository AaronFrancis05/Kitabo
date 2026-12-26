// Proves the B25 report frames add up and agree with the approved D5/D6 data, then writes design/b25/strings.json.
// Run: node design/b25/check-report.mjs   (exit 1 and no write when anything fails)
// It also compares design/b25/figma.json: [number of texts, fingerprint] of each frame, read back from Figma page 18.
import { readFileSync, writeFileSync } from "node:fs";

const read = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
const d5 = read("../d5/sample-data.json"), d6 = read("../d6/sample-screens.json"), s6 = read("../d6/strings.json"), data = read("./sample-report.json");
const cats = read("../../packages/country-packs/ug/categories.json").categories;
const failures = [];
const same = (what, got, want) => { if (got !== want) failures.push(`${what}: ${got}, expected ${want}`); };
const nf = new Intl.NumberFormat("en-US");
const plain = (v) => nf.format(v), ugx = (v) => `UGX\u00a0${nf.format(v < 0n ? -v : v)}`;
const signed = (v) => (v > 0n ? `+${nf.format(v)}` : nf.format(v));
const sum = (xs) => xs.reduce((a, b) => a + BigInt(b), 0n);
const W = ["mtn", "airtel", "cash"], NAME = { mtn: "MTN", airtel: "Airtel", cash: "Cash" };
const COSTS = cats.filter((c) => c.allowed_kinds.some((k) => ["stock_purchase", "expense", "fee"].includes(k)));
const label = (c) => c.name_en ?? c.name?.en ?? c.names?.en ?? c.display_name?.en;
const MONTHS = "January February March April May June July August September October November December".split(" ");
const long = (d) => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`, short = (d) => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)}`;
const month = (d) => MONTHS[+d.slice(5, 7) - 1];

// ---- one period from the D5 rows
const day = (t) => t.occurred_at_local.slice(0, 10);
const flow = (t) => (t.direction === "in" ? 1n : -1n) * BigInt(t.amount_minor);
const PL = new Set(["sale", "other_income", "stock_purchase", "expense", "fee"]);
const fromRows = (from, to, only = W) => {
  const rows = d5.transactions.filter((t) => day(t) >= from && day(t) <= to && only.includes(t.account));
  const done = rows.filter((t) => t.status === "confirmed"), wait = rows.filter((t) => t.status === "needs_review");
  const costs = {}; for (const t of done) if (["stock_purchase", "expense", "fee"].includes(t.kind)) costs[t.category] = (costs[t.category] ?? 0n) - flow(t);
  const wallets = Object.fromEntries(only.map((w) => { const r = done.filter((t) => t.account === w), q = wait.filter((t) => t.account === w).map(flow); return [w, {
    operating: sum(r.filter((t) => PL.has(t.kind)).map(flow)), own_money: sum(r.filter((t) => !PL.has(t.kind) && t.kind !== "transfer").map(flow)), transfers: sum(r.filter((t) => t.kind === "transfer").map(flow)),
    waiting_in: sum(q.filter((v) => v > 0n)), waiting_out: sum(q.filter((v) => v < 0n)) }]; }));
  const sales = done.filter((t) => t.kind === "sale"), stmt = sum(sales.filter((t) => /_statement$/.test(t.source)).map(flow)), all = sum(sales.map(flow));
  return { sales: all, other: 0n, costs, wallets, waiting: { n: wait.length, amount: sum(wait.map((t) => BigInt(t.amount_minor))) }, proof: { statements: stmt, receipts: 0n, messages: all - stmt } };
};
const balanceBefore = (w, date) => { const t = d5.transactions.find((x) => x.account === w && day(x) >= date && x.balance_after_minor !== undefined); return BigInt(t.balance_after_minor) - flow(t); };

// ---- the four reports
const v = d6.months.list.at(-1), e = data.november_1_to_22, late = fromRows("2026-11-23", "2026-11-30");
same("November 1 to 22 sales", sum(Object.values(e.sales)), BigInt(v.sales_minor));
same("November 1 to 22 cash sales = voice notes", BigInt(e.sales.cash), BigInt(v.voice_sales_minor));
same("November 1 to 22 costs", sum(Object.values(e.costs).flatMap(Object.values)), BigInt(v.costs_minor));
same("November 1 to 22 drawings", sum(Object.values(e.own_money)), -BigInt(v.drawings_minor));
same("money on 1 November", sum(Object.values(e.opening)), BigInt(d6.months.opening_money_minor) + d6.months.list.slice(0, -1).reduce((a, m) => a + BigInt(m.sales_minor) - BigInt(m.costs_minor) - BigInt(m.drawings_minor), 0n));
const nov = { ...late, sales: late.sales + BigInt(v.sales_minor), costs: { ...late.costs }, wallets: {}, proof: { statements: late.proof.statements + BigInt(v.sales_minor) - BigInt(v.voice_sales_minor), receipts: 0n, messages: late.proof.messages + BigInt(v.voice_sales_minor) } };
for (const w of W) {
  for (const [k, a] of Object.entries(e.costs[w])) nov.costs[k] = (nov.costs[k] ?? 0n) + BigInt(a);
  const l = late.wallets[w];
  nov.wallets[w] = { ...l, opening: BigInt(e.opening[w]), operating: l.operating + BigInt(e.sales[w]) - sum(Object.values(e.costs[w])), own_money: l.own_money + BigInt(e.own_money[w] ?? 0), transfers: l.transfers + BigInt(e.transfers[w]) };
}
const octM = d6.months.list.find((m) => m.from === "2026-10-01"), oct = { sales: BigInt(octM.sales_minor), other: 0n, costs: Object.fromEntries(Object.entries(data.october.costs).map(([k, a]) => [k, BigInt(a)])) };
const dec = fromRows("2026-12-01", d5.as_of); for (const w of W) dec.wallets[w].opening = balanceBefore(w, "2026-12-01");
const first = fromRows("2026-11-01", "2026-11-30", ["mtn"]);
first.wallets.mtn.opening = null; first.wallets.mtn.starts = { date: "2026-11-23", amount: balanceBefore("mtn", "2026-11-23") };
first.wallets.cash = { opening: null, operating: 0n, own_money: 0n, transfers: 0n, waiting_in: 0n, waiting_out: 0n };
const big = (o) => Object.fromEntries(Object.entries(o).map(([k, a]) => [k, typeof a === "string" && /^-?\d+$/.test(a) ? BigInt(a) : a]));
const x = data.stress, stress = { sales: BigInt(x.sales), other: BigInt(x.other_income), costs: big(x.costs), wallets: Object.fromEntries(W.map((w) => [w, big(x.wallets[w])])), proof: big(x.sales_by_proof), waiting: { n: x.waiting_items, amount: W.reduce((a, w) => a + BigInt(x.wallets[w].waiting_in) - BigInt(x.wallets[w].waiting_out), 0n) } };
const stressBefore = { sales: BigInt(x.before.sales), other: BigInt(x.before.other_income), costs: big(x.before.costs) };

const costsOf = (r) => sum(Object.values(r.costs)), profitOf = (r) => r.sales + r.other - costsOf(r);
const FLOWS = ["operating", "own_money", "transfers", "waiting_in", "waiting_out"];
const closingOf = (w) => FLOWS.reduce((a, k) => a + w[k], w.starts?.amount ?? w.opening);
const report = (id, r, o) => {
  const ws = W.filter((w) => r.wallets[w]), profit = profitOf(r);
  same(`${id}: operating over the wallets = profit`, ws.reduce((a, w) => a + r.wallets[w].operating, 0n), profit);
  same(`${id}: transfers add up to 0`, ws.reduce((a, w) => a + r.wallets[w].transfers, 0n), 0n);
  same(`${id}: sales by proof = sales`, sum(Object.values(r.proof)), r.sales);
  // Plan D9 and D10: cash never has a starting balance, so no report has a total for all wallets.
  const known = (w) => w !== "cash" && (r.wallets[w].opening !== null || r.wallets[w].starts);
  const none = (w) => (r.wallets[w].why === "mismatch" ? "Not shown" : "Not known");
  const cell = (k, w) => k === "opening" ? (known(w) && r.wallets[w].opening !== null ? plain(r.wallets[w].opening) : none(w)) : k === "closing" ? (known(w) ? plain(closingOf(r.wallets[w])) : none(w)) : (r.wallets[w][k] === 0n ? "0" : signed(r.wallets[w][k]));
  const all = (k) => k === "opening" || k === "closing" ? "Not known" : ((t) => (t === 0n ? "0" : signed(t)))(ws.reduce((a, w) => a + r.wallets[w][k], 0n));
  const lines = { opening: `Money on ${short(o.from)}`, operating: "From the shop", own_money: "Your own money and loans", transfers: "Moved between your wallets", waiting_in: "Waiting, money in", waiting_out: "Waiting, money out", closing: `Money on ${short(o.to)}` };
  const keep = Object.keys(lines).filter((k) => ["opening", "operating", "closing"].includes(k) || ws.some((w) => r.wallets[w][k] !== 0n));
  const b = o.before, cs = COSTS.filter((c) => (r.costs[c.code] ?? 0n) !== 0n || (b?.costs[c.code] ?? 0n) !== 0n).sort((p, q) => Number((r.costs[q.code] ?? 0n) - (r.costs[p.code] ?? 0n)));
  const two = (l, f, kind = "line") => ({ kind, cells: [l, plain(f(r)), ...(b ? [plain(f(b))] : [])] });
  const pct = (a) => Number((a * 1000n) / r.sales) / 10, stmt = Math.round(pct(r.proof.statements)), rec = Math.round(pct(r.proof.receipts));
  const n = r.waiting.n;
  return { profit, out: {
    shop: o.shop, title: o.title, range: o.range, made: `Made on ${long(o.made)}`,
    lead_label: profit < 0n ? "Your costs were more than your sales" : "You earned", lead: ugx(profit),
    note: o.note ?? null, waiting: n ? [`${n} item${n === 1 ? " still needs" : "s still need"} your answer (${ugx(r.waiting.amount)})`, n === 1 ? "It isn’t in the profit below." : "They aren’t in the profit below."] : null,
    all_answered: n ? null : "Nothing is waiting for your answer.",
    comment: o.comment ? { label: "Written by AI from the figures on this page", text: o.comment.join(" ") } : null,
    profit: { title: "Profit", head: ["UGX", month(o.from), ...(b ? [o.beforeName] : [])], rows: [two("Sales", (q) => q.sales), ...(r.other || b?.other ? [two("Other income", (q) => q.other)] : []), ...cs.map((c) => two(label(c), (q) => q.costs[c.code] ?? 0n)), two("Total costs", costsOf, "total"), two(profit < 0n ? "Profit or loss" : "You earned", profitOf, "total")] },
    wallets: { title: "Money in your wallets", head: ["UGX", "All wallets", ...ws.map((w) => NAME[w])], rows: keep.map((k) => ({ kind: k === "closing" ? "total" : "line", cells: [lines[k], all(k), ...ws.map((w) => cell(k, w))] })), notes: o.walletNotes },
    sources: { title: "Where your sales come from", rows: [["Statements that balance", stmt, r.proof.statements], ["Receipts", rec, r.proof.receipts], ["Your voice notes and messages", 100 - stmt - rec, r.proof.messages]].filter((s) => s[2] !== 0n).map(([l, p, a]) => [`${l}, ${p}%`, plain(a)]) },
    footer: ["Stock is counted when you pay for it. Made by Kitabo from records the shop sent.", "Not checked by MTN, Airtel or an accountant."] } };
};
const CASH = "Kitabo doesn’t know how much cash you started with, so it can’t show a total for all wallets.";
const change = (a, b, name) => a === b ? `the same as ${name}` : `${ugx(a - b)} ${a > b ? "more" : "less"} than ${name}`;
const top = Object.entries(nov.costs).sort((p, q) => Number(q[1] - p[1]))[0];
const words = { profit_change: change(profitOf(nov), profitOf(oct), "October"), sales_change: change(nov.sales, oct.sales, "October"), biggest_cost: label(cats.find((c) => c.code === top[0])), biggest_cost_amount: ugx(top[1]) };
for (const s of data.comment.sentences) { if (/\d/.test(s)) failures.push(`the comment holds a digit: ${s}`); if (s.length > 160) failures.push(`the comment sentence is too long: ${s}`); }
const comment = data.comment.sentences.map((s) => s.replace(/\{(\w+)\}/g, (_, k) => { if (!(k in words)) failures.push(`unknown placeholder {${k}}`); return words[k]; }));

const shop = d5.shop.name;
const R = {
  full_month: report("full month", nov, { shop, title: "November 2026", range: "1 to 30 November 2026", from: "2026-11-01", to: "2026-11-30", made: "2026-12-01", before: oct, beforeName: "October", comment, walletNotes: [CASH] }),
  so_far: report("so far", dec, { shop, title: "December 2026, up to the 20th", range: "1 to 20 December 2026", from: "2026-12-01", to: d5.as_of, made: d5.as_of, walletNotes: [CASH, "Waiting items change what is in a wallet, so they are counted here but not in the profit."] }),
  first_month: report("first month", first, { shop, title: "November 2026", range: "1 to 30 November 2026", from: "2026-11-01", to: "2026-11-30", made: "2026-12-01", note: s6.new_shop.missing_note, walletNotes: [`Your MTN statement starts on ${long("2026-11-23").slice(0, -5)}, with ${ugx(first.wallets.mtn.starts.amount)}. Kitabo doesn’t know what you had before.`, CASH] }),
  loss: report("loss", stress, { shop: x.shop, title: `${month(x.from)} 2027`, range: "1 to 31 March 2027", from: x.from, to: x.to, made: x.made, before: stressBefore, beforeName: "February", walletNotes: ["Airtel’s balance doesn’t match its last statement, so one statement may be missing. Send it and ask for this report again.", CASH, "Waiting items change what is in a wallet, so they are counted here but not in the profit."] }),
};
// ---- agreement with the approved screens
const M = (name) => s6.months.find((m) => m.name === name), N = s6.reports.new_shop.months[0], cf = s6.cash_flow.wallets;
same("November sales", ugx(nov.sales), M("November").sales); same("November costs", ugx(costsOf(nov)), M("November").costs); same("November profit", ugx(R.full_month.profit), M("November").profit);
same("October costs", ugx(costsOf(oct)), M("October").costs); same("October profit", ugx(profitOf(oct)), M("October").profit);
same("December profit", ugx(R.so_far.profit), s6.december.amount); same("December costs", ugx(costsOf(dec)), s6.december.costs_total); same("December waiting", R.so_far.out.waiting[0], s6.december.waiting.line);
for (const c of s6.december.costs) same(`December ${c.name}`, R.so_far.out.profit.rows.find((r) => r.cells[0] === c.name)?.cells[1], c.amount.slice(4));
same("first month sales", ugx(first.sales), N.sales); same("first month costs", ugx(costsOf(first)), N.costs);
for (const [i, w] of W.entries()) {
  same(`${w} at the end of November = D6 on 1 December`, ugx(closingOf(nov.wallets[w])), cf[i].opening);
  same(`${w} on 20 December`, ugx(closingOf(dec.wallets[w])), cf[i].closing);
  for (const k of ["operating", "transfers", "waiting_in", "waiting_out"]) same(`${w} ${k} in December`, dec.wallets[w][k], BigInt(cf[i][k].replace(/UGX\s|,|\+/g, "")));
}
same("first month MTN on 30 November = D6 on 1 December", ugx(closingOf(first.wallets.mtn)), cf[0].opening);

if (failures.length) { console.error(failures.join("\n")); console.error(`${failures.length} fault(s)`); process.exit(1); }
const out = Object.fromEntries(Object.entries(R).map(([k, r]) => [k, r.out]));
// ---- the texts on the Figma frames, compared by fingerprint (as design/d6/check-figures.mjs does)
const print = (s) => { let h = 0x811c9dc5; for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 0x01000193) >>> 0; return h.toString(36); };
const texts = (o) => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.entries(o).flatMap(([k, z]) => (k === "kind" ? [] : texts(z))) : []);
const drawn = read("./figma.json").frames; let wrong = 0, count = 0;
for (const [k, r] of Object.entries(out)) {
  // The loss runs over two sheets: the second repeats the shop, the month and the footer.
  const all = [...texts(r), "Kitabo", ...(k === "loss" ? ["Page 1 of 2", "Page 2 of 2", r.shop, r.title, ...r.footer] : ["Page 1 of 1"])].sort();
  count += all.length;
  if (drawn[k][0] !== all.length || drawn[k][1] !== print(all.join("\n"))) { wrong++; console.error(`${k}: Figma has ${drawn[k]}, the data gives ${all.length},${print(all.join("\n"))}`); }
}
writeFileSync(new URL("./strings.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
for (const [k, r] of Object.entries(out)) console.log(k, "|", r.lead_label, r.lead, "| costs", r.profit.rows.at(-2).cells.slice(1).join(" / "), "| wallet rows", r.wallets.rows.map((q) => q.cells.join(" ")).join(" ; "));
console.log(`${count} texts on 4 frames compared with Figma, ${wrong} frame(s) wrong`);
if (wrong) process.exit(1);
