// Read-only. Run it with the Figma connector's use_figma (load the figma-use skill first) on
// NzSyyzAwgFzot9Ou5fzCCA to see whether figma.json is still current: compare `hash` with
// source.checksum. If it differs, set LIST to true, copy the lines into figma.json, then build.
const LIST = false;
const cols = await figma.variables.getLocalVariableCollectionsAsync();
const vars = await figma.variables.getLocalVariablesAsync();
const colName = new Map(cols.map((c) => [c.id, c.name]));
const byId = new Map(vars.map((v) => [v.id, v]));
const mode = new Map(cols.map((c) => [c.id, c.defaultModeId]));
const hex = (c) =>
  "#" + [c.r, c.g, c.b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("").toUpperCase() +
  (c.a !== undefined && c.a < 1 ? "/" + c.a.toFixed(3) : "");
const lines = [];
for (const v of vars) {
  let x = v.valuesByMode[mode.get(v.variableCollectionId)];
  if (x && x.type === "VARIABLE_ALIAS") {
    const t = byId.get(x.id);
    x = `{${colName.get(t.variableCollectionId)}:${t.name}}`;
  } else if (x && typeof x === "object") x = hex(x);
  lines.push(`${colName.get(v.variableCollectionId)}|${v.name}|${x}`);
}
const W = { Regular: 400, Medium: 500, SemiBold: 600 };
for (const s of await figma.getLocalTextStylesAsync())
  lines.push(`text|${s.name}|${W[s.fontName.style]},${s.fontSize},${s.lineHeight.value},${+s.letterSpacing.value.toFixed(3)}`);
for (const s of await figma.getLocalEffectStylesAsync()) {
  const e = s.effects[0];
  lines.push(`elevation|${s.name}|${e.offset.x},${e.offset.y},${e.radius},${e.spread},${hex(e.color)}`);
}
lines.sort();
let h = 0x811c9dc5;
for (const ch of lines.join("\n")) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
return { count: lines.length, hash: h.toString(16), lines: LIST ? lines : undefined };
