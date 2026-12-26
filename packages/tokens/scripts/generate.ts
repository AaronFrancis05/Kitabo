// Turns the Figma snapshot (figma.json) into the CSS and TypeScript the web app uses.
// Pure: build.ts writes the files, and the drift test compares them (F01 D3).

export type Snapshot = {
  source: { file: string; readAt: string; checksum: string };
  variables: Record<string, Record<string, string | number>>;
  textStyles: Record<string, { weight: number; size: number; lineHeight: number; letterSpacingPercent: number }>;
  elevations: Record<string, { x: number; y: number; blur: number; spread: number; color: string }>;
};

const HEADER = "Generated from packages/tokens/figma.json by `pnpm --filter @kitabo/tokens build`. Do not edit.";
const kebab = (name: string) => name.toLowerCase().replaceAll("/", "-");

function group(s: Snapshot, name: string): Record<string, string | number> {
  const g = s.variables[name];
  if (!g) throw new Error(`figma.json has no "${name}" collection`);
  return g;
}

/** Follows aliases such as {Primitives:stone/100} to a literal value. */
export function resolve(s: Snapshot, value: string | number, seen: string[] = []): string | number {
  const alias = typeof value === "string" ? /^\{([^:]+):(.+)\}$/.exec(value) : null;
  if (!alias) return value;
  const [, collection = "", name = ""] = alias;
  const key = `${collection}:${name}`;
  if (seen.includes(key)) throw new Error(`Alias loop at ${key}`);
  const next = group(s, collection)[name];
  if (next === undefined) throw new Error(`Unknown token ${key}`);
  return resolve(s, next, [...seen, key]);
}

/** "#333231/0.080" → "rgb(51 50 49 / 0.08)"; an opaque colour stays hex. */
function cssColor(value: string | number): string {
  const m = /^#([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})(?:\/([\d.]+))?$/.exec(String(value));
  if (!m) throw new Error(`Bad colour ${value}`);
  const [, r = "", g = "", b = "", alpha] = m;
  if (alpha === undefined) return `#${r}${g}${b}`.toLowerCase();
  return `rgb(${[r, g, b].map((x) => parseInt(x, 16)).join(" ")} / ${Number(alpha)})`;
}

// Text grows with the reader's own text-size setting, so type is in rem (F01 D5).
const rem = (px: number) => `${px / 16}rem`;

export function toCss(s: Snapshot): string {
  const props: string[] = [];
  for (const [name, v] of Object.entries(group(s, "Color"))) props.push(`--color-${kebab(name)}: ${cssColor(resolve(s, v))};`);
  for (const [name, v] of Object.entries(group(s, "Dimension"))) props.push(`--${kebab(name)}: ${v === 0 ? "0" : `${v}px`};`);
  for (const [name, v] of Object.entries(group(s, "Typography"))) {
    if (typeof v === "number") props.push(`--${kebab(name)}: ${rem(v)};`); // the family name comes from next/font
  }
  for (const [name, v] of Object.entries(group(s, "Motion"))) props.push(`--${kebab(name)}: ${typeof v === "number" ? `${v}ms` : v};`);
  for (const [name, e] of Object.entries(s.elevations)) {
    const level = kebab(name);
    const color = group(s, "Color")[`shadow/${level.split("-")[1]}`];
    if (color === undefined || resolve(s, color) !== e.color) throw new Error(`${name} doesn't use its shadow colour`);
    props.push(`--${level}: ${e.x}px ${e.y}px ${e.blur}px ${e.spread}px var(--color-shadow-${level.split("-")[1]});`);
  }

  const classes = Object.entries(s.textStyles).map(([name, t]) => {
    const key = kebab(name);
    const lines = [
      `font-size: var(--type-${key}-size);`,
      `line-height: var(--type-${key}-line-height);`,
      `font-weight: ${t.weight};`,
      `letter-spacing: ${t.letterSpacingPercent === 0 ? "normal" : `${t.letterSpacingPercent / 100}em`};`,
    ];
    if (key.startsWith("money-")) lines.push("font-variant-numeric: tabular-nums;");
    return `  .type-${key} {\n${lines.map((l) => `    ${l}`).join("\n")}\n  }`;
  });

  // In a layer, so a component's own CSS always wins over a type class.
  return `/* ${HEADER} */\n@layer tokens {\n  :root {\n${props.map((p) => `    ${p}`).join("\n")}\n  }\n\n${classes.join("\n\n")}\n}\n`;
}

/** "dashed 1.5" → "1.5px dashed" (the colour is the state's own). */
function cssBorder(value: string): string {
  if (value === "none") return "none";
  const m = /^(solid|dashed) ([\d.]+)$/.exec(value);
  if (!m) throw new Error(`Bad border ${value}`);
  return `${m[2]}px ${m[1]}`;
}

export function toTs(s: Snapshot): string {
  const signals: Record<string, Record<string, string>> = {};
  for (const [name, v] of Object.entries(group(s, "Signal"))) {
    const [, state = "", field = ""] = name.split("/");
    (signals[state] ??= {})[field] = field === "border" ? cssBorder(String(v)) : String(v);
  }
  const durations = Object.fromEntries(
    Object.entries(group(s, "Motion")).filter(([n]) => n.startsWith("duration/")).map(([n, v]) => [n.slice("duration/".length), v]),
  );
  const colors = Object.fromEntries(Object.keys(group(s, "Color")).map((n) => [n, `var(--color-${kebab(n)})`]));
  const typeClasses = Object.fromEntries(Object.keys(s.textStyles).map((n) => [n, `type-${kebab(n)}`]));
  return [
    `// ${HEADER}`,
    "",
    "/** A state is never shown by colour alone: it has a word, an icon and a border (DESIGN.md). */",
    `export const signals = ${JSON.stringify(signals, null, 2)} as const;`,
    "",
    "/** For SVG attributes, where a class can't reach: <rect fill={colors[\"chart/main\"]} />. */",
    `export const colors = ${JSON.stringify(colors, null, 2)} as const;`,
    "",
    "/** Figma text style → class in tokens.css. */",
    `export const typeClasses = ${JSON.stringify(typeClasses, null, 2)} as const;`,
    "",
    "/** Milliseconds, for code that must wait for a CSS animation. */",
    `export const durations = ${JSON.stringify(durations, null, 2)} as const;`,
    "",
  ].join("\n");
}

/** FNV-1a over every value in a fixed order. read.figma.js computes the same one inside Figma. */
export function checksum(s: Snapshot): string {
  const lines: string[] = [];
  for (const [c, g] of Object.entries(s.variables)) for (const [n, v] of Object.entries(g)) lines.push(`${c}|${n}|${v}`);
  for (const [n, t] of Object.entries(s.textStyles)) lines.push(`text|${n}|${t.weight},${t.size},${t.lineHeight},${t.letterSpacingPercent}`);
  for (const [n, e] of Object.entries(s.elevations)) lines.push(`elevation|${n}|${e.x},${e.y},${e.blur},${e.spread},${e.color}`);
  let h = 0x811c9dc5;
  for (const ch of lines.sort().join("\n")) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  return h.toString(16);
}
