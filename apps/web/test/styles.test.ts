import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// ESLint reads no CSS, so this holds the web app's stylesheets to the tokens (design.md).
const root = join(import.meta.dirname, "..");
const tokens = readFileSync(join(root, "..", "..", "packages", "tokens", "src", "tokens.css"), "utf8");
const defined = new Set([...tokens.matchAll(/(--[\w-]+):/g)].map((m) => m[1]));
const files = globSync("{app,src}/**/*.css", { cwd: root });
const read = (file: string) => readFileSync(join(root, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
// A part may set a property for the parts inside it, so one defined in any of our stylesheets counts.
const own = new Set(files.flatMap((file) => [...read(file).matchAll(/(--[\w-]+):/g)].map((m) => m[1])));

// Google's own colours and font, which its rules don't let us restyle (V131).
const GOOGLE = join("src", "account", "google-button.module.css");

describe("stylesheets use tokens", () => {
  it("finds the stylesheets", () => expect(files.length).toBeGreaterThanOrEqual(2));

  it.each(files)("%s", (file) => {
    const css = read(file);
    if (file !== GOOGLE) expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|\b(rgb|hsl|oklch)a?\(/i);
    expect(css).not.toMatch(/font-family:(?!\s*var\()|font-size:(?!\s*var\()/);
    expect(css).not.toMatch(/(transition|animation)[\w-]*:[^;]*\b\d*\.?\d+m?s\b/); // times come from --duration-* (ADR-0025)
    const unknown = [...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]).filter((v) => !defined.has(v) && !own.has(v) && !v?.startsWith("--font-"));
    expect(unknown).toEqual([]);
  });
});
