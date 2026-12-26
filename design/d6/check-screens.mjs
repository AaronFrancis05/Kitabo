// Proves the extra data on the D6 screens adds up with D5's rows, then writes design/d6/strings.json.
// Uses packages/domain, the dated tax rules and the bot's own wording. D5's files are read, never written.
// Run: node design/d6/check-screens.mjs   (exit 1 and no write when anything fails)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  KIND_RULES, MIN_DAYS_FOR_ESTIMATE, addDays, businessDate, cashFlowEffect, currencyCode, daysInclusive, estimateTax, fiscalYear, ledgerAmount, money,
  parseBusinessDate, plEffect, turnoverEffect, validateTaxRules, zonedLocalToInstant,
} from "../../packages/domain/src/index.ts";
import { bot, connect as connectWords, validateCategoryPack } from "./load-bot.mjs";

const read = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
const d5 = read("../d5/sample-data.json"), s5 = read("../d5/strings.json"), data = read("./sample-screens.json");
const pack = validateCategoryPack(read("../../packages/country-packs/ug/categories.json"));
const rules = validateTaxRules(read("../../packages/country-packs/ug/tax.json"));
const cur = currencyCode(d5.shop.currency), tz = d5.shop.time_zone, asOf = parseBusinessDate(d5.as_of);

const failures = [];
const fail = (what) => failures.push(what);
const minor = (text, where, neg = false) => {
  if (typeof text !== "string" || !(neg ? /^-?\d+$/ : /^\d+$/).test(text)) { fail(`${where}: not a whole-number string`); return 0n; }
  return BigInt(text);
};
const same = (where, got, want) => { if (got !== want) fail(`${where}: computed ${got}, expected ${want}`); };
const sum = (list, f = (x) => x) => list.reduce((s, x) => s + f(x), 0n);

// ---- Display helpers: Intl only. The space after UGX is U+00A0. ----
const plain = (n) => new Intl.NumberFormat("en-UG", { style: "currency", currency: cur, currencyDisplay: "code" }).format(n);
const signed = (n) => new Intl.NumberFormat("en-UG", { style: "currency", currency: cur, currencyDisplay: "code", signDisplay: "exceptZero" }).format(n);
const abs = (n) => (n < 0n ? -n : n);
const fmtDate = (d, o) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(`${d}T00:00:00Z`));
const day = (d) => fmtDate(d, { day: "numeric", month: "short" });
const dayYear = (d) => fmtDate(d, { day: "numeric", month: "short", year: "numeric" });
const month = (d) => fmtDate(d, { month: "long" });
const at = (local) => zonedLocalToInstant(local, tz);
const clock = (local) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(at(local));
const range = (a, b) => `${day(a)} to ${day(b)}`;
// Beside "about", tax is shown to the nearest 1,000; the working keeps the exact figure (D-review fault 17).
const nearly = (n) => plain(((n + 500n) / 1000n) * 1000n);
const ordinal = (n) => `${n}${{ one: "st", two: "nd", few: "rd", other: "th" }[new Intl.PluralRules("en", { type: "ordinal" }).select(n)]}`;
const items = (n) => `${n} ${n === 1 ? "item still needs" : "items still need"} your answer`;
const pct = (part, whole) => Number((part * 200n + whole) / (whole * 2n));

// ---- D5's rows ----
const rows = d5.transactions.map((t) => {
  const c = pack.categories.find((x) => x.code === t.category) ?? pack.seed.find((x) => x.code === t.category);
  return { ...t, date: businessDate(at(t.occurred_at_local), tz), minor: BigInt(t.amount_minor), categoryName: pack.seed.find((x) => x.code === t.category)?.name_en ?? c?.name_en,
    ledger: { kind: t.kind, direction: t.direction, amount: ledgerAmount(BigInt(t.amount_minor), cur), accountId: t.account } };
});
const confirmed = rows.filter((r) => r.status === "confirmed"), waiting = rows.filter((r) => r.status === "needs_review");
const between = (list, a, b) => list.filter((r) => r.date >= a && r.date <= b);
const flow = (r) => (r.direction === "in" ? r.minor : -r.minor);
const pl = (list) => {
  const effects = list.map((r) => plEffect(r.ledger).minor);
  const inn = sum(effects.filter((e) => e > 0n)), out = -sum(effects.filter((e) => e < 0n));
  return { inn, out, profit: inn - out };
};
const byCategory = (list) => [...Map.groupBy(list.filter((r) => plEffect(r.ledger).minor < 0n), (r) => r.categoryName)]
  .map(([name, l]) => ({ name, total: sum(l, (r) => r.minor) })).sort((a, b) => (b.total > a.total ? 1 : b.total < a.total ? -1 : 0));

const accountNameOf = (id) => d5.accounts.find((a) => a.id === id).name;

// 1. Months before the rows: they follow on without gaps, feed the tax turnover, and lead to the wallets' opening money.
const M = data.months.list.map((m) => ({
  ...m, from: parseBusinessDate(m.from), to: parseBusinessDate(m.to), sales: minor(m.sales_minor, `${m.from} sales`), voice: minor(m.voice_sales_minor, `${m.from} voice sales`),
  costs: minor(m.costs_minor, `${m.from} costs`), drawings: minor(m.drawings_minor, `${m.from} drawings`),
}));
if (M[0].from !== data.months.opening_date) fail("months don't start on the opening date");
M.forEach((m, i) => { if (i && m.from !== addDays(M[i - 1].to, 1)) fail(`${m.from}: gap or overlap with the month before`); });
if (addDays(M.at(-1).to, 1) !== d5.period.from) fail("the months don't meet the first row's day");
same("months' sales = tax turnover before the rows", sum(M, (m) => m.sales), BigInt(d5.tax.turnover_before_period_minor));
const walletsOpen = sum(d5.accounts, (a) => BigInt(a.opening_minor)), walletsClose = sum(d5.accounts, (a) => BigInt(a.closing_minor));
same("opening money + profit − drawings = wallets on 23 Nov", minor(data.months.opening_money_minor, "opening money") + sum(M, (m) => m.sales - m.costs - m.drawings), walletsOpen);
for (const m of M) for (const [w, v] of Object.entries(m.statements)) if (!["balances", "missing"].includes(v)) fail(`${m.from} ${w}: unknown statement state ${v}`);
const missing = M.filter((m) => Object.values(m.statements).includes("missing"));
if (missing.length !== 1) fail(`one month must have a missing statement, found ${missing.length}`);

// 2. December so far, by row, by category and by wallet.
const dec = { from: parseBusinessDate(data.december.from), to: parseBusinessDate(data.december.to) };
const decRows = between(confirmed, dec.from, dec.to), decPl = pl(decRows), decCats = byCategory(decRows), decWait = between(waiting, dec.from, dec.to);
same("December money in", decPl.inn, minor(data.december.money_in_minor, "december"));
same("December money out", decPl.out, minor(data.december.money_out_minor, "december"));
same("December profit", decPl.profit, minor(data.december.profit_minor, "december"));
same("December categories = money out", sum(decCats, (c) => c.total), decPl.out);
same("December waiting, net", sum(decWait, flow), minor(data.december.waiting_minor, "december"));
const cash = d5.accounts.map((a) => {
  const mine = rows.filter((r) => r.account === a.id);
  const opening = BigInt(a.opening_minor) + sum(mine.filter((r) => r.date < dec.from), flow);
  const d = between(mine, dec.from, dec.to), ok = d.filter((r) => r.status === "confirmed");
  const section = (s) => sum(ok.filter((r) => KIND_RULES[r.kind].cashFlow === s), (r) => (s === "none" ? flow(r) : cashFlowEffect(r.ledger).amount.minor));
  const f = { name: a.name, opening, operating: section("operating"), financing: section("financing"), transfers: section("none"), waitingIn: sum(d.filter((r) => r.status === "needs_review" && r.direction === "in"), (r) => r.minor), waitingOut: sum(d.filter((r) => r.status === "needs_review" && r.direction === "out"), (r) => r.minor), closing: BigInt(a.closing_minor) };
  f.waiting = f.waitingIn - f.waitingOut;
  same(`${a.name} cash flow closes`, f.opening + f.operating + f.financing + f.transfers + f.waiting, f.closing);
  return f;
});
const cashTotal = Object.fromEntries(["opening", "operating", "financing", "transfers", "waiting", "waitingIn", "waitingOut", "closing"].map((k) => [k, sum(cash, (c) => c[k])]));
same("transfers net to zero", cashTotal.transfers, 0n);
same("December operating flow = profit", cashTotal.operating, decPl.profit);
same("wallets' closing money", cashTotal.closing, walletsClose);

