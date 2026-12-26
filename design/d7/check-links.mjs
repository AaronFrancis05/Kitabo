// D7: the prototype's links, written as a table before they are drawn. Checks the table and writes links.json,
// which the Figma links are built from and later compared with (audit-links.figma.js).
// Run: node design/d7/check-links.mjs
// `on` says what is tapped: "button:<label>" (the newest set of reply buttons), "layer:<name>" (a named layer on a web
// screen), "box" (the message box), "back" (the chat's back arrow), "message" (Kitabo's message with the sign-up link),
// or "after:<seconds>" (nothing is tapped).
import { readFileSync, writeFileSync } from "node:fs";
const chats = JSON.parse(readFileSync(new URL("./strings.json", import.meta.url), "utf8")).frames;

// The Motion variables, in seconds, and the curves (DESIGN.md, Motion).
const M = { state: 0.2, open: 0.32, close: 0.22 }, OUT = [0.22, 1, 0.36, 1], MOVE = [0.65, 0, 0.35, 1];
const NOW = { type: "INSTANT" }, move = (seconds, curve) => ({ type: "SMART_ANIMATE", seconds, curve }), fade = (seconds) => ({ type: "DISSOLVE", seconds, curve: OUT });

// ---- frames: a copy of a D6 screen (`from`), or a chat frame in strings.json
const flows = {
  "1 Connect": {
    frames: { "Web / Create account": "103:326", "Web / Set up your shop": "104:219", "Web / Set up your shop, filled in": "104:219", "Web / Connect, code waiting": "104:472", "Connect / Code typed": 0, "Connect / Question": 0, "Connect / Connected": 0, "Web / Connect, connected": "104:615", "Connect / Declined": 0, "Connect / Code didn’t work": 0, "Connect / Unknown number": 0 },
    starts: ["Web / Create account", "Connect / Code didn’t work", "Connect / Unknown number"],
  },
  "2 Statement": {
    frames: { "Statement / Sent": 0, "Statement / Summary": 0, "Statement / Doesn’t add up": 0, "Statement / Locked": 0, "Statement / Password sent": 0 },
    starts: ["Statement / Sent", "Statement / Doesn’t add up", "Statement / Locked"],
  },
  "3 One question": {
    frames: { "Question / Asked": 0, "Question / Yes": 0, "Question / Old button": 0, "Question / Not mine": 0, "Question / Change": 0, "Question / Sale": 0, "Question / Loan": 0, "Question / My own money": 0, "Question / Rule offer": 0, "Question / Rule yes": 0, "Question / Rule no": 0 },
    starts: ["Question / Asked", "Question / Rule offer"],
  },
  "4 Monday": {
    frames: { "Monday / Weekly message": 0, "Monday / Question 1": 0, "Monday / Question 2": 0, "Monday / Question 3": 0, "Monday / All answered": 0, "Monday / Costs more than sales": 0, "Monday / Nothing waiting": 0, "Monday / Stopped": 0 },
    starts: ["Monday / Weekly message", "Monday / Costs more than sales", "Monday / Nothing waiting"],
  },
  "5 Payment": {
    frames: { "Payment / Free time ends": 0, "Web / Billing, free time": "124:1363", "Payment / Late": 0, "Web / Billing, payment late": "124:1647", "Web / Billing, checking the payment": "124:1569", "Payment / Received": 0 },
    starts: ["Payment / Free time ends", "Payment / Late"],
  },
  "6 A number opens its proof": {
    frames: { "Proof / List": "91:3429", "Proof / Opening": "91:3429", "Proof / Open": "91:3429", "Proof, reduced motion / List": "91:3429", "Proof, reduced motion / Open": "91:3429" },
    starts: ["Proof / List", "Proof, reduced motion / List"],
  },
};

