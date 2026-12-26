// D7: builds every chat frame's messages from the bot's own functions and the D5/D6 sample, checks them, and
// writes strings.json, which the Figma frames are filled from. Run: node design/d7/check-chats.mjs
// New words (the weekly message, STOP, payment) live here until B24 and B27 build them; the review is copy-review.md.
import { readFileSync, writeFileSync } from "node:fs";
import { bot, connect, signupReply, PASSWORD_COPY } from "../d6/load-bot.mjs";
const { summaryCounts, summaryText } = await import("../../apps/api/src/system/books/summary.ts");

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const d5 = read("../d5/strings.json"), d6 = read("../d6/strings.json"), sample = read("../d5/sample-data.json");
const faults = [], fail = (m) => { faults.push(m); };
const NB = "\u00A0", ugx = (n) => `UGX${NB}${String(n).replace(/\B(?=(\d{3})+$)/g, ",")}`, num = (s) => Number(s.replace(/\D/g, ""));

// ---- words that exist today, taken from the bot
const code = d6.account.connect.code, t = d5.chat.times;
const ask = connect.confirmReply(connect.maskEmail(d6.account.email), sample.shop.name);
const askButtons = connect.confirmButtons("sample").map((b) => b.title);
const row = (id, unbalanced) => ({ id, status: "needs_review", balanced: !unbalanced, unbalanced, others: false });
const n = d5.chat.summary.match(/found (\d+) payments/)?.[1];
const badSummary = summaryText(summaryCounts([{ sourceId: "s", waUserId: "u", kind: "momo_statement", status: "extracted", waitingFor: null, txns: Array.from({ length: Number(n) }, (_, i) => row(`r${i}`, true)) }]));
const [q42, q45, q48] = ["t42", "t45", "t48"].map((id) => d6.questions.find((q) => q.id === id) ?? fail(`no question ${id}`));
const pack = JSON.parse(readFileSync(new URL("../../packages/country-packs/ug/categories.json", import.meta.url), "utf8"));
const got = (kind) => bot.answerReply({ result: "changed", kind }, pack);
const rule = d6.rule_offer;

// ---- new words (D7)
const H = d6.home, NS = d6.new_shop;
// One fixed template with 5 one-line values: only the values change from week to week (final text, 2026-12-23, same as B24).
const WEEKLY = "Your week, {{week}}\n{{result}}\nMoney in: {{in}}\nMoney out: {{out}}\n{{waiting}}\nThis counts only what you sent and answered. Loans, your own money and transfers are left out.";
const week = (result, w, waiting) => { const v = { week: w.range, result, in: w.money_in, out: w.money_out, waiting }; for (const [k, x] of Object.entries(v)) if (!x || /[\n\t]| {4}/.test(x)) fail(`weekly value ${k} must be one line`); return WEEKLY.replace(/\{\{(\w+)\}\}/g, (_, k) => v[k]); };
const home = { range: H.week, money_in: H.money_in, money_out: H.money_out };
// "Nothing waiting" is the same week after three Yes answers, so its totals include them.
const rows3 = ["t42", "t45", "t48"].map((id) => d5.transactions.find((r) => r.id === id));
const add = (sign) => rows3.filter((r) => r.amount.startsWith(sign)).reduce((s, r) => s + num(r.amount), 0);
const after = { range: H.week, money_in: ugx(num(H.money_in) + add("+")), money_out: ugx(num(H.money_out) + add("-")) };
const NEW = {
  weekly_template: WEEKLY,
  weekly: week(`You earned ${H.amount}`, home, H.waiting.line),
  weekly_loss: week(`${NS.week.label}: ${NS.week.amount}`, NS.week, NS.waiting.line),
  weekly_clear: week(`You earned ${ugx(num(after.money_in) - num(after.money_out))}`, after, "Nothing needs your answer"),
  weekly_footer: "Reply STOP to end this Monday summary.",
  weekly_button: "Answer now",
  stopped: "Done. I won't send the Monday summary any more. Reply START to get it again.",
  free_ends: `Kitabo is free for your shop until ${d6.billing.trial_until}. After that, Kitabo stops reading new documents. Your books stay open.`,
  late: `Your Kitabo payment was due on ${d6.billing.late_since}. Kitabo still reads what you send, but it stops if you don't pay.`,
  billing_button: "Open billing",
  paid: `Payment received. Kitabo is on until ${d6.billing.paid_until}.`,
};
const TEMPLATES = ["weekly", "weekly_loss", "weekly_clear", "free_ends", "late", "paid"];