// 3. The months chart: November joins its two parts, December is part of a month.
const novRows = pl(between(confirmed, d5.period.from, "2026-11-30")), nov = M.at(-1);
const months = [
  ...M.slice(0, -1).map((m) => ({ from: m.from, to: m.to, sales: m.sales, costs: m.costs, statements: m.statements, part: false })),
  { from: nov.from, to: addDays(dec.from, -1), sales: nov.sales + novRows.inn, costs: nov.costs + novRows.out, statements: nov.statements, part: false },
  { from: dec.from, to: dec.to, sales: decPl.inn, costs: decPl.out, statements: { mtn: "balances", airtel: "balances" }, part: true },
];
const yearSales = sum(months, (m) => m.sales);
const ch = { max: minor(data.months_chart.max_minor, "chart"), step: minor(data.months_chart.step_minor, "chart"), px: data.months_chart.plot_px };
if (ch.step <= 0n || ch.max % ch.step !== 0n) fail("months chart: the scale isn't in whole steps");
for (const m of months) if (m.sales > ch.max || m.costs > ch.max) fail(`months chart: ${m.from} is taller than the scale`);
const barPx = (n) => Math.round((Number(n) * ch.px * 100) / Number(ch.max)) / 100;

// 4. Tax: the same result as D5, plus how it was worked out, by the real code.
const est = (turnover, first) => estimateTax({ turnoverToDate: money(turnover, cur), asOf, firstTxDate: parseBusinessDate(first), rules });
const tax = est(yearSales, d5.tax.first_tx_date);
if (tax.kind !== "ok") fail(`tax estimate is ${tax.kind}`);
else for (const [k, v] of [["with_records", tax.withRecords], ["without_records", tax.withoutRecords], ["saving", tax.saving], ["turnover_to_date", tax.tToDate], ["turnover_projected", tax.tProj]]) same(`tax ${k} = D5`, plain(v.minor), s5.tax[k]);
const rule = rules.find((r) => r.effectiveFrom === tax.ruleEffectiveFrom), band = rule.withRecords.find((b) => b.over === tax.band.over.minor), flat = rule.withoutRecords.find((b) => tax.tProj.minor > b.over && tax.tProj.minor <= b.upto);
same("the fixed amount without records", flat?.amount, tax.withoutRecords.minor);
const taxYear = fiscalYear(asOf, rule.fiscalYearStart);
same("tax year label", taxYear.label, tax.fiscalYear);
const above = est(minor(data.above_limit.turnover_to_date_minor, "above limit"), d5.tax.first_tx_date);
if (above.kind !== "above_ceiling") fail(`the above-the-limit case gives ${above.kind}`);

// 5. The new shop: one MTN statement and nothing else.
const N = data.new_shop, nConf = confirmed.filter((r) => r.account === N.account), nWait = waiting.filter((r) => r.account === N.account);
const lastWeek = d5.weeks.at(-1), lastFrom = parseBusinessDate(lastWeek.from), nWeek = pl(between(nConf, lastFrom, addDays(lastFrom, 6))), nDec = pl(between(nConf, dec.from, dec.to));
same("new shop week in", nWeek.inn, minor(N.last_week.money_in_minor, "new shop"));
same("new shop week out", nWeek.out, minor(N.last_week.money_out_minor, "new shop"));
same("new shop week result", nWeek.profit, minor(N.last_week.profit_minor, "new shop", true));
const nFirst = nConf[0].date, nTax = est(sum(nConf, (r) => turnoverEffect(r.ledger).minor), nFirst);
if (nTax.kind !== N.tax_kind || nTax.daysElapsed !== N.tax_days) fail(`new shop tax: ${nTax.kind}, ${nTax.daysElapsed} days`);
const result = (p) => ({ label: p.profit < 0n ? "Your costs were more than your sales" : "You earned", amount: plain(abs(p.profit)), money_in: plain(p.inn), money_out: plain(p.out) });

// 5b. The new shop's report: its months (both in part), its costs and its one wallet.
const nNov = pl(between(nConf, nFirst, addDays(dec.from, -1))), nCats = byCategory(between(nConf, dec.from, dec.to)), nCash = cash.find((c) => c.name === accountNameOf(N.account));
same("new shop costs = money out", sum(nCats, (c) => c.total), nDec.out);
same("new shop wallet: from the shop = December result", nCash.operating, nDec.profit);
const nMonths = [{ from: nFirst, to: addDays(dec.from, -1), sales: nNov.inn, costs: nNov.out }, { from: dec.from, to: dec.to, sales: nDec.inn, costs: nDec.out }];
const nTop = nMonths.flatMap((m) => [m.sales, m.costs]).reduce((a, b) => (b > a ? b : a), 0n), nMax = 1_000_000n * (nTop / 1_000_000n + 1n), nStep = nMax / 4n;
const nPx = (n) => Math.round((Number(n) * ch.px * 100) / Number(nMax)) / 100;
if (nMonths.some((m) => nPx(m.sales) > ch.px || nPx(m.costs) > ch.px)) fail("new shop chart: a bar is taller than the scale");

// 5c. How many payments a list holds. A move between two wallets is two rows but one payment, as in the bot's own count.
const count = (list) => list.filter((r) => !(r.kind === "transfer" && r.direction === "in")).length;
if (!new RegExp(`found ${count(rows.filter((r) => r.account === N.account))} payments`).test(s5.chat.summary)) fail("the MTN payment count differs from what the bot says");

// 6. Where the sales come from (SEC-40), for the whole period a lender sees (D-review fault 3): the earlier months plus the rows.
const sales = confirmed.filter((r) => r.kind === "sale"), allSales = yearSales;
const from = (re) => sum(sales.filter((r) => re.test(r.source)), flow);
const rowStmt = from(/_statement$/), rowVoice = from(/^voice_note$/);
same("sales from statements + voice notes = all sales in the rows", rowStmt + rowVoice, sum(sales, flow));
for (const m of M) if (m.voice >= m.sales) fail(`${m.from}: voice sales must be part of the sales`);
const voiceSales = rowVoice + sum(M, (m) => m.voice), stmtSales = rowStmt + sum(M, (m) => m.sales - m.voice);
same("the split covers every sale in the books", stmtSales + voiceSales, yearSales);
const share = { stmt: pct(stmtSales, allSales), voice: pct(voiceSales, allSales) };
if (share.stmt + share.voice !== 100) fail(`shares add up to ${share.stmt + share.voice}%`);

// 7. The bot's own questions (questionMessage), for every row in review.
const ask = (step, r) => {
  const q = bot.questionMessage({ question_id: "00000000-0000-4000-8000-000000000000", step, guess: { kind: r.kind, category_code: r.category }, amount_minor: r.amount_minor, currency: cur, direction: r.direction, business_date: r.date, counterparty: r.counterparty }, pack, 0);
  return { body: q.body.replace(/UGX (?=\d)/g, "UGX\u00a0"), buttons: q.buttons.map((b) => b.title) };
};
const reply = (r) => bot.answerReply(r, pack);
const questions = waiting.map((r) => ({ id: r.id, ...ask("guess", r), change: ask("change", r), yes_reply: reply({ result: "confirmed", kind: r.kind, category_code: r.category }) }));
if (questions[0].body !== s5.chat.question.replace(/UGX (?=\d)/g, "UGX\u00a0")) fail("the first question differs from D5's chat");
const known = confirmed.filter((r) => r.counterparty === data.rule_offer.counterparty && r.category === data.rule_offer.category);
if (known.length < 2) fail("the rule offer needs two identical answers");
const offer = ask("rule", known.at(-1));