// ---- links: [from, on, to, transition]
const L = (from, on, to, transition = NOW) => ({ from, on, to, transition });
const ROW = "layer:Transaction row · t43", CLOSE = "layer:Close";
const links = [
  L("Web / Create account", "layer:Continue with Google", "Web / Set up your shop"),
  L("Web / Create account", "layer:Create your account", "Web / Set up your shop"),
  L("Web / Set up your shop", "layer:Line · account.setup.agree", "Web / Set up your shop, filled in"),
  L("Web / Set up your shop, filled in", "layer:Line · account.setup.agree", "Web / Set up your shop"),
  L("Web / Set up your shop, filled in", "layer:Set up my shop", "Web / Connect, code waiting"),
  L("Web / Connect, code waiting", "layer:Open WhatsApp", "Connect / Code typed"),
  L("Connect / Code typed", "box", "Connect / Question"),
  L("Connect / Code typed", "back", "Web / Connect, code waiting"),
  L("Connect / Question", "button:Yes, connect", "Connect / Connected"),
  L("Connect / Question", "button:No", "Connect / Declined"),
  L("Connect / Connected", "box", "Statement / Sent"),
  L("Connect / Connected", "back", "Web / Connect, connected"),
  L("Web / Connect, connected", "layer:Open WhatsApp", "Connect / Connected"),
  L("Connect / Declined", "back", "Web / Connect, code waiting"),
  L("Connect / Code didn’t work", "back", "Web / Connect, code waiting"),
  L("Connect / Unknown number", "message", "Web / Create account"),
  L("Statement / Sent", "after:0.8", "Statement / Summary"),
  L("Statement / Summary", "after:1", "Question / Asked"),
  L("Statement / Locked", "box", "Statement / Password sent"),
  L("Statement / Password sent", "after:0.8", "Statement / Summary"),
  L("Question / Asked", "button:Yes", "Question / Yes"),
  L("Question / Asked", "button:No, change", "Question / Change"),
  L("Question / Asked", "button:Not mine", "Question / Not mine"),
  L("Question / Yes", "button:No, change", "Question / Old button"),
  L("Question / Change", "button:Sale", "Question / Sale"),
  L("Question / Change", "button:Loan", "Question / Loan"),
  L("Question / Change", "button:My own money", "Question / My own money"),
  L("Question / Rule offer", "button:Yes", "Question / Rule yes"),
  L("Question / Rule offer", "button:No", "Question / Rule no"),
  L("Monday / Weekly message", "button:Answer now", "Monday / Question 1"),
  L("Monday / Question 1", "button:Yes", "Monday / Question 2"),
  L("Monday / Question 2", "button:Yes", "Monday / Question 3"),
  L("Monday / Question 3", "button:Yes", "Monday / All answered"),
  L("Monday / Nothing waiting", "box", "Monday / Stopped"),
  L("Payment / Free time ends", "button:Open billing", "Web / Billing, free time"),
  L("Payment / Late", "button:Open billing", "Web / Billing, payment late"),
  L("Web / Billing, free time", "layer:Pay for Kitabo", "Web / Billing, checking the payment"),
  L("Web / Billing, payment late", "layer:Pay for Kitabo", "Web / Billing, checking the payment"),
  L("Web / Billing, checking the payment", "layer:Check again", "Payment / Received"),
  L("Proof / List", ROW, "Proof / Opening", move(M.open, MOVE)),
  L("Proof / Opening", "after:0.001", "Proof / Open", move(M.state, OUT)),
  L("Proof / Open", CLOSE, "Proof / List", move(M.close, OUT)),
  L("Proof, reduced motion / List", ROW, "Proof, reduced motion / Open", fade(M.state)),
  L("Proof, reduced motion / Open", CLOSE, "Proof, reduced motion / List", fade(M.state)),
];

// ---- where a flow stops, and reply buttons that do nothing. Each is written beside its flow in Figma.
const ends = {
  "Statement / Doesn’t add up": "The flow stops here. The owner sends the original PDF, and Kitabo asks about no payment in this one.",
  "Question / Old button": "Tapping a button on an answered question changes nothing.",
  "Question / Not mine": "", "Question / Sale": "", "Question / Loan": "", "Question / My own money": "", "Question / Rule yes": "", "Question / Rule no": "",
  "Monday / All answered": "", "Monday / Stopped": "", "Payment / Received": "",
};
const idle = {
  "Monday / Question 1": ["No, change", "Not mine"], "Monday / Question 2": ["No, change", "Not mine"], "Monday / Question 3": ["No, change", "Not mine"],
  "Monday / Costs more than sales": ["Answer now"], "Monday / Nothing waiting": ["Answer now"],
};

