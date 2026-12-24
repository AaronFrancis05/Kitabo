// Splits a whole-frame SVG export into one file per drawing:
//   node scripts/split.ts <frame name> <export.svg>
// Get the export with the Figma connector's download_assets (SVG) on the frame's node (figma.json).
// Figma names every group ("Icon/house" > "Size=16") and writes absolute paths, so a drawing is its
// group moved to 0,0. The page-colour <rect> Figma adds sits outside the groups and is left behind.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Manifest, SIZES } from "./generate.ts";

const root = join(import.meta.dirname, "..");
const [, , frameName, exportPath] = process.argv;
if (!frameName || !exportPath) throw new Error("usage: node scripts/split.ts <frame name> <export.svg>");
const manifest = JSON.parse(readFileSync(join(root, "figma.json"), "utf8")) as Manifest;
const frame = manifest.frames.find((f) => f.name === frameName);
if (!frame) throw new Error(`No frame "${frameName}" in figma.json`);
const svg = readFileSync(exportPath, "utf8");

const round = (n: number) => String(Number(n.toFixed(4)));

/** Moves an absolute path by (-dx, -dy). Figma exports M L H V C Z only; anything else stops the run. */
function movePath(d: string, dx: number, dy: number): string {
  return d.replace(/([A-Za-z])([^A-Za-z]*)/g, (_, cmd: string, args: string) => {
    const n = (args.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
    if (cmd === "Z") return "Z";
    if (cmd === "H") return `H${n.map((x) => round(x - dx)).join(" ")}`;
    if (cmd === "V") return `V${n.map((y) => round(y - dy)).join(" ")}`;
    if (!"MLC".includes(cmd) || n.length % 2) throw new Error(`Unexpected path command ${cmd}${args}`);
    return cmd + n.map((v, i) => round(v - (i % 2 ? dy : dx))).join(" ");
  });
}

const attr = (tag: string, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1];

function shape(tag: string, dx: number, dy: number): string {
  const paint: string[] = [];
  const [stroke, fill] = [attr(tag, "stroke"), attr(tag, "fill")];
  for (const c of [stroke, fill]) if (c && c !== "#333231") throw new Error(`Unexpected colour ${c}`);
  if (attr(tag, "transform")) throw new Error("Unexpected transform");
  if (fill) paint.push(`fill="currentColor"`);
  if (stroke) {
    paint.push(`stroke="currentColor"`);
    for (const a of ["stroke-width", "stroke-linecap", "stroke-linejoin"]) paint.push(`${a}="${attr(tag, a) ?? ""}"`);
  }
  if (tag.startsWith("<path")) return `<path d="${movePath(attr(tag, "d") ?? "", dx, dy)}" ${paint.join(" ")}/>`;
  if (tag.startsWith("<circle"))
    return `<circle cx="${round(Number(attr(tag, "cx")) - dx)}" cy="${round(Number(attr(tag, "cy")) - dy)}" r="${attr(tag, "r")}" ${paint.join(" ")}/>`;
  throw new Error(`Unexpected shape ${tag.slice(0, 40)}`);
}

mkdirSync(join(root, "svg"), { recursive: true });
let written = 0;
const groups = svg.split(/<g id="Icon\//).slice(1);
if (groups.length !== frame.icons.length) throw new Error(`${groups.length} icon groups, figma.json lists ${frame.icons.length}`);
for (const icon of frame.icons) {
  const group = groups.find((g) => g.startsWith(`${icon.name}"`));
  if (!group) throw new Error(`No group for ${icon.name}`);
  for (const size of SIZES) {
    const { x, y, shapes } = icon.drawings[size];
    // Figma keeps ids unique across the export: Size=16, then Size=16_2, Size=16_3…
    const part = group.split(/<g id="Size=/).find((p) => new RegExp(`^${size}(_\\d+)?"`).test(p)) ?? "";
    const tags = part.match(/<(?!\/?g\b|\/)[a-z]+\b[^>]*>/g) ?? [];
    if (tags.length !== shapes) throw new Error(`${icon.name}-${size}: ${tags.length} shapes, Figma has ${shapes}`);
    const body = tags.map((t) => `  ${shape(t, x, y)}`).join("\n");
    writeFileSync(
      join(root, "svg", `${icon.name}-${size}.svg`),
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" fill="none">\n${body}\n</svg>\n`,
    );
    written++;
  }
}
console.log(`${frameName}: ${written} drawings`);