// 7b. Proofs: the matched line sits between its real neighbours on the same statement; checks hold for the row.
const s5row = Object.fromEntries(s5.transactions.map((t) => [t.id, t]));
const accountName = Object.fromEntries(d5.accounts.map((a) => [a.id, a.name]));
const historyAgrees = (r) => {
  const before = confirmed.filter((x) => x.counterparty === r.counterparty && x.occurred_at_local < r.occurred_at_local).slice(-2);
  return before.length === 2 && before.every((x) => x.category === r.category);
};
const proofHead = (r) => ({ amount: s5row[r.id].amount, who: s5row[r.id].who, details: `${s5row[r.id].category} · ${s5row[r.id].account} · ${s5row[r.id].day}, ${s5row[r.id].time}`, category: s5row[r.id].category });
const statementProof = (id) => {
  const r = rows.find((x) => x.id === id), list = rows.filter((x) => x.account === r.account && x.source === "momo_statement"), i = list.indexOf(r);
  if (i < 1 || i === list.length - 1) fail(`${id}: the proof needs a line before and after it`);
  const three = list.slice(i - 1, i + 2);
  three.forEach((x, k) => { if (x.locator.page !== r.locator.page || x.locator.line !== r.locator.line - 1 + k) fail(`${id}: ${x.id} isn't the neighbouring line`); });
  if (list[i - 1].balance_after_minor === undefined || BigInt(list[i - 1].balance_after_minor) + flow(r) !== BigInt(r.balance_after_minor)) fail(`${id}: the balance after the line doesn't follow from the line before`);
  return { ...proofHead(r), source: `${accountName[r.account]} statement`, where: `Page ${r.locator.page}, line ${r.locator.line}`, lines: three.map((x) => [s5row[x.id].date, s5row[x.id].who, s5row[x.id].amount]), balance: `Balance after: ${s5row[id].balance_after}` };
};
const P = data.proofs, pRow = (id) => rows.find((r) => r.id === id);
if (!historyAgrees(pRow(P.statement))) fail("the statement proof says the category matches the last 2 times, but it doesn't");
if (pRow(P.review).source !== "receipt_image" || pRow(P.review).status !== "needs_review") fail("the review proof must be a receipt that needs an answer");
const [, top, , high] = pRow(P.review).locator.bbox, middle = top + high / 2;
const proofs = {
  [P.statement]: { ...statementProof(P.statement), checks: ["Matches your statement balance", "Has its own transaction ID", "Same category as the last 2 times"] },
  [P.review]: { ...proofHead(pRow(P.review)), badge: "Needs your help", source: "Receipt photo", where: middle < 1 / 3 ? "Near the top" : middle < 2 / 3 ? "In the middle" : "Near the bottom", printed: ["Total", s5row[P.review].amount_plain], checks: ["The amount matches what is printed", "The items don’t add up to the total"] },
  [P.two_sources]: { ...statementProof(P.two_sources), sources: ["Statement", "Receipt"], checks: ["Matches your statement balance", "Has its own transaction ID", "Also on your receipt"] },
};

// 7c. "No, change" on the web: the bot's three kinds first, then every other category that fits the direction (ADR-0019 §2).
const FITS = { in: ["sale", "other_income", "loan_in", "capital_in", "transfer"], out: ["stock_purchase", "expense", "fee", "drawing", "loan_repayment", "transfer"] };
const moreChoices = (r) => {
  const first = bot.CHANGE_KINDS[r.direction].map((k) => bot.changeCategory(pack, k, r.direction));
  return pack.categories.filter((c) => c.allowed_kinds.some((k) => FITS[r.direction].includes(k)) && !first.includes(c.code) && c.code !== r.category).map((c) => {
    const name = pack.seed.find((x) => x.code === c.code)?.name_en;
    if (!name) fail(`${c.code}: no English name`);
    return name;
  });
};
for (const [dir, kinds] of Object.entries(FITS)) for (const k of kinds) if (!KIND_RULES[k]) fail(`unknown kind ${k} (${dir})`);

// 7d. A statement that doesn't add up: one request for the file, no question about any of its rows.
const badAccount = data.unbalanced.account, aside = rows.filter((r) => r.account === badAccount), stillAsked = waiting.filter((r) => r.account !== badAccount);
const botSays = bot.summaryText({ read: 1, payments: aside.length, known: 0, balanced: 0, unbalanced: 1, needsReview: 0, failed: 0, receipts: 0, voice: 0, voiceFailed: 0 });
if (!/1 statement doesn't add up, so I've put its payments aside\. Please resend the original PDF\./.test(botSays)) fail("the bot's words for a statement that doesn't add up have changed");

// 8. People, links and admin rows: allowed values, masked numbers, dates and counts that agree.
const viewed = businessDate(at(data.viewed_at_local), tz);
const ROLES = { owner: "Owner", staff: "Staff", accountant: "Accountant", sacco_viewer: "Lender" };
for (const p of data.team) {
  if (!ROLES[p.role]) fail(`${p.name}: unknown role ${p.role}`);
  if (p.phone_masked !== null && !/^2567XXXXX\d{3}$/.test(p.phone_masked)) fail(`${p.name}: phone isn't masked`);
}
if (data.team.filter((p) => p.role === "owner").length !== 1) fail("a shop has exactly one owner");
const L = data.share_links;
if (!new URL(L.origin).hostname.endsWith(".example")) fail("share links must use a reserved example domain");
const dayFrom = (d) => (d.slice(0, 4) === viewed.slice(0, 4) ? day(d) : dayYear(d)); // the year only when it isn't this year
const links = L.list.map((l) => {
  const life = daysInclusive(parseBusinessDate(l.created), parseBusinessDate(l.expires)) - 1;
  if (life < 1 || life > 90) fail(`${l.id}: lasts ${life} days, the limit is 90`);
  if (!/^Sample /.test(l.recipient)) fail(`${l.id}: a lender's name must be obviously a sample`);
  if (l.email !== null && !/^[\w.-]+@[\w-]+\.example$/.test(l.email)) fail(`${l.id}: a lender's email must use the reserved .example domain`);
  const log = L.access_log.filter((a) => a.link === l.id);
  for (const a of log) {
    const d = businessDate(at(a.at_local), tz), want = l.revoked && d >= l.revoked ? "revoked" : d > l.expires ? "expired" : "ok";
    if (d < l.created || d > viewed) fail(`${l.id}: opened on ${d}, outside its life`);
    if (a.outcome !== want) fail(`${l.id}: ${d} says ${a.outcome}, should be ${want}`);
  }
  const opened = log.filter((a) => a.outcome === "ok").length;
  return {
    id: l.id, recipient: l.recipient, created: `Made on ${dayFrom(l.created)}`, period: range(l.period_from, l.period_to),
    state: l.revoked ? `Stopped on ${day(l.revoked)}` : viewed > l.expires ? `Ended on ${dayFrom(l.expires)}` : `Works until ${dayFrom(l.expires)}`,
    active: !l.revoked && viewed <= l.expires, life_days: life, opened: opened === 0 ? "Not opened yet" : opened === 1 ? "Opened once" : `Opened ${opened} times`,
    log: log.map((a) => ({ when: `${day(businessDate(at(a.at_local), tz))}, ${clock(a.at_local)}`, device: a.device, outcome: a.outcome === "ok" ? "Opened" : "Tried after it was stopped" })),
    ...(l.sample_path ? { url: L.origin + l.sample_path } : {}),
  };
});
// 8b. The Make a loan pack page (domain.md §11, SEC-39, SEC-40): what can be picked, what is picked, and what the lender sees.
const SF = data.share_form, made = L.list.find((l) => l.id === SF.link), madeOut = links.find((l) => l.id === SF.link), stopOut = links.find((l) => l.id === SF.stop);
if (SF.life_picked !== 14 || !SF.life_days.includes(14)) fail("a link lasts 14 days unless the owner picks something else");
if (Math.max(...SF.life_days) !== 90) fail("the longest life on offer must be 90 days");
if (SF.agree_ticked !== false) fail("the consent box must start unticked");
if (JSON.stringify(SF.months) !== "[6,12]") fail("a loan pack holds 6 or 12 months");
if (made.created !== viewed || made.expires !== addDays(parseBusinessDate(viewed), SF.life_picked)) fail("the new link must be made today and last as long as the picked option");
if (links.filter((l) => l.url).length !== 1 || !madeOut.url) fail("only the link made just now may show its address");
if (!stopOut.active) fail("the link being stopped must still work");
if (made.period_from !== months[0].from || made.period_to !== d5.as_of || months.length !== SF.months_picked) fail(`the pack's period must be the ${SF.months_picked} months in the books`);
const until = dayYear(made.expires), who = made.recipient, balanced = M.length + 1 - missing.length;
const SEND_MISSING = `Send your ${month(missing[0].from)} Airtel statement`; // opens WhatsApp
const shareCopy = {
  title: "Loan pack", ended: "Links that no longer work",
  make: {
    title: "Make a loan pack", who_label: "Who is it for?", who: who, who_hint: "Kitabo prints this name on every page",
    email_label: "Their email, if you know it", email: made.email, email_hint: "Used only to tell them if you delete your data",
    months_label: "How much of your books?", months: SF.months.map((n) => (n === SF.months_picked ? `${n} months, ${madeOut.period}` : `${n} months`)),
    months_note: `Your books start on ${dayYear(made.period_from)}, so 12 months isn’t ready yet.`,
    life_label: "When does the link stop working?", life: SF.life_days.map((n) => `After ${n} days, on ${dayYear(addDays(parseBusinessDate(viewed), n))}`),
    agree: `I agree to share these books with ${who} until ${until}. Anyone who has the link can open them. I can stop sharing at any time.`,
    waiting_note: "They aren’t counted in the pack, but the lender sees that they’re waiting.",
  },
  ready: {
    title: "Your link is ready", body: "Copy it now. Kitabo shows it only this once.", label: `Link for ${who}`, url: madeOut.url, state: `${madeOut.state} · ${madeOut.period}`,
    warn: `Anyone who has this link can open your books until then, so send it only to ${who}.`, lost: "If you lose it, stop this link and make a new one.",
  },
  opened: { title: stopOut.recipient, made: `${stopOut.created} · ${stopOut.period}`, note: "Kitabo can tell which browser opened it, but not who." },
  stop: { title: `Stop sharing with ${stopOut.recipient}?`, body: "Their link stops working straight away. They may have kept a copy of the PDF. You can make a new link later." },
  empty: { title: "You haven’t shared your books yet", body: "Make a loan pack for a bank or a SACCO. They get a link that stops working on the day you choose." },
  sees: {
    title: "What a lender sees", months: ["Sales and profit by month", madeOut.period], balance: ["Months that balance", `${balanced} of ${months.length}`, `${month(missing[0].from)} is missing your Airtel statement`], tax: ["Your tax estimate", s5.tax.label],
    sources: ["Where your sales come from", `${share.stmt}% statements, ${share.voice}% your voice notes`], waiting: ["Items waiting for your answer", "The lender sees them, but they aren’t counted", String(waiting.length)],
    preview: ["See it as the lender does"],
  },
  send_missing: [SEND_MISSING, "So all your months can balance"],
  sources: {
    title: "Where your sales figures come from", period: range(months[0].from, dec.to), lines: [[`Statements, ${share.stmt}%`, plain(stmtSales)], [`Your voice notes, ${share.voice}%`, plain(voiceSales)]], total: ["Sales", plain(allSales)],
    note: "The lender sees this too, and that you sent the statements yourself. Kitabo can’t check them with MTN or Airtel.",
  },
  error: { title: "Your links didn’t load", body: "Links you shared still work. Check your connection, then try again." },
  offline: "Showing what was saved at 14:05. You can make or stop a link when you’re back online.",
};