// ---- the frames
const O = (text, time) => ({ from: "Owner", text, time }), K = (text, time, footer) => ({ from: "Kitabo", text, time, ...(footer ? { footer } : {}) });
const doc = (time) => ({ from: "Owner", file: d5.chat.file, details: d5.chat.file_meta, time }), btn = (...b) => ({ buttons: b });
const SUN = { day: d5.chat.day }, MON = { day: d5.chat.weekly_day }, sum = K(d5.chat.summary, t.summary);
const ask42 = [K(q42.body, t.summary), btn(...q42.buttons)], change = [K(q42.change.body, t.answer), btn(...q42.change.buttons)];
const connected = K(connect.REPLIES.connected, "18:59");
const frames = {
  "Connect / Code typed": { box: `Connect ${code}`, items: [SUN] },
  "Connect / Question": { items: [SUN, O(`Connect ${code}`, "18:58"), K(ask, "18:58"), btn(...askButtons)] },
  "Connect / Connected": { items: [SUN, O(`Connect ${code}`, "18:58"), K(ask, "18:58"), btn(...askButtons), O(askButtons[0], "18:59"), connected] },
  "Connect / Declined": { items: [SUN, O(`Connect ${code}`, "18:58"), K(ask, "18:58"), btn(...askButtons), O(askButtons[1], "18:59"), K(connect.REPLIES.declined, "18:59")] },
  "Connect / Code didn’t work": { items: [SUN, O(`Connect ${code}`, "18:58"), K(connect.REPLIES.invalid, "18:58")] },
  "Connect / Unknown number": { items: [SUN, O("Hello", "18:40"), K(signupReply("https://kitabo.example/sign-up"), "18:40")] },
  "Statement / Sent": { items: [SUN, connected, doc(t.statement)] },
  "Statement / Summary": { items: [SUN, connected, doc(t.statement), sum] },
  "Statement / Doesn’t add up": { items: [SUN, doc(t.statement), K(badSummary, t.summary)] },
  "Statement / Locked": { items: [SUN, doc(t.statement), K(PASSWORD_COPY.ask, t.statement)] },
  "Statement / Password sent": { items: [SUN, doc(t.statement), K(PASSWORD_COPY.ask, t.statement), O("sample123", t.summary)] },
  "Question / Asked": { items: [SUN, doc(t.statement), sum, ...ask42] },
  "Question / Yes": { items: [sum, ...ask42, O("Yes", t.answer), K(q42.yes_reply, t.answer)] },
  "Question / Change": { items: [...ask42, O(q42.buttons[1], t.answer), ...change] },
  "Question / Sale": { items: [...ask42, O(q42.buttons[1], t.answer), ...change, O(q42.change.buttons[0], t.answer), K(got("sale"), t.answer)].slice(2) },
  "Question / Loan": { items: [O(q42.buttons[1], t.answer), ...change, O(q42.change.buttons[1], t.answer), K(got("loan_in"), t.answer)] },
  "Question / My own money": { items: [O(q42.buttons[1], t.answer), ...change, O(q42.change.buttons[2], t.answer), K(got("capital_in"), t.answer)] },
  "Question / Not mine": { items: [...ask42, O(q42.buttons[2], t.answer), K(d6.rejected_reply, t.answer)] },
  "Question / Old button": { items: [...ask42, O("Yes", t.answer), K(q42.yes_reply, t.answer), O(q42.buttons[1], "19:06"), K(d6.stale_reply, "19:06")] },
  "Question / Rule offer": { items: [MON, O("Yes", "08:20"), K(q42.yes_reply, "08:20"), K(rule.body, "08:20"), btn(...rule.buttons)] },
  "Question / Rule yes": { items: [MON, K(rule.body, "08:20"), btn(...rule.buttons), O(rule.buttons[0], "08:21"), K(rule.yes_reply, "08:21")] },
  "Question / Rule no": { items: [MON, K(rule.body, "08:20"), btn(...rule.buttons), O(rule.buttons[1], "08:21"), K(rule.no_reply, "08:21")] },
  "Monday / Weekly message": { items: [MON, K(NEW.weekly, t.weekly, NEW.weekly_footer), btn(NEW.weekly_button)] },
  // The weekly message has scrolled off the top: with it, the question doesn't fit.
  "Monday / Question 1": { items: [O(NEW.weekly_button, "08:04"), K(q42.body, "08:04"), btn(...q42.buttons)] },
  "Monday / Question 2": { items: [O("Yes", "08:05"), K(q42.yes_reply, "08:05"), K(q45.body, "08:05"), btn(...q45.buttons)] },
  "Monday / Question 3": { items: [O("Yes", "08:05"), K(q45.yes_reply, "08:05"), K(q48.body, "08:05"), btn(...q48.buttons)] },
  "Monday / All answered": { items: [K(q48.body, "08:05"), btn(...q48.buttons), O("Yes", "08:06"), K(q48.yes_reply, "08:06")] },
  "Monday / Costs more than sales": { items: [MON, K(NEW.weekly_loss, t.weekly, NEW.weekly_footer), btn(NEW.weekly_button)] },
  "Monday / Nothing waiting": { items: [MON, K(NEW.weekly_clear, t.weekly, NEW.weekly_footer), btn(NEW.weekly_button)] },
  "Monday / Stopped": { items: [MON, K(NEW.weekly_clear, t.weekly, NEW.weekly_footer), btn(NEW.weekly_button), O("STOP", "08:06"), K(NEW.stopped, "08:06")] },
  "Payment / Free time ends": { items: [MON, K(NEW.free_ends, "09:00"), btn(NEW.billing_button)] },
  "Payment / Late": { items: [MON, K(NEW.late, "09:00"), btn(NEW.billing_button)] },
  // No reminder above it: both reminders lead here, and each owner saw only one of them.
  "Payment / Received": { items: [MON, K(NEW.paid, "14:05")] },
};

