// D7: compares the page in Figma (read-back.json, from read-back.figma.js) with strings.json and links.json.
// Run: node design/d7/check-figma.mjs [file]   (exit 0 = nothing missing, extra or different)
import { readFileSync } from "node:fs";
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const got = read(process.argv[2] ?? "./read-back.json"), { frames } = read("./strings.json"), table = read("./links.json");
const faults = [], fail = (m) => faults.push(m);
const print = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h.toString(36); };
const line = (m) => m.day ? "D:" + m.day : m.buttons ? "B:" + m.buttons.join("|") : m.file ? `O:${m.file}~${m.details}~${m.time}` : `${m.from[0]}:${[m.text, m.footer, m.time].filter(Boolean).join("~")}`;

for (const [flow, f] of Object.entries(table.flows)) {
  const want = Object.keys(f.frames).sort().join("; "), have = (got.flows[flow] ?? []).slice().sort().join("; ");
  if (want !== have) fail(`${flow}: frames differ\n  want ${want}\n  have ${have}`);
}
for (const [name, f] of Object.entries(frames)) {
  const want = print(f.items.map(line).join("\n") + "\n" + (f.box ?? "Message"));
  if (got.chats[name]?.[0] !== want) fail(`${name}: words differ (want ${want}, have ${got.chats[name]?.[0]})`);
}
const flat = (l) => [l.from, l.on, l.to, l.transition.type, l.transition.seconds ?? 0, (l.transition.curve ?? []).join()].join(" | ");
const want = table.links.map(flat), have = got.links.map((l) => l.slice(0, 6).join(" | "));
for (const l of want) if (!have.includes(l)) fail("missing link: " + l);
for (const l of have) if (!want.includes(l)) fail("extra link: " + l);
if (have.length !== new Set(have).size) fail("a link is there twice");
if (got.links.some((l) => l[6] !== 1)) fail("a link does more than one thing");
const starts = Object.values(table.flows).flatMap((f) => f.starts);
if (starts.slice().sort().join() !== got.starts.slice().sort().join()) fail("the starts differ");

// A copied screen says exactly what its original says. The list has no sheet, so it lacks the proof's words.
for (const [name, c] of Object.entries(got.copies)) {
  if (name.endsWith("/ List")) { if (c.added.length && !name.startsWith("Proof /")) fail(`${name}: added ${c.added}`); continue; }
  const gone = name.endsWith("filled in") ? ["For example, Sample Shop"] : [], added = name.endsWith("filled in") ? ["Sample Shop"] : [];
  if (c.gone.join() !== gone.join() || c.added.join() !== added.join()) fail(`${name}: differs from its original, gone [${c.gone}], added [${c.added}]`);
}
// Flow 6: the amount is one layer, says one thing, and stops where the proof shows it.
const p = got.proof, [a, b, c] = ["List", "Opening", "Open"].map((n) => p["Proof / " + n]);
if (new Set([a.words, b.words, c.words]).size !== 1) fail("the moving amount changes on the way");
if (b.amount.join() !== c.amount.join() || a.amount.join() === b.amount.join()) fail("the amount doesn't travel once");
if (a.sheet[1] < 844 || b.sheet[1] !== c.sheet[1] || a.scrim || !b.scrim || !c.scrim) fail("the sheet doesn't rise from below");
if (b.band !== 0 || c.band !== 358) fail(`the band doesn't wipe (${b.band} to ${c.band})`);

if (faults.length) { console.error(faults.join("\n")); process.exit(1); }
console.log(`OK: ${Object.values(got.flows).flat().length} frames, ${Object.keys(frames).length} chats word for word, ${have.length} links equal the table, ${starts.length} starts, ${Object.keys(got.copies).length} copies`);
