import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checksum, resolve, type Snapshot, toCss, toTs } from "../scripts/generate.ts";

const root = join(import.meta.dirname, "..");
const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8").replaceAll("\r\n", "\n");
const snapshot = JSON.parse(read("figma.json")) as Snapshot;

function color(name: string): string {
  const v = snapshot.variables.Color?.[name];
  if (v === undefined) throw new Error(`no colour ${name}`);
  return String(resolve(snapshot, v));
}

/** WCAG 2.2 contrast ratio of two opaque colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r = 0, g = 0, bl = 0] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi = 0, lo = 0] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("the Figma snapshot", () => {
  it("holds every variable, text style and elevation that was read", () => {
    expect(Object.values(snapshot.variables).map((g) => Object.keys(g).length)).toEqual([23, 34, 13, 19, 29, 7]);
    expect(Object.keys(snapshot.textStyles)).toHaveLength(14);
    expect(Object.keys(snapshot.elevations)).toHaveLength(3);
  });

  it("matches the checksum computed inside Figma", () => {
    expect(checksum(snapshot)).toBe(snapshot.source.checksum);
  });

  it("gives each text style the size and line height of its variables", () => {
    for (const [name, t] of Object.entries(snapshot.textStyles)) {
      const v = snapshot.variables.Typography ?? {};
      expect([name, v[`type/${name.toLowerCase()}/size`], v[`type/${name.toLowerCase()}/line-height`]]).toEqual([name, t.size, t.lineHeight]);
    }
  });
});

describe("generated files", () => {
  it("are up to date with figma.json (run the build script if not)", () => {
    expect(read("src", "tokens.css")).toBe(toCss(snapshot));
    expect(read("src", "index.ts")).toBe(toTs(snapshot));
  });

  it("don't expose primitives", () => {
    expect(toCss(snapshot)).not.toMatch(/--prim-|stone|charcoal|sage/);
  });

  it("switch on tabular figures in the four Money classes only", () => {
    const tabular = toCss(snapshot).match(/\.type-[\w-]+ \{[^}]*tabular-nums[^}]*\}/g) ?? [];
    expect(tabular.map((c) => c.split(" ")[0])).toEqual([".type-money-xl", ".type-money-l", ".type-money-m", ".type-money-s"]);
  });

  it("agree with the values copied into DESIGN.md", () => {
    const design = readFileSync(join(root, "..", "..", "DESIGN.md"), "utf8");
    const copied = [...(/^colors:\r?\n((?: {2}.+\r?\n)+)/m.exec(design)?.[1] ?? "").matchAll(/^ {2}([\w-]+): "(#[0-9A-F]{6})"/gm)];
    expect(copied.length).toBeGreaterThan(20);
    const byCssName = new Map(Object.keys(snapshot.variables.Color ?? {}).map((n) => [n.replaceAll("/", "-"), color(n)]));
    for (const [, name = "", value] of copied) expect([name, byCssName.get(name)]).toEqual([name, value]);
  });
});

describe("contrast (WCAG AA, 4.5:1 for text)", () => {
  const surfaces = ["bg/page", "bg/landing", "bg/card", "bg/tile", "bg/row-hover"];
  const pairs: [string, string][] = [
    ...surfaces.flatMap((bg): [string, string][] => [["text/primary", bg], ["text/secondary", bg]]),
    ["text/primary", "bg/field"], // only text/primary is allowed on the band (DESIGN.md)
    ["text/on-inverse", "bg/inverse"],
    ["action/on-primary", "action/primary"],
    ["action/on-primary", "action/primary-hover"],
    ["action/on-primary", "action/primary-pressed"],
    ["action/disabled-fg", "action/disabled-bg"],
    ...["review", "error", "offline", "match"].flatMap((s): [string, string][] => [
      [`state/${s}/fg`, `state/${s}/bg`],
      [`state/${s}/fg`, "bg/page"],
      [`state/${s}/fg`, "bg/card"],
    ]),
  ];
  it.each(pairs)("%s on %s", (fg, bg) => {
    expect(contrast(color(fg), color(bg))).toBeGreaterThanOrEqual(4.5);
  });
});