// ---- checks
const len = (s) => [...s].length;
if (d5.chat.question !== q42.body) fail("D5 and the bot ask about t42 differently");
for (const s of [H.week, `${H.label} ${H.amount}`, `Money in: ${H.money_in}`, `Money out: ${H.money_out}`, H.waiting.line]) if (!NEW.weekly.includes(s)) fail(`the weekly message lacks Home's "${s}"`);
const deck = readFileSync(new URL("../d6/landing-copy.md", import.meta.url), "utf8").replace(/\r/g, "").match(/^> (Your week[^]+?)\n\n/m)?.[0].replace(/^> /gm, "").trim();
// The landing page shows every line but the last, which says what the figures count and leave out.
if (deck?.replace(/\u00A0/g, " ") !== NEW.weekly.replace(/\u00A0/g, " ").split("\n").slice(0, -1).join("\n")) fail("the weekly message isn't the one approved for the landing page");
if (/^\{\{|\}\}$/.test(WEEKLY)) fail("the template starts or ends with a value (V124)");
for (const [k, f] of Object.entries(frames)) if (f.items[f.items.length - 1].footer) fail(`${k}: the template always carries its button`);
if (num(H.money_in) - num(H.money_out) !== num(H.amount)) fail("the week doesn't add up");
let messages = 0, longest = 0;
for (const [name, f] of Object.entries(frames)) for (const m of f.items) {
  if (m.buttons) { if (m.buttons.length > 3) fail(`${name}: more than 3 buttons`); for (const b of m.buttons) if (len(b) > 20) fail(`${name}: button over 20: ${b}`); continue; }
  if (!m.text) continue;
  if (m.from === "Kitabo") { messages++; longest = Math.max(longest, len(m.text)); if (len(m.text) >= 600) fail(`${name}: ${len(m.text)} characters`); }
  if (m.footer && (len(m.footer) > 60 || /\{\{/.test(m.footer))) fail(`${name}: footer`);
  if (/(^|\D)(\+?256|0)7\d{8}(\D|$)/.test(m.text)) fail(`${name}: unmasked phone`);
  if (/[\w.+-]{2,}@/.test(m.text)) fail(`${name}: unmasked email`);
  if (/UGX \d/.test(m.text)) fail(`${name}: plain space after UGX`);
}
for (const k of TEMPLATES) {
  if (/\b(renew|upgrade|offer|discount|save|subscribe|deal|hurry)/i.test(NEW[k])) fail(`${k}: promotional word (V144)`);
  if (/\d+[- ](days?|weeks?|months?)\b/i.test(NEW[k])) fail(`${k}: names a length of time (Q18)`);
}
for (const k of ["free_ends", "late", "paid"]) if (/UGX|USD/.test(NEW[k])) fail(`${k}: names a price (Q12)`);
// The bot's words, spelled out once more from their files, so a changed sentence is noticed here.
const EXPECT = { ask: "Only say yes if this is your own account.", locked: "I use it once to read the file and never keep it.", bad: "Please resend the original PDF.", stale: "I already have your answer for that one." };
if (!ask.endsWith(EXPECT.ask)) fail("the Connect question changed"); if (!PASSWORD_COPY.ask.endsWith(EXPECT.locked)) fail("the password question changed");
if (!badSummary.includes(EXPECT.bad)) fail("the unbalanced reply changed"); if (bot.STALE_TEXT !== EXPECT.stale) fail("the stale reply changed");

if (faults.length) { console.error(faults.join("\n")); process.exit(1); }
writeFileSync(new URL("./strings.json", import.meta.url), JSON.stringify({ _note: "Generated by check-chats.mjs. Don't edit. The space after UGX is U+00A0.", new_words: NEW, frames }, null, 1) + "\n");
console.log(`OK: ${Object.keys(frames).length} chat frames, ${messages} Kitabo messages, longest ${longest} characters`);
