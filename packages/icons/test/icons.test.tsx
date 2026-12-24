import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { componentName, type Manifest, SIZES, toTsx } from "../scripts/generate.ts";
import * as icons from "../src/index.ts";

const root = join(import.meta.dirname, "..");
const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8").replaceAll("\r\n", "\n");
const manifest = JSON.parse(read("figma.json")) as Manifest;
const all = manifest.frames.flatMap((f) => f.icons);
const svg = (name: string, size: number) => read("svg", `${name}-${size}.svg`);

describe("the exported drawings", () => {
  it("are the 54 icons in 3 sizes that Figma has, and nothing else", () => {
    expect(all).toHaveLength(54);
    expect(readdirSync(join(root, "svg")).sort()).toEqual(all.flatMap((i) => SIZES.map((s) => `${i.name}-${s}.svg`)).sort());
  });

  const drawings = all.flatMap((i) => SIZES.map((size) => ({ name: i.name, size, shapes: i.drawings[size].shapes })));

  it.each(drawings)("$name $size: every shape is there, 1.5 round strokes, no colour of its own", ({ name, size, shapes }) => {
    const s = svg(name, size);
    const tags = s.match(/<(path|circle)\b[^>]*>/g) ?? [];
    expect(tags).toHaveLength(shapes);
    expect(s).toContain(`viewBox="0 0 ${size} ${size}"`);
    expect(s).not.toMatch(/#[0-9a-f]{3,8}|<rect|<image|transform|NaN|undefined/i);
    for (const t of tags) {
      if (t.includes(" stroke=")) expect(t).toMatch(/ stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/);
      else expect(t).toContain(` fill="currentColor"`);
    }
  });

  it.each(drawings)("$name $size: stays inside its own square", ({ name, size }) => {
    // Endpoints and control points; a drawing moved by the wrong offset lands far outside.
    for (const [, d = ""] of svg(name, size).matchAll(/ d="([^"]+)"/g)) {
      for (const n of d.match(/-?\d*\.?\d+/g) ?? []) {
        expect(Number(n)).toBeGreaterThanOrEqual(0);
        expect(Number(n)).toBeLessThanOrEqual(size);
      }
    }
  });
});

describe("the components", () => {
  it("are up to date with svg/ (run the build script if not)", () => {
    expect(read("src", "icons.tsx")).toBe(toTsx(all.map((i) => i.name), svg));
  });

  it("export one component per icon", () => {
    expect(Object.keys(icons).sort()).toEqual(all.map((i) => componentName(i.name)).sort());
  });

  it("draw the size that was asked for, take the text colour and stay hidden from screen readers", () => {
    const html = renderToStaticMarkup(createElement(icons.EyeSlashIcon, { size: 16, className: "x" }));
    expect(html).toContain(`viewBox="0 0 16 16"`);
    expect(html).toContain(`stroke="currentColor"`);
    expect(html).toContain(`aria-hidden="true"`);
    expect(html).toContain(`class="x"`);
    expect(html.match(/<path/g)).toHaveLength(3); // the 16 px drawing has 3 shapes, the 24 px one has 5
    expect(renderToStaticMarkup(createElement(icons.EyeSlashIcon, {})).match(/<path/g)).toHaveLength(5);
  });
});