const PLAN = { trialing: "Free trial", active: "Paid", past_due: "Payment late", grace: "Last days", expired: "Ended" };
for (const s of data.admin.shops) {
  if (!PLAN[s.status]) fail(`${s.name}: unknown status ${s.status}`);
  if (!/^.•••@/.test(s.owner_masked)) fail(`${s.name}: email isn't masked`);
}

// 9. Account copy: the setup contract, the bot's own Connect words, and nothing that says whether an account exists.
const AC = data.account, up = ["../../", "../../../../../"].map((r) => new URL(r, import.meta.url)).find((u) => existsSync(new URL("apps/api/src/system/whatsapp/connect/code.ts", u)));
let accountChecked = "NOT checked against the code (the B23 checkout wasn't found)";
if (up) {
  const code = readFileSync(new URL("apps/api/src/system/whatsapp/connect/code.ts", up), "utf8"), contract = readFileSync(new URL("packages/contracts/src/account.ts", up), "utf8");
  const body = /AccountSetupRequest = z\.object\(\{([\s\S]*?)\n\}\);/.exec(contract)?.[1] ?? "";
  same("setup fields", [...body.matchAll(/^  (\w+):/gm)].map((m) => m[1]).join(), AC.setup.fields.join());
  same("setup wallets", (/SetupWallet = z\.enum\(\[(.*?)\]\)/.exec(contract)?.[1] ?? "").replace(/["\s]/g, ""), Object.keys(AC.setup.wallets).join());
  AC.connect.question = (/`(Connect this WhatsApp to the Kitabo account [^`]+)`/.exec(code)?.[1] ?? fail("the bot's Connect question wasn't found") ?? "")
    .replace("${maskedEmail}", AC.connect.masked_email).replace("${plain(shop)}", d5.shop.name).replace(/(\\n)+/g, " ");
  AC.connect.connected = /connected: "([^"]+)"/.exec(code)?.[1] ?? fail("the bot's Connected reply wasn't found");
  if (/\$\{/.test(AC.connect.question)) fail("the Connect question has an unfilled part");
  accountChecked = "same setup fields and Connect words as the code";
}
if (!/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/.test(AC.connect.code)) fail("the sample code isn't a possible code");
if (!AC.email.endsWith("@example.com")) fail("the sample email must be on example.com");
const masked = connectWords.maskEmail(AC.email); // the bot's own mask, wherever the sample owner's email shows
for (const [where, m] of [["Connect", AC.connect.masked_email], ["Admin", data.admin.shops.find((s) => s.name === d5.shop.name)?.owner_masked]]) same(`masked email on ${where}`, masked, m);
for (const t of [AC.sign_in.wrong, AC.check_email.body, AC.reset.body]) if (/no account|doesn.t exist|(?<!You may )already (have|has|registered)|not registered|wrong password|unknown email/i.test(t)) fail(`this line says whether an account exists: ${t}`);
// "You may already have an account" is a maybe that everyone sees, so it gives nothing away (Q52).
for (const [t, open] of [[AC.check_email.body, /No email\? You may already have an account\./], [AC.reset.body, /^If /]]) if (!open.test(t) || !t.includes(`${AC.link_hours} hour`)) fail(`must stay open about whether the account exists, and name the link's life: ${t}`);

// 10. Manage, Lender and Admin copy. Rules come from the docs, so a change there fails here.
const doc = (p) => readFileSync(new URL("../../docs/" + p, import.meta.url), "utf8");
const caps = [...doc("architecture/domain.md").matchAll(/^\| (Send documents|See transactions|Answer the review|See reports|Generate the loan pack|Manage the team)[^|]*\|([^|]*)\|([^|]*)\|([^|]*)\|/gm)];
if (caps.length !== 6) fail(`domain.md §2 has ${caps.length} capability rows, expected 6`);
const SAYS = { "Send documents": /documents/i, "See transactions": /payments/, "Answer the review": /answer/, "See reports": /reports/, "Generate the loan pack": /share/, "Manage the team": /team/ };
const TP = data.team_page;
["owner", "staff", "accountant"].forEach((role, i) => {
  for (const c of caps) {
    const cell = c[2 + i].trim(), says = SAYS[c[1]].test(TP.roles[role].can);
    if (cell.startsWith("✓") !== says) fail(`${role}: "${c[1]}" is ${cell} in domain.md §2, but the Team page says otherwise`);
    if (/own captures/.test(cell) && !/what they sent/.test(TP.roles[role].can)) fail(`${role}: the page must say only what they sent`);
    if (SAYS[c[1]].test(TP.roles[role].cannot ?? "") && cell !== "—") fail(`${role}: the page denies "${c[1]}", but domain.md §2 allows it`);
  }
  if (role !== "owner" && !/^They (don’t|can’t) /.test(TP.roles[role].cannot ?? "")) fail(`${role}: the page must say what they can't do`);
});
// Who may connect a WhatsApp number: read from the built route, so the screens can't promise more than the API allows (ADR-0023 §4).
const connects = JSON.parse(/const CONNECT_ROLES[^=]*= (\[[^\]]*\]);/.exec(readFileSync(new URL("../../apps/api/src/system/whatsapp/connect/routes.ts", import.meta.url), "utf8"))?.[1] ?? "[]");
const MS = data.member_settings, MEMBERS = ["staff", "accountant"];
for (const r of MEMBERS) if (MS[r].whatsapp !== connects.includes(r)) fail(`${r}: Settings ${MS[r].whatsapp ? "has" : "has no"} WhatsApp section, but the API ${connects.includes(r) ? "lets" : "doesn't let"} them connect a number (ADR-0023 §4)`);
// The shop menu: what a role may not manage isn't in its menu. Everyone has Settings, because anyone can delete their own account (ADR-0027).
const manages = caps.find((c) => c[1] === "Manage the team"), menuFor = (i, role) => (manages[2 + i].trim() === "✓"
  ? [["Team", "Who can see your books"], ["Billing", "Until when Kitabo is on"], ["Settings", "Shop, WhatsApp, language, your data"], ["Sign out"]]
  : [["Settings", MS[role].whatsapp ? "WhatsApp, language, your account" : "Language, your account"], ["Sign out"]]);
const menus = { owner: menuFor(0), staff: menuFor(1, "staff"), accountant: menuFor(2, "accountant") };
if (menus.owner.length !== 4 || menus.staff.length !== 2 || menus.accountant.length !== 2) fail("the shop menu: owners have 4 rows, staff and accountants 2 (domain.md §2)");
const act = data.team.filter((p) => p.status === "active"), inv = data.team.find((p) => p.status === "invited"), gone = data.team.find((p) => p.name === TP.remove);
if (!gone || gone.role === "owner") fail("the person being removed must be on the team, and never the owner");
if (!inv.email.endsWith("@example.com")) fail("the invited person's email must be on example.com");
const RN = (p) => (p.you ? "You, the owner" : ROLES[p.role]), num = (p) => p.phone_masked ?? "No WhatsApp connected";
const teamCopy = {
  title: "Team", count: `${act.length} people can see your books`, invite: "Invite someone", invited_title: "Invited, not joined yet",
  rows: act.map((p) => ({ name: p.name, phone: `${RN(p)} · ${num(p)}`, wide: num(p), role: RN(p), opens: !p.you })),
  invited: { name: inv.name, phone: `${ROLES[inv.role]} · Invited on ${day(inv.invited)}`, wide: `Invited on ${day(inv.invited)}`, role: ROLES[inv.role] },
  roles_title: "What each person can do", roles: ["owner", "staff", "accountant"].map((r) => [r === "owner" ? "You, the owner" : ROLES[r], [TP.roles[r].can, TP.roles[r].cannot].filter(Boolean).join(" ")]),
  lender_note: "For a bank or a SACCO, make a loan pack instead. Its link stops working on the day you choose.",
  form: { title: "Invite someone", name_label: "Their name", name: inv.name, email_label: "Their email", email: inv.email, email_hint: "Kitabo sends the invitation here", role_label: "What can they do?", note: `They make their own account with this email, then join ${d5.shop.name}. You can remove them at any time.`, button: "Send the invitation" },
  remove: { title: `Remove ${gone.name}?`, body: "They stop seeing your books straight away. What they already sent stays in your books.", confirm: "Remove", cancel: "Keep" },
  error: { title: "Your team didn’t load", body: "Nobody’s access has changed. Check your connection, then try again." },
  offline: "Showing what was saved at 14:05. You can invite or remove people when you’re back online.",
};
const owner = data.team.find((p) => p.role === "owner"), names = d5.accounts.map((a) => ({ mtn: "MTN MoMo", airtel: "Airtel Money", cash: "Cash", bank: "Bank" })[a.id]);
const dueDays = Number(/Deletion requests finish within (\d+) days/.exec(doc("security/threat-model.md"))?.[1]);
if (data.deletion.days !== dueDays) fail(`deletion: the page says ${data.deletion.days} days, SEC-31 says ${dueDays}`);
if (data.deletion.requested !== viewed) fail("the sample deletion request is made today");
// ADR-0027: deleting the data keeps the sign-in account, deleting the account removes both, and the owner can cancel at first.
const threat = doc("security/threat-model.md"), cancelDays = Number(/The owner can cancel for (\d+) days/.exec(threat)?.[1]);
if (data.deletion.cancel_days !== cancelDays || !(cancelDays < dueDays)) fail(`deletion: the page gives ${data.deletion.cancel_days} days to cancel, SEC-31 says ${cancelDays}`);
const whole = (d) => dayYear(d).replaceAll(" ", "\u00a0"); // a date in a title never breaks across lines
const askedOn = parseBusinessDate(data.deletion.requested), cancelBy = addDays(askedOn, cancelDays), doneOn = addDays(askedOn, dueDays);
const change = `You can change your mind until ${whole(cancelBy)}. Kitabo finishes by ${whole(doneOn)}.`;
const LINKS_NOW = "Your loan pack links stop as soon as you ask, for good, even if you change your mind.";
const WA_GOES = "Your WhatsApp connection", LINKS_GO = "Your loan packs. Their links stop working";
// ADR-0028: how long the two records stay, and who tells each lender who opened the books (SEC-49).
const keepYears = Number(/each kept for (\d+) years/.exec(threat)?.[1]);
if (data.deletion.record_years !== keepYears) fail(`deletion: the page keeps records ${data.deletion.record_years} years, SEC-31 says ${keepYears}`);
const openedBy = L.list.filter((l) => L.access_log.some((a) => a.link === l.id && a.outcome === "ok"));
const byEmail = openedBy.filter((l) => l.email), byOwner = openedBy.filter((l) => !l.email);
if (byEmail.length !== 1 || byOwner.length !== 1) fail("the requested page needs one lender Kitabo emails and one the owner tells");
const LENDERS_TOLD = "Kitabo tells lenders who opened your books that the data is gone. If you didn’t give a lender’s email, you get a message to send them.";
const STAYS = [`Records of what you paid Kitabo, for ${keepYears}\u00a0years after the tax year`, `A record that you asked and when it was done, for ${keepYears}\u00a0years`, "Backup copies, until newer backups replace them", "Any loan pack a lender has already downloaded"];
const download = ["Download your data", "Payments as a CSV file, reports as PDFs"];
// Someone who signs in with Google has no password: their second row is ["Google", "You sign in with Google"].
const signin = (email) => { if (!email?.endsWith("@example.com")) fail(`the sample email ${email} must be on example.com`); return ["Email", email, "Password", "Change it with a link sent to your email"]; };
const settingsCopy = {
  title: "Settings", shop_title: "Your shop", shop: [["Shop name", d5.shop.name], ["Wallets", new Intl.ListFormat("en-GB").format(names)]],
  whatsapp_title: "WhatsApp", number: ["Connected number", owner.phone_masked],
  signin_title: "Signing in", signin: signin(AC.email),
  language_title: "Language", languages: ["English", "Luganda"], language_note: "Kitabo writes to you in this language, here and on WhatsApp.",
  agreed_title: "What you agreed to", agreed: ["Terms", "Privacy notice"], agreed_note: "You agreed to both when you set up your shop. You also agreed that Kitabo may use AI to read what you send, and may message you on WhatsApp.",
  data_title: "Your data", download, opened: ["When Kitabo’s team opens your files", "You see it here, with the reason. Nobody has opened them."],
  delete_title: "Delete", delete_rows: [["Delete my data", "Your books and files go. Your sign-in account stays."], ["Delete my account", `Your sign-in account goes too, with everything in ${d5.shop.name}.`]],
  delete_note: `You have ${cancelDays} days to change your mind.`,
  disconnect: { title: "Disconnect WhatsApp?", body: `What ${owner.phone_masked} sends will no longer reach your books, and Kitabo removes the number from your account. What you already sent stays.`, confirm: "Disconnect", cancel: "Keep it connected" },
  del: {
    title: "Delete my data", lead: `Delete ${d5.shop.name}’s data?`, by: change,
    goes_title: "What goes", goes: ["Your payments, reports and tax estimates", "Statements, receipt photos and voice notes", WA_GOES, LINKS_GO, "Your team’s access to this shop"],
    stays_title: "What stays", stays: ["Your sign-in account, so you can start again", ...STAYS], lenders: LENDERS_TOLD,
    links_now: LINKS_NOW, download: "Download your data first", confirm: "Delete my data", cancel: "Keep my data",
  },
  account: {
    title: "Delete my account", lead: "Delete your account?", by: change,
    goes_title: "What goes", goes: ["Your name, email and way to sign in", `Everything in ${d5.shop.name}: payments, reports and files`, WA_GOES, LINKS_GO, "Your team’s access. Their own accounts stay"],
    stays_title: "What stays", stays: STAYS, lenders: LENDERS_TOLD,
    links_now: LINKS_NOW, download: "Download your data first", confirm: "Delete my account", cancel: "Keep my account",
  },
  requested: { title: "Your data will be deleted", body: "You can still see and download your books. Kitabo reads nothing new, and your loan pack links have stopped for good.", rows: [["You asked on", dayYear(data.deletion.requested)], ["Change your mind by", dayYear(cancelBy)], ["Done by", dayYear(doneOn)]], keep: "Keep my data",
    told: {
      title: "Telling your lenders", email: [byEmail[0].recipient, "Kitabo emails them once your data is deleted"], owner: [byOwner[0].recipient, "You didn’t give their email, so please send them this message"],
      message: `${d5.shop.name} has asked Kitabo to delete its books. They will be gone by ${whole(doneOn)}. The link you had no longer works.`, copy: "Copy message",
    } },
};
// Settings for staff and accountants: their own number, language, terms and account. Everything about the shop is the owner's (domain.md §2).
const memberSettings = (role) => {
  const p = act.find((x) => x.role === role), wa = MS[role].whatsapp;
  if (wa && !p.phone_masked) fail(`${role}: the sample person has no connected number to show`);
  return {
    title: settingsCopy.title,
    ...(wa ? { whatsapp_title: settingsCopy.whatsapp_title, number: ["Connected number", p.phone_masked ?? ""] } : {}),
    signin_title: settingsCopy.signin_title, signin: signin(p.email),
    language_title: settingsCopy.language_title, languages: settingsCopy.languages, language_note: wa ? settingsCopy.language_note : "Kitabo writes to you in this language.",
    // Not "What you agreed to": consent is recorded only when a shop is created, and what an invited person agrees to is open (Q69).
    terms_title: "Terms and privacy", terms: ["Terms", "Privacy notice"],
    delete_title: settingsCopy.delete_title, delete_rows: [["Delete my account", `Your sign-in account goes. ${d5.shop.name}’s books stay, without your name.`]], delete_note: settingsCopy.delete_note,
    account: {
      title: "Delete my account", lead: "Delete your account?", by: change,
      goes_title: "What goes", goes: ["Your name, email and way to sign in", ...(wa ? [WA_GOES] : []), `Your access to ${d5.shop.name}`],
      stays_title: "What stays", stays: [`${d5.shop.name}’s books, with what you sent, but without your name`, STAYS[1], STAYS[2]],
      confirm: "Delete my account", cancel: "Keep my account",
    },
  };
};
settingsCopy.members = Object.fromEntries(MEMBERS.map((r) => [r, memberSettings(r)]));
if (!/leaves the shop's books in place, without their name/.test(doc("architecture/domain.md"))) fail("domain.md §2 no longer says what happens to the books when staff delete their account");
for (const r of MEMBERS) {
  const m = settingsCopy.members[r], words = JSON.stringify(m);
  if (/WhatsApp/.test(words) !== connects.includes(r)) fail(`${r}: the Settings words and the API disagree about WhatsApp`);
  if (/WhatsApp/.test(JSON.stringify(menus[r])) !== connects.includes(r)) fail(`${r}: the menu line and the API disagree about WhatsApp`);
  const owners = /Delete my data|Download|Wallets|Shop name|agreed|opens your files|loan pack|paid Kitabo|Team|Billing|profit|tax/i.exec(words);
  if (owners) fail(`${r}: Settings shows "${owners[0]}", which is the owner's (domain.md §2)`);
  if (!/sign in/.test(m.account.goes.join()) || !/books/.test(m.account.stays.join()) || /books/.test(m.account.goes.join())) fail(`${r}: deleting the account must remove the sign-in and keep the shop's books (ADR-0027)`);
}
const B = data.billing, until10 = dayYear(B.trial_until);
if (!(B.trial_until > viewed && B.paid_until > viewed && B.late_since < viewed && B.ended_on < viewed)) fail("billing dates don't fit their states");
if (businessDate(at(B.payment_started_local), tz) !== viewed) fail("the sample payment starts today");
const says = (list) => list.some((t) => /sign.in/i.test(t)); // the two pages must never mix up what happens to the sign-in account
if (says(settingsCopy.del.goes) || !says(settingsCopy.del.stays)) fail("Delete my data must keep the sign-in account (ADR-0027)");
if (!says(settingsCopy.account.goes) || says(settingsCopy.account.stays)) fail("Delete my account must remove the sign-in account (ADR-0027)");
const billingCopy = {
  title: "Billing",
  trial: { title: `Kitabo is free until ${whole(B.trial_until)}`, body: "Pay before then and nothing changes. You see the price before you pay.", button: "Pay for Kitabo" },
  waiting: { title: "Kitabo is checking your payment", body: `You don’t need to pay again. Kitabo is still free until ${until10}.`, rows: [["Payment started", `${day(viewed)}, ${clock(B.payment_started_local)}`], ["Confirmed", "Not yet"]], button: "Check again" },
  late: { title: "Your payment is late", body: `It was due on ${dayYear(B.late_since)}. Kitabo still reads what you send, but it stops if you don’t pay.`, button: "Pay for Kitabo" },
  ended: { title: `Kitabo stopped on ${whole(B.ended_on)}`, body: "Your books are safe. Pay to start sending documents again.", button: "Pay to start again" },
  without_title: "If you don’t pay", now_title: "What works now",
  without: [["New documents", "Not read"], ["Your books and reports", "Still open"], ["Download your data", "Still works"], ["Delete my data", "Still works"]],
};
// Expired is read-only; export and "delete my data" still work (flows.md §12).
if (!/note right of expired\s+Read-only\. Export and "delete my data"\s+still work\. New documents are politely\s+refused/.test(doc("architecture/flows.md"))) fail("flows.md §12 no longer says what works after Kitabo ends");
const said = JSON.stringify([teamCopy, settingsCopy, billingCopy]);
if (/UGX|\bprice (is|of)|\d+[- ]days? (free|trial)|trial of|(free|trial|grace)[^"]{0,20}\d+ (days|weeks|months)/i.test(said)) fail("a Manage page names a price, a trial length or a grace length (Q12, Q18)");
const mSum = { sales: sum(months, (m) => m.sales), costs: sum(months, (m) => m.costs) }, books = range(months[0].from, dec.to);
const lenderCopy = {
  title: d5.shop.name, sub: `Books from ${books} ${dec.to.slice(0, 4)}, for ${who}`, download: "Download the PDF",
  stats: [[`Profit, ${books}`, plain(mSum.sales - mSum.costs)], ["Sales", plain(mSum.sales)], ["Costs", plain(mSum.costs)]],
  trust: [`${balanced} of ${months.length} months balance`, "A month balances when the opening money, plus what came in, minus what went out, equals the closing money on the statements."],
  made: "Kitabo made these books from the statements, receipts and voice notes the owner sent. It checks each month against the statements.",
  split: [`${share.voice}% of the sales are from the owner’s voice notes`, "A voice note is the owner’s own word. The other sales are on MTN or Airtel statements."],
  missing: `${month(missing[0].from)} is missing the shop’s Airtel statement, so its figures may be too low.`,
  waiting: `${waiting.length} items still need the owner’s answer (${plain(sum(waiting, (r) => r.minor))}). They aren’t counted here.`,
  months_title: "Sales and profit by month", head: ["Month and sales", "Profit"], head_wide: ["Month", "Statements", "Sales", "Profit"],
  months: months.map((m, i) => ({ name: i === months.length - 1 ? `${month(m.from)}, up to the ${ordinal(Number(dec.to.slice(8)))}` : month(m.from), sales: plain(m.sales), profit: plain(m.sales - m.costs), mark: m === missing[0] || m.from === missing[0].from ? "Airtel statement missing" : null })),
  sources: { ...shareCopy.sources, title: "Where the sales figures come from", lines: [shareCopy.sources.lines[0], [`The owner’s voice notes, ${share.voice}%`, plain(voiceSales)]], note: "The owner sent these statements. Kitabo can’t check them with MTN or Airtel." },
  tax: { title: `Tax estimate for ${tax.fiscalYear}`, line: ["With these records, about", nearly(tax.withRecords.minor)], unverified: rule.verified ? null : "Kitabo hasn’t checked these rates with URA yet." },
  link: { title: "About this link", rows: [["Shared by", d5.shop.name], ["Shared with", who], ["Shared on", dayYear(made.created)], ["Stops working on", until]] },
  gone: { title: "This link is no longer active", body: "Ask the person who shared it with you for a new one." },
  error: { heading: "Books shared with you", title: "These books didn’t load", body: "Check your connection, then try again." },
};
if (/expire|stopp|revok|wrong|unknown|ended/i.test(JSON.stringify(lenderCopy.gone))) fail("the dead-link page may not say why (SEC-37)");
const AD = data.admin, open = AD.shops.find((x) => x.name === AD.open_shop), of = (...st) => AD.shops.filter((x) => st.includes(x.status));
if (open?.status !== "past_due") fail("Mark as paid needs a shop whose payment is late");
if (!AD.shops.some((x) => x.name === AD.failed_job.shop) || AD.health.failed_today !== 1) fail("one failed job, from a shop in the list");
if (AD.failed_job.tries !== Number(/(\d+) attempts|fails (\d+) times/.exec(doc("BUILD_PLAN.md"))?.slice(1).find(Boolean))) fail("a job counts as failed after the number of tries in BUILD_PLAN");
const shopRow = (x) => [x.name, `${x.owner_masked} · Last upload ${day(x.last_upload)}`, PLAN[x.status]];
const adminCopy = {
  brand: "Kitabo admin", places: ["Shops", "System health"],
  totp: { title: "Admin sign-in", body: "One more step. Open your authenticator app and type its code.", button: "Continue" },
  shops: { title: "Shops", count: `${of("past_due", "grace").length} of ${AD.shops.length} shops need a payment`, groups: [["Payment needed", of("past_due", "grace").map(shopRow)], ["Working", of("trialing", "active").map(shopRow)], ["Ended", of("expired").map(shopRow)]] },
  shop: {
    title: open.name, details_title: "This shop", details: [["Plan", PLAN[open.status]], ["Payment due since", dayYear(B.late_since)], ["Owner", open.owner_masked], ["Last upload", day(open.last_upload)]], documents: ["Documents", "Opening them needs a reason"],
    paid_title: "Mark as paid", ref_label: "Payment reference", ref_hint: "For example, the MoMo transaction ID", why_label: "Reason", why_hint: "How you know the money arrived", note: "Your name, the reference and the reason go in the audit log and in today’s summary.", button: "Mark as paid",
  },
  documents: { title: `Open ${open.name}’s documents`, body: "Say why first. The owner sees your reason, and the time, in Settings.", label: "Your reason", value: AD.document_reason, hint: "Kitabo keeps this in the audit log", button: "Open the documents", cancel: "Go back" },
  health: { title: "System health", count: `${AD.health.failed_today} job failed today`, job: [AD.failed_job.what, `${AD.failed_job.shop} · Failed ${AD.failed_job.tries} times, last at ${clock(AD.failed_job.at_local)}`], retry: "Try again", queue_title: "The job queue", rows: [["Waiting now", String(AD.health.queued)], ["Longest wait", `${AD.health.oldest_wait_minutes} min`], ["Last job finished", clock(AD.health.last_job_at_local)]] },
};
if (adminCopy.shops.groups.reduce((n, g) => n + g[1].length, 0) !== AD.shops.length) fail("every shop must be in one group");

if (failures.length) {
  console.error(`FAIL: ${failures.length}`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

// ---- Strings ----
const w4 = d5.weeks.at(-1), w3 = d5.weeks.at(-2);
const before = (now, prev) => { const a = BigInt(now), b = BigInt(prev); return a === b ? "Same as the week before" : `${plain(abs(a - b))} ${a > b ? "more" : "less"} than the week before`; };
if (nTax.daysElapsed >= MIN_DAYS_FOR_ESTIMATE) fail("the new shop isn't too early any more");
if (above.tProj.minor <= above.ceiling.minor) fail("the above-the-limit case must pass the limit");
if (band.base + ((tax.tProj.minor - band.over) * BigInt(band.rateBp) + 5000n) / 10000n !== tax.withRecords.minor) fail("the two tax lines don't add up to the estimate");
const STATE = { balances: "Balances", missing: "Statement missing" };
const waitText = (list) => ({ count: String(list.length), amount: plain(sum(list, (r) => r.minor)), line: `${items(list.length)} (${plain(sum(list, (r) => r.minor))})` });
const strings = {
  _note: "Generated by check-screens.mjs. Don't edit. Paste into Figma as is: the space after UGX is U+00A0. D5's strings.json holds the rows, weeks and chat.",
  viewed_on: dayYear(viewed),
  home: { week: range(lastFrom, addDays(lastFrom, 6)), ...result(pl(between(confirmed, lastFrom, addDays(lastFrom, 6)))), change: before(w4.profit_minor, w3.profit_minor), money_in_change: before(w4.money_in_minor, w3.money_in_minor), money_out_change: before(w4.money_out_minor, w3.money_out_minor), waiting: waitText(waiting), match: "This week’s MTN and Airtel payments match your statements", match_one: "Your MTN payments match your statement", see: "See these payments", tap: "Tap a payment to see its proof" },
  questions, rule_offer: { ...offer, yes_reply: reply({ result: "rule_created", counterparty: data.rule_offer.counterparty, category_code: data.rule_offer.category, kind: "sale" }), no_reply: reply({ result: "rule_declined" }) },
  proofs,
  help: {
    note: "They stay out of your totals until you answer.", note_one: "It stays out of your totals until you answer.", note_mixed: "None of this is in your totals yet.",
    change: Object.fromEntries(waiting.map((r) => [r.id, { more_label: "Or pick exactly what it was", more: moreChoices(r) }])),
    unbalanced: {
      line: `1 statement and ${stillAsked.length} payments need your help`, title: `Your ${accountName[badAccount]} statement doesn’t add up`,
      body: `Kitabo put its ${aside.length} payments aside, so nothing wrong goes in your books. Send the original PDF again on WhatsApp.`,
      file: `${s5.chat.file}, ${s5.period}`, count: String(1 + stillAsked.length), asked: stillAsked.map((r) => r.id),
    },
    staff_waiting: "Waiting for the owner", saved: questions[0].yes_reply.replace(/^Got it: /, "Saved as "), saved_line: waitText(waiting.filter((r) => r.id !== questions[0].id)).line, undo: "Undo",
  },
  rejected_reply: reply({ result: "rejected" }), stale_reply: bot.STALE_TEXT,
  december: {
    title: `${month(dec.from)}, up to the ${ordinal(Number(dec.to.slice(8)))}`, range: range(dec.from, dec.to), ...result(decPl), waiting: waitText(decWait),
    costs: decCats.map((c) => ({ name: c.name, amount: plain(c.total) })), costs_total: plain(decPl.out),
  },
  months: months.map((m) => ({
    name: month(m.from), label: m.part ? `${month(m.from)}, up to the ${ordinal(Number(m.to.slice(8)))}` : month(m.from), part: m.part, sales: plain(m.sales), costs: plain(m.costs), profit: plain(m.sales - m.costs),
    statements: Object.fromEntries(Object.entries(m.statements).map(([k, v]) => [k, STATE[v]])), sales_px: barPx(m.sales), costs_px: barPx(m.costs),
  })),
  months_total: { sales: plain(yearSales), costs: plain(sum(months, (m) => m.costs)), profit: plain(sum(months, (m) => m.sales - m.costs)) },
  months_chart: { plot_px: ch.px, ticks: Array.from({ length: Number(ch.max / ch.step) + 1 }, (_, i) => new Intl.NumberFormat("en-UG", { notation: "compact" }).format(BigInt(i) * ch.step)) },
  cash_flow: {
    lines: { opening: `Money on ${day(dec.from)}`, operating: "From the shop", transfers: "Moved between your wallets", waiting_in: "Waiting, money in", waiting_out: "Waiting, money out", closing: `Money on ${day(dec.to)}` },
    wallets: [...cash, { name: "Total", ...cashTotal }].map((c) => ({ name: c.name, opening: plain(c.opening), operating: signed(c.operating), transfers: signed(c.transfers), waiting_in: signed(c.waitingIn), waiting_out: signed(-c.waitingOut), closing: plain(c.closing) })),
  },
  tax: {
    label: s5.tax.label, year: tax.fiscalYear, with_records: plain(tax.withRecords.minor), without_records: plain(tax.withoutRecords.minor), saving: plain(tax.saving.minor),
    days: String(tax.daysElapsed), sales_to_date: plain(tax.tToDate.minor), sales_projected: plain(tax.tProj.minor), band_over: plain(tax.band.over.minor), band_upto: plain(tax.band.upto.minor),
    band_base: plain(band.base), band_rate: `${Number(band.rateBp) / 100}%`, band_part: plain(tax.tProj.minor - band.over), band_part_tax: plain(tax.withRecords.minor - band.base),
    screen: {
      title: `Tax for ${tax.fiscalYear}`,
      about: { with: nearly(tax.withRecords.minor), without: nearly(tax.withoutRecords.minor), saving: nearly(tax.saving.minor) },
      answer: { with: "With your records, you might owe about", without: "Without records", saving: "Your records save you about" },
      unverified: rule.verified ? null : "Kitabo hasn’t checked these rates with URA yet.",
      worked_title: "How Kitabo worked it out",
      pace: [[`Your sales, ${range(rule.effectiveFrom, d5.as_of)}`, plain(tax.tToDate.minor)], ["The whole year at this pace", plain(tax.tProj.minor)]],
      sum: [[`Tax on the first ${plain(tax.band.over.minor)}`, plain(band.base)], [`${Number(band.rateBp) / 100}% of the ${plain(tax.tProj.minor - band.over)} above that`, plain(tax.withRecords.minor - band.base)]],
      total: ["With your records", plain(tax.withRecords.minor)],
      save: [["Without records, a fixed amount", plain(tax.withoutRecords.minor)], ["With your records", signed(-tax.withRecords.minor)]], save_total: ["Your records save you", plain(tax.saving.minor)], save_note: `The fixed amount is for sales from ${plain(flat.over)} to ${plain(flat.upto)} a year.`,
      send_missing: SEND_MISSING,
      counts: "This counts your sales only, not loans or money you put in yourself.",
      missing_line: `${month(missing[0].from)} is missing your Airtel statement, so your sales may be higher than this.`,
      rules_title: "The rules Kitabo uses",
      rules: [["Tax year", tax.fiscalYear], ["Tax year ends on", dayYear(taxYear.end)], ["Rules in force from", dayYear(rule.effectiveFrom)], ["Kitabo last read them on", dayYear(rule.checked)], ["Checked with URA", rule.verified ? "Yes" : "Not yet"]],
      source: ["Source", rule.verified ? rule.source : "Kitabo’s own notes, not URA’s page"],
      too_early: { title: "Too early to estimate", body: `You have ${nTax.daysElapsed} days in your books. Kitabo needs ${MIN_DAYS_FOR_ESTIMATE} before it can estimate your tax for the year.`, next: "Kitabo has read your MTN statement only. Send your cash sales too, so the estimate counts them." },
      above: { title: "Above the presumptive limit. Talk to an accountant.", body: `At this pace, your sales pass ${plain(above.ceiling.minor)} this tax year. Kitabo can only estimate tax for shops that sell up to that.`, pace: [[`Your sales, ${range(rule.effectiveFrom, d5.as_of)}`, plain(above.tToDate.minor)], ["The whole year at this pace", plain(above.tProj.minor)], ["The limit", plain(above.ceiling.minor)]] },
      error: { title: "Your tax estimate didn’t load", body: "Your records are safe. Check your connection, then try again." },
      offline: "Showing what was saved at 14:05. You can answer when you’re back online.",
    },
    limit: plain(rule.ceiling), rules_from: dayYear(rule.effectiveFrom), rules_checked: dayYear(rule.checked), rules_source: rule.source, rules_verified: rule.verified,
  },
  sources: { period: range(months[0].from, dec.to), statements: `${share.stmt}%`, voice_notes: `${share.voice}%`, statements_amount: plain(stmtSales), voice_notes_amount: plain(voiceSales), sales: plain(allSales) },
  new_shop: {
    week: { range: range(lastFrom, addDays(lastFrom, 6)), ...result(nWeek) }, december: result(nDec), waiting: waitText(nWait), question: questions.find((q) => q.id === nWait[0].id).id,
    period: range(nFirst, asOf), days: String(nTax.daysElapsed), closing: plain(BigInt(d5.accounts.find((a) => a.id === N.account).closing_minor)),
    missing_note: "This counts MTN only. Add your cash sales to see what you really earned.", tax_kind: nTax.kind,
  },
  transactions: { count: `${count(rows)} payments, ${range(d5.period.from, d5.period.to)}`, count_new_shop: `${count(rows.filter((r) => r.account === N.account))} payments, ${range(d5.period.from, d5.period.to)}` },
  reports: {
    links_line: `${links.filter((l) => l.active).length} links work now`, missing_line: `${month(missing[0].from)} is missing your Airtel statement, so its bars may be too short.`,
    waiting_note: "Not counted in these figures yet.", send_missing: SEND_MISSING, numbers: { title: "Money in and out by month", head: ["Month", "Money in", "Money out"], open: "See the numbers" },
    part_note: `UGX per month. ${month(dec.from)} is up to the ${ordinal(Number(dec.to.slice(8)))}.`,
    new_shop: {
      costs: nCats.map((c) => ({ name: c.name, amount: plain(c.total) })), costs_total: plain(nDec.out),
      months: nMonths.map((m) => ({ name: month(m.from), sales: plain(m.sales), costs: plain(m.costs), sales_px: nPx(m.sales), costs_px: nPx(m.costs) })),
      ticks: Array.from({ length: 5 }, (_, i) => new Intl.NumberFormat("en-UG", { notation: "compact" }).format(BigInt(i) * nStep)),
      part_note: `UGX per month. ${month(nFirst)} is from the ${ordinal(Number(nFirst.slice(8)))}, ${month(dec.from)} up to the ${ordinal(Number(dec.to.slice(8)))}.`,
    },
  },
  account: AC,
  above_limit: { sales_to_date: plain(above.tToDate.minor), limit: plain(above.ceiling.minor) },
  team: data.team.map((p) => ({ name: p.name, role: ROLES[p.role], status: p.status === "invited" ? "Invited" : null, phone: p.phone_masked, you: p.you ?? false })),
  links,
  share: shareCopy,
  billing: { trial_until: dayYear(data.billing.trial_until), paid_until: dayYear(data.billing.paid_until), late_since: dayYear(data.billing.late_since), ended_on: dayYear(data.billing.ended_on) },
  deletion: { requested: dayYear(data.deletion.requested), done_by: dayYear(addDays(parseBusinessDate(data.deletion.requested), data.deletion.days)) },
  admin: {
    shops: data.admin.shops.map((s) => ({ name: s.name, owner: s.owner_masked, plan: PLAN[s.status], last_upload: day(s.last_upload) })),
    health: { queued: String(data.admin.health.queued), failed_today: String(data.admin.health.failed_today), oldest_wait: `${data.admin.health.oldest_wait_minutes} min`, last_job: clock(data.admin.health.last_job_at_local) },
    document_reason: data.admin.document_reason,
  },
  manage: { team: teamCopy, settings: settingsCopy, billing: billingCopy }, lender: lenderCopy, admin_pages: adminCopy,
  nav: { places: ["Home", "Transactions", "Needs your help", "Reports"], count: String(waiting.length), menus },
};
const found = new Set();
const collect = (v) => {
  if (typeof v === "string") for (const m of v.match(/[+-]?UGX\u00a0[\d,]+/g) ?? []) found.add(m);
  else if (v && typeof v === "object") Object.values(v).forEach(collect);
};
collect(strings);
strings.money_strings = [...found].sort();
writeFileSync(new URL("./strings.json", import.meta.url), JSON.stringify(strings, null, 2) + "\n");

console.log(`  Account copy: ${accountChecked}; ${strings.transactions.count}; new shop ${strings.transactions.count_new_shop}`);
console.log(`OK: ${months.length} months, sales ${strings.months_total.sales}, 1 with a missing statement (${month(missing[0].from)})`);
console.log(`  ${strings.december.title}: in ${strings.december.money_in} − out ${strings.december.money_out} = ${strings.december.amount}; ${strings.december.costs.length} cost lines add up`);
console.log(`  Cash flow: ${plain(cashTotal.opening)} ${signed(cashTotal.operating)} ${signed(cashTotal.waiting)} waiting = ${plain(cashTotal.closing)}`);
console.log(`  New shop: ${strings.new_shop.week.label}, ${strings.new_shop.week.amount}; tax ${nTax.kind}, ${nTax.daysElapsed} days`);
console.log(`  Tax ${tax.fiscalYear}: ${strings.tax.with_records} (${strings.tax.label}); sales from statements ${share.stmt}%, voice notes ${share.voice}%`);
console.log(`  Proofs ${Object.keys(proofs).join(", ")}; ${badAccount} aside: ${aside.length} payments, ${stillAsked.length} still asked; other choices: ${waiting.map((r) => `${r.id} ${moreChoices(r).length}`).join(", ")}`);
console.log(`  Team roles equal domain.md §2; Settings for ${MEMBERS.join(" and ")} (WhatsApp: ${connects.join(", ")} only); deletion within ${dueDays} days (SEC-31); lender: ${lenderCopy.stats.map((r) => r.join(" ")).join(", ")}`);
console.log(`  ${questions.length} questions and 1 rule offer in the bot's words; strings.json: ${strings.money_strings.length} money strings`);