const notes = {
  "1 Connect": [
    "Start at Create account. Three frames have a ▷ start: Create account, Code didn’t work, and Unknown number.",
    "To send a message, tap the message box at the bottom of the chat. The back arrow returns to the web page.",
    "“Check your email” is skipped here; it is drawn on page 11 Account. Ticking the box also fills in the shop name and MTN, so nothing has to be typed.",
    "The code is refused with the same words whether it is old, used or mistyped.",
  ],
  "2 Statement": [
    "Three starts: Sent, Doesn’t add up, and Locked. After Summary, flow 3 begins by itself.",
    "The waits are shortened to under 2 seconds. The real reply takes about 34 to 40 seconds, and Kitabo sends nothing while it reads.",
    "Doesn’t add up stops there. The owner sends the original PDF again, and Kitabo asks no questions about the one it put aside. The last line, “27 payments need your answer”, is what the bot says today and is wrong: see change 1 in copy-review.md.",
    "The password is a made-up example.",
  ],
  "3 One question": [
    "Two starts: Asked, and Rule offer. Every button on the newest question works.",
    "On Yes, tap “No, change” on the answered question to see what an old button does. The other old buttons do nothing here.",
    "Kitabo offers a rule after the same answer twice for the same customer or supplier.",
  ],
  "4 Monday": [
    "Three starts: Weekly message, Costs more than sales, and Nothing waiting. This shop is busier than the one in flows 1 to 3.",
    "Only “Answer now” and “Yes” work, and “Answer now” works only on Weekly message. “No, change” and “Not mine” are shown in full in flow 3.",
    "On Nothing waiting, tap the message box to send STOP. The totals there include the three answers.",
    "The weekly message goes to owners only, because it shows profit. It is one fixed template with one button, so only the values change from week to week. When nothing is waiting, “Answer now” gets a short reply (B24).",
  ],
  "5 Payment": [
    "Two starts: Free time ends, and Late.",
    "The price and the mobile money approval come after “Pay for Kitabo”. They aren’t drawn, because the price isn’t decided (Q12).",
    "When each reminder is sent isn’t decided either (Q18). Monday at 09:00 is only an example.",
    "Received shows the newest message only, because both reminders lead to it.",
    "The checking page is drawn for a shop still in its free time. After Late, its line “Kitabo is still free until 10 Jan 2027” must change (F14).",
  ],
  "6 A number opens its proof": [
    "Two starts: List, and the reduced motion List. Tap Nile Wholesalers, then the Close button.",
    "Opening takes 320 ms, then the band wipes across the matching line in 200 ms. Closing takes 220 ms. With reduced motion it is a 200 ms cross-fade, and the band is already there.",
    "Figma allows one curve per step, so the sheet follows the amount’s curve here. In the app the sheet uses ease/out (DESIGN.md, Motion).",
  ],
};

// ---- checks
const faults = [], fail = (m) => faults.push(m);
const all = Object.values(flows).flatMap((f) => Object.keys(f.frames));
if (new Set(all).size !== all.length) fail("a frame name is used twice");
if (all.length !== 46) fail(`${all.length} frames, not 46`);
for (const [flow, f] of Object.entries(flows)) for (const [name, from] of Object.entries(f.frames)) if (!from && !chats[name]) fail(`${flow}: no texts for ${name}`);
for (const name of Object.keys(chats)) if (!all.includes(name)) fail(`${name} is in no flow`);
const keys = new Set();
for (const l of links) {
  for (const k of ["from", "to"]) if (!all.includes(l[k])) fail(`link to an unknown frame: ${l[k]}`);
  if (l.from === l.to) fail(`${l.from} links to itself`);
  const key = l.from + "|" + l.on; if (keys.has(key)) fail(`two links on ${key}`); keys.add(key);
  const chat = chats[l.from], last = chat?.items.filter((i) => i.buttons).at(-1);
  if (l.on.startsWith("button:") && !last?.buttons.includes(l.on.slice(7))) fail(`${l.from} has no button ${l.on.slice(7)}`);
  if (["box", "back", "message"].includes(l.on) && !chat) fail(`${l.from} isn't a chat`);
  // The reply shown must be the reply to what was tapped: the owner's newest words equal the button.
  if (l.on.startsWith("button:") && chats[l.to]) { const said = chats[l.to].items.filter((i) => i.from === "Owner").at(-1)?.text; if (said !== l.on.slice(7)) fail(`${l.from}: "${l.on.slice(7)}" leads to a chat where the owner said "${said}"`); }
}
for (const name of all) {
  if (!links.some((l) => l.from === name) && !(name in ends) && !idle[name]) fail(`dead end without a note: ${name}`);
  if (name in ends && links.some((l) => l.from === name)) fail(`${name} is an end but has a link`);
  const items = chats[name]?.items ?? [], newest = items.at(-1)?.buttons ?? [];
  for (const b of newest) if (!keys.has(`${name}|button:${b}`) && !idle[name]?.includes(b)) fail(`${name}: "${b}" does nothing and no note says so`);
}
const seen = new Set(), go = (n) => { if (seen.has(n)) return; seen.add(n); links.filter((l) => l.from === n).forEach((l) => go(l.to)); };
Object.values(flows).flatMap((f) => f.starts).forEach(go);
for (const name of all) if (!seen.has(name)) fail(`can't be reached: ${name}`);
const wait = ["Statement / Sent", "Statement / Summary"].reduce((s, n) => s + Number(links.find((l) => l.from === n).on.slice(6)), 0);
if (wait >= 2) fail(`the waits add up to ${wait} s`);

if (faults.length) { console.error(faults.join("\n")); process.exit(1); }
writeFileSync(new URL("./links.json", import.meta.url), JSON.stringify({ _note: "Generated by check-links.mjs. Don't edit.", flows, links, ends, idle, notes }, null, 1) + "\n");
console.log(`OK: ${Object.keys(flows).length} flows, ${all.length} frames, ${links.length} links, ${Object.values(flows).flatMap((f) => f.starts).length} starts, ${Object.keys(ends).length} ends`);
