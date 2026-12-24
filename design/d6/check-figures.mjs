// Same figure everywhere. audit.figma.js reads the live text of every keyed figure and returns
// [node id, key, layout, fingerprint] per frame, saved in figures.json. This script builds the text each figure
// should have from the two strings.json files and compares fingerprints.
// Run: node design/d6/check-figures.mjs   (exit 0 = every figure equals the dataset)
import { readFileSync, readdirSync } from "node:fs";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const d5 = read("../d5/strings.json");
const d6 = read("./strings.json");
// figures.json covers 10 Core; one more file per page after it (figures-11.json, figures-12.json).
const files = process.argv[2] ? [process.argv[2]] : readdirSync(new URL(".", import.meta.url)).filter((f) => /^figures(-\d+)?\.json$/.test(f)).map((f) => "./" + f);
const saved = { frames: {}, money: [] };
for (const f of files) { const one = read(f); Object.assign(saved.frames, one.frames); saved.money = [...new Set([...saved.money, ...one.money])]; }

export const print = (s) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
};

const tx = Object.fromEntries(d5.transactions.map((t) => [t.id, t]));
const row = (id, wide) => {
  const t = tx[id];
  // t38 and t39 are the two halves of one move between wallets; t40 is its charge, the only cost.
  if (id === "t38") return [t.who, wide ? `${t.date}|${t.category}|${t.account}, ${tx.t39.account}` : t.category, t.amount_plain, tx.t40.amount].join("~");
  return [t.who, wide ? `${t.date}|${t.category}|${t.account}` : `${t.category} · ${t.account}`, t.amount, ""].join("~");
};
const stats = {
  home: [[`${d6.home.label}, ${d6.home.week}`, d6.home.amount, d6.home.change], ["Money in", d6.home.money_in, d6.home.money_in_change], ["Money out", d6.home.money_out, d6.home.money_out_change]],
  "new_shop.week": [[`${d6.new_shop.week.label}, ${d6.new_shop.week.range}`, d6.new_shop.week.amount, ""], ["Money in", d6.new_shop.week.money_in, ""], ["Money out", d6.new_shop.week.money_out, ""]],
};
const lines = {
  "home.waiting.line": d6.home.waiting.line,
  "new_shop.waiting.line": d6.new_shop.waiting.line,
  "new_shop.missing_note": d6.new_shop.missing_note,
};
const proof = (key) => {
  const [id, state] = key.split("."), p = d6.proofs[id];
  if (!p) return undefined;
  const failed = ["The statement didn’t open", "Your record is safe. Check your connection, then try again.", "Try again"];
  const body = state === "loading" ? [] : state === "failed" ? failed : p.lines ? [...p.lines[0], ...p.lines[1], p.balance, ...p.lines[2]] : ["Receipt photo goes here", ...p.printed];
  return [p.amount, p.badge, p.who, p.details, ...(p.sources ?? []), p.source, p.where, ...body, "What Kitabo checked", ...p.checks, "Technical details"].filter(Boolean).join("~");
};
// The fact is one line of the bot's message and the question the next; a rule offer is two sentences on one line.
const parts = (body) => (body.includes("\n") ? body.split("\n") : body.split(/(?<=\.) (?=Should )/));
const question = (key) => {
  if (key === "rule") return [...parts(d6.rule_offer.body), ...d6.rule_offer.buttons, "See these payments"].join("~");
  const [id, state] = key.split("."), q = d6.questions.find((x) => x.id === id);
  if (!q) return undefined;
  const [fact, asks] = parts(q.body);
  if (state === "ask") return [asks, ...q.buttons].join("~"); // inside the proof, which already shows the fact
  if (state === "yes") return [fact, q.yes_reply].join("~");
  return state ? undefined : [fact, asks, ...q.buttons, "See the proof"].join("~");
};
// The sheet's title is the bot's "What was it?", so the choices start with the fact.
const choices = (key) => {
  const U = d6.help.unbalanced;
  if (key === "unbalanced") return [U.title, U.body, U.file, "Open WhatsApp"].join("~"); // the Error panel that asks for the file again
  if (key === "account.again") return [d6.account.again.title, d6.account.again.body, "Sign in again", "Not now"].join("~");
  const id = key.split(".")[0], c = d6.questions.find((x) => x.id === id)?.change, h = d6.help.change[id];
  return c && [parts(c.body)[0], ...c.buttons, h.more_label, ...h.more].join("~");
};
const H = d6.help;
Object.assign(lines, { "help.saved_line": H.saved_line, "help.note": H.note, "help.note_one": H.note_one, "help.note_mixed": H.note_mixed, "help.unbalanced.line": H.unbalanced.line, "help.unbalanced.title": H.unbalanced.title, "help.unbalanced.body": H.unbalanced.body, "help.unbalanced.file": H.unbalanced.file });
// Reports: one line is "label~amount". A frame that shows one line of a block must show them all, and they must add up to its total.
const D = d6.december, NR = d6.reports.new_shop, walletsOf = (list) => list.map((w) => [w.name, w]);
const report = {}, blocks = {};
const block = (name, rows, total) => { rows.forEach(([l, a], i) => (report[`${name}.${i}`] = `${l}~${a}`)); report[`${name}.total`] = total.join("~"); blocks[name] = { rows: rows.map((r) => r[1]), total: total[1] }; };
block("costs", D.costs.map((c) => [c.name, c.amount]), ["Money out", D.costs_total]);
block("new_costs", NR.costs.map((c) => [c.name, c.amount]), ["Money out", NR.costs_total]);
const C = d6.cash_flow.lines;
for (const [name, w] of walletsOf(d6.cash_flow.wallets)) block(`wallet_${name}`, ["opening", "operating", "transfers", "waiting_in", "waiting_out"].map((k) => [C[k], w[k]]), [C.closing, w.closing]);
const minor = (t) => Number(t.replace(/[^\d-]/g, ""));
for (const [name, b] of Object.entries(blocks)) if (b.rows.reduce((s, a) => s + minor(a), 0) !== minor(b.total)) { console.error(`${name}: the lines don't add up to ${b.total}`); process.exit(1); }
// Tax and Loan pack: a "Block" is every visible text of a group, in order. The lines of a sum must add up to its total.
const T = d6.tax.screen, SH = d6.share, label = d6.tax.label, link = (id) => d6.links.find((l) => l.id === id);
block("tax_sum", T.sum, T.total);
block("tax_save", T.save, T.save_total);
block("sources", SH.sources.lines, SH.sources.total);
for (const [k, v] of [["tax_pace", T.pace], ["tax_above", T.above.pace]]) v.forEach(([l, a], i) => (report[`${k}.${i}`] = `${l}~${a}`));
const group = {
  "tax.answer": [T.answer.with, T.about.with, label, T.answer.without, T.about.without, label, T.answer.saving, T.about.saving, label],
  "tax.rules": [...T.rules.flat(), ...T.source],
  "tax.too_early": [T.too_early.title, T.too_early.body, "Open WhatsApp"], "tax.above": [T.above.title, T.above.body], "tax.missing": [T.send_missing, T.missing_line],
  "reports.missing": [d6.reports.send_missing, d6.reports.missing_line], "reports.numbers": [...d6.reports.numbers.head, ...d6.months.flatMap((m) => [m.label, m.sales, m.costs])], "reports.tooltip": [d6.months.at(-2).label, "Money in", d6.months.at(-2).sales, "Money out", d6.months.at(-2).costs], "help.saved": [H.saved, H.undo],
  "tax.error": [T.error.title, T.error.body, "Last loaded at 14:05", "Try again"],
  "share.sees": [...SH.sees.months, SH.sees.balance[0], SH.sees.balance[2], SH.sees.balance[1], ...SH.sees.tax, ...SH.sees.sources, SH.sees.waiting[0], SH.sees.waiting[1], SH.sees.waiting[2]], "share.missing": SH.send_missing,
  "share.make": [SH.make.who_label, SH.make.who, SH.make.who_hint, SH.make.email_label, SH.make.email, SH.make.email_hint, SH.make.months_label, ...SH.make.months, SH.make.months_note, SH.make.life_label, ...SH.make.life],
  "share.ready": [SH.ready.label, SH.ready.url, SH.ready.state],
  "share.stop": [SH.stop.title, SH.stop.body, "Stop sharing", "Keep sharing"],
  "share.empty": [SH.empty.title, SH.empty.body, "Make a loan pack"], "share.error": [SH.error.title, SH.error.body, "Last loaded at 14:05", "Try again"],
  "share.opened": [link("s2").state, SH.opened.made, link("s2").opened, ...[...link("s2").log].reverse().flatMap((a) => [a.when, a.device]), SH.opened.note, "Stop sharing"],
};
// A folded wallet shows only its closing money (D-review fault 9).
for (const [name, w] of walletsOf(d6.cash_flow.wallets)) group[`wallet.${name}`] = [name, w.closing];
// A link's row: on a phone the state goes under the name, on desktop it has its own column.
for (const l of d6.links) { group[`link.${l.id}`] = [l.recipient, `${l.state} · ${l.opened}`]; group[`link.${l.id}.wide`] = [l.recipient, `${l.period} · ${l.opened}`, l.state]; }
// Manage, Lender and Admin. A wide row has its own column for the role, the state or the statements.
const G = d6.manage, TM = G.team, ST = G.settings, BL = G.billing, LE = d6.lender, AP = d6.admin_pages;
TM.rows.forEach((r, i) => { group[`team.row.${i}`] = [r.name, r.phone]; group[`team.row.${i}.wide`] = [r.name, r.wide, r.role]; });
block("lender_sources", LE.sources.lines, LE.sources.total);
const dialog = (x) => [x.title, x.body, x.confirm, x.cancel], panel = (x) => [x.title, x.body, "Try again"], state = (x) => [x.title, x.body, ...(x.rows ?? []).flat()];
for (const [role, rows] of Object.entries(d6.nav.menus)) group[`menu.${role}`] = rows.flat();
Object.assign(group, {
  "team.invited": [TM.invited.name, TM.invited.phone], "team.invited.wide": [TM.invited.name, TM.invited.wide, TM.invited.role], "team.roles": TM.roles.flat(),
  "team.form": [TM.form.name_label, TM.form.name, TM.form.email_label, TM.form.email, TM.form.email_hint, TM.form.role_label, ...TM.roles.slice(1).flat()],
  "team.remove": dialog(TM.remove), "team.error": [TM.error.title, TM.error.body, "Last loaded at 14:05", "Try again"],
  "settings.shop": ST.shop.flat(), "settings.number": ST.number, "settings.signin": ST.signin, "settings.language": [...ST.languages, ST.language_note], "settings.agreed": [...ST.agreed, ST.agreed_note],
  "settings.data": [...ST.download, ...ST.opened], "settings.delete": [...ST.delete_rows.flat(), ST.delete_note], "settings.disconnect": dialog(ST.disconnect),
  "del.goes": ST.del.goes, "del.stays": ST.del.stays, "del.actions": [ST.del.download, ST.del.confirm, ST.del.cancel], "del.requested": state(ST.requested), "del.keep": [ST.requested.keep], "del.told": [...ST.requested.told.email, ...ST.requested.told.owner, ST.requested.told.message, ST.requested.told.copy],
  "acc.goes": ST.account.goes, "acc.stays": ST.account.stays, "acc.actions": [ST.account.download, ST.account.confirm, ST.account.cancel],
  "billing.trial": state(BL.trial), "billing.waiting": state(BL.waiting), "billing.late": state(BL.late), "billing.ended": state(BL.ended), "billing.without": BL.without.flat(),
  "lender.trust": [...LE.trust, ...LE.split, LE.missing, LE.waiting],
  "lender.months": [...LE.head, ...LE.months.flatMap((m) => [m.name, `Sales ${m.sales}`, ...(m.mark ? [m.mark] : []), m.profit])],
  "lender.months.wide": [...LE.head_wide, ...LE.months.flatMap((m) => [m.name, m.mark ?? "Adds up", m.sales, m.profit])],
  "lender.tax": [...LE.tax.line, label, LE.tax.unverified].filter(Boolean), "lender.link": [...LE.link.rows.flat()],
  "lender.gone": [LE.gone.title, LE.gone.body], "lender.error": panel(LE.error),
  "admin.totp": [AP.totp.title, AP.totp.body], "admin.details": AP.shop.details.flat(), "admin.documents_row": AP.shop.documents,
  "admin.paid": [AP.shop.ref_label, AP.shop.ref_hint, AP.shop.why_label, AP.shop.why_hint, AP.shop.note, AP.shop.button],
  "admin.documents": [AP.documents.title, AP.documents.body, AP.documents.label, AP.documents.value, AP.documents.hint, AP.documents.button, AP.documents.cancel],
  "admin.job": [...AP.health.job, AP.health.retry], "admin.queue": AP.health.rows.flat(),
});
// Settings for staff and accountants, and the staff "Delete my account" page.
for (const [r, m] of Object.entries(ST.members)) {
  if (m.number) group[`settings.${r}.number`] = m.number;
  Object.assign(group, { [`settings.${r}.signin`]: m.signin, [`settings.${r}.language`]: [...m.languages, m.language_note], [`settings.${r}.terms`]: m.terms, [`settings.${r}.delete`]: [...m.delete_rows.flat(), m.delete_note], [`acc.${r}.goes`]: m.account.goes, [`acc.${r}.stays`]: m.account.stays, [`acc.${r}.actions`]: [m.account.confirm, m.account.cancel] });
  Object.assign(lines, { [`acc.${r}.lead`]: m.account.lead, [`acc.${r}.by`]: m.account.by });
}
AP.shops.groups.forEach(([, rows], i) => (group[`admin.shops.${i}`] = rows.flat()));
Object.assign(lines, { "team.count": TM.count, "team.lender_note": TM.lender_note, "team.form.note": TM.form.note, "del.lead": ST.del.lead, "del.by": ST.del.by, "del.links_now": ST.del.links_now, "acc.links_now": ST.account.links_now, "lender.made": LE.made, "tax.save_note": T.save_note, "reports.waiting.note": d6.reports.waiting_note, "home.match": d6.home.match, "home.match_one": d6.home.match_one, "home.tap": d6.home.tap, "del.lenders": ST.del.lenders, "acc.lenders": ST.account.lenders, "acc.lead": ST.account.lead, "acc.by": ST.account.by, "lender.title": LE.title, "lender.sub": LE.sub, "lender.sources.period": LE.sources.period, "lender.sources.note": LE.sources.note, "lender.error.heading": LE.error.heading, "admin.shops.count": AP.shops.count, "admin.shop.title": AP.shop.title, "admin.health.count": AP.health.count });
const stat3 = (r) => [[r.label, r.amount, ""], ["Money in", r.money_in, ""], ["Money out", r.money_out, ""]];
Object.assign(stats, { lender: LE.stats.map(([l, a]) => [l, a, ""]), "reports.december": stat3(D), "reports.new_shop": stat3(d6.new_shop.december) });
Object.assign(lines, { "tax.title": T.title, "tax.unverified": T.unverified, "tax.counts": T.counts, "tax.missing_line": T.missing_line, "tax.next": T.too_early.next, "share.links_line": d6.reports.links_line, "share.agree": SH.make.agree, "share.waiting_note": SH.make.waiting_note, "share.sources.period": SH.sources.period, "share.sources.note": SH.sources.note, "share.ready.title": SH.ready.title, "share.ready.body": SH.ready.body, "share.ready.warn": SH.ready.warn, "share.ready.lost": SH.ready.lost });
Object.assign(lines, { "transactions.count": d6.transactions.count, "transactions.count_new_shop": d6.transactions.count_new_shop, "reports.title": D.title, "reports.waiting.line": D.waiting.line, "reports.missing_line": d6.reports.missing_line, "reports.part_note": d6.reports.part_note, "reports.new_part_note": NR.part_note });
// Landing: its words come from the approved copy deck; its bot messages and figures from strings.json.
const deck = readFileSync(new URL("./landing-copy.md", import.meta.url), "utf8").replace(/\r/g, "");
const pick = (re) => { const m = deck.match(re); if (!m) { console.error("landing-copy.md: nothing matches " + re); process.exit(1); } return m.slice(1); };
const head = (h) => pick(new RegExp("^\\*\\*##? (" + h + ".*?)\\*\\*\\n\\n(.+)$", "m")), item = (h) => pick(new RegExp("^\\*\\*### (" + h + ".*?)\\*\\*\\n(.+)$", "m"));
const [caption] = pick(/^Caption: (.+)$/m), CTA = "Create your account", chat = d5.chat;
const week = pick(/^> (Your week[^]+?)\n\n/m)[0].replace(/^> /gm, "");
for (const s of [d6.home.week, `${d6.home.label} ${d6.home.amount}`, `Money in: ${d6.home.money_in}`, `Money out: ${d6.home.money_out}`, d6.home.waiting.line]) if (!week.includes(s)) { console.error("The weekly message lacks " + s); process.exit(1); }
const hero = [...head("Know"), CTA, "See how it works"];
Object.assign(group, {
  "landing.hero": hero, "landing.hero.wide": [...hero, "Pause video"], // phones get a still, so nothing to pause
  "landing.problem": head("Money moves"), "landing.problems": ["Your money", "The book", "A lender"].flatMap(item),
  "landing.send": head("Send it"), "landing.way.0": item("Your statement"), "landing.way.1": item("A photo"), "landing.way.2": item("A voice"),
  "landing.earned": [...head("See what"), "K", "Kitabo", "Business account", chat.weekly_day, week, chat.times.weekly, caption],
  "landing.proof_intro": head("Every"), "landing.unbalanced": pick(/^(If a statement .+)$/m),
  "landing.how": head("How it works"), "landing.steps": ["Create your account", "Connect", "Send your first"].flatMap(item),
  "landing.ready": pick(/^\*\*## (Ready .+?)\*\*$/m), "landing.lender": item("When a lender"), "landing.tax": [...item("When tax"), label],
  "landing.questions": ["Questions", ...[...deck.matchAll(/^\d+\. \*\*(.+?)\*\* (.+?) \*\(/gm)].flatMap((m) => [m[1], m[2]])],
  "landing.close": [...head("Start"), CTA], "landing.footer": ["Books for your shop", "Terms", "Privacy", "Sign in", "© 2026 Kitabo"],
});
const bars = {};
for (const m of d6.months) { bars[`sales.${m.name}`] = m.sales_px; bars[`costs.${m.name}`] = m.costs_px; }
for (const m of NR.months) { bars[`new_sales.${m.name}`] = m.sales_px; bars[`new_costs.${m.name}`] = m.costs_px; }
// Account: every fixed sentence comes from strings.json; the Connect card's words are the bot's.
const A = d6.account;
for (const [k, v] of Object.entries(A)) if (v && typeof v === "object") for (const [f, t] of Object.entries(v)) if (typeof t === "string") lines[`account.${k}.${f}`] = t;
const connect = {
  waiting: ["Connect your WhatsApp", "Send this code to Kitabo from your phone. When you open WhatsApp, the message is already written.", A.connect.code, "Expires in 9 min", "Open WhatsApp", "Get a new code"].join("~"),
  confirming: ["Say yes on your phone", "Kitabo has sent you this question in WhatsApp. Tap Yes, connect.", A.connect.question, "Open WhatsApp"].join("~"),
  connected: ["You’re ready to start", A.connect.connected, "Open WhatsApp"].join("~"),
};
// The layer's part name isn't in figures.json, so a key names its part: "Proof viewer · t43" is saved as "proof:t43".
const expected = (key, wide) => {
  const [kind, k] = key.includes(":") ? key.split(":") : [null, key];
  if (kind) return kind === "report" ? report[k] : kind === "block" ? group[k]?.join("~") : kind === "connect" ? connect[k] : { proof, question, choices }[kind](k);
  return tx[k] ? row(k, wide) : stats[k] ? stats[k].map((t) => t.join("~")).join("/") : lines[k];
};

let checked = 0;
const wrong = [];
for (const [frame, list] of Object.entries(saved.frames)) {
  for (const [id, key, wide, got] of list) {
    checked++;
    if (key.startsWith("bar:")) { const h = bars[key.slice(4)]; if (h === undefined) wrong.push(`${frame} ${id}: no such bar ${key}`); else if (Math.abs(h - got) > 0.5) wrong.push(`${frame} ${id}: ${key} is ${got} px, should be ${h}`); continue; }
    const want = expected(key, wide === 1);
    if (want === undefined) wrong.push(`${frame} ${id}: no such key ${key}`);
    else if (print(want) !== got) wrong.push(`${frame} ${id}: ${key} should read "${want}"`);
  }
}
for (const [frame, list] of Object.entries(saved.frames)) for (const [name, b] of Object.entries(blocks)) {
  const n = list.filter(([, k]) => k.startsWith(`report:${name}.`)).length;
  if (n && n !== b.rows.length + 1) wrong.push(`${frame}: ${name} shows ${n} of ${b.rows.length + 1} lines`);
}
const known = new Set([...d5.money_strings, ...d6.money_strings]);
const strange = saved.money.filter((m) => !known.has(m));
console.log(`${Object.keys(saved.frames).length} frames, ${checked} keyed figures, ${wrong.length} wrong; ${saved.money.length} different money strings, ${strange.length} not in the dataset`);
for (const w of [...wrong, ...strange]) console.error(w);
process.exit(wrong.length + strange.length ? 1 : 0);
