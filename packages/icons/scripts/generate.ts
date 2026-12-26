// Turns svg/<name>-<size>.svg into React components. Pure: build.ts writes the file, and the drift
// test compares it (F01 D3).
export const SIZES = [16, 20, 24] as const;
export type Size = (typeof SIZES)[number];
export type Manifest = {
  source: { file: string; page: string; readAt: string };
  frames: { node: string; name: string; icons: { name: string; drawings: Record<Size, { x: number; y: number; shapes: number }> }[] }[];
};

export const componentName = (icon: string) => `${icon.replace(/(^|-)([a-z])/g, (_, _dash: string, c: string) => c.toUpperCase())}Icon`;

/** The stroke settings are the same on every shape, so they sit once on the <svg> (icon.tsx). */
function jsx(svg: string): string {
  const shapes = svg.match(/<(path|circle)\b[^>]*\/>/g) ?? [];
  const out = shapes.map((s) => {
    const geometry = s.replace(/ (fill|stroke|stroke-width|stroke-linecap|stroke-linejoin)="[^"]*"/g, "").replace(/\/>$/, "");
    const paint = `${s.includes(` fill="`) ? ` fill="currentColor"` : ""}${s.includes(` stroke="`) ? "" : ` stroke="none"`}`;
    return `${geometry.trimEnd()}${paint} />`;
  });
  return out.length === 1 ? (out[0] ?? "") : `<>${out.join("")}</>`;
}

export function toTsx(names: string[], readSvg: (name: string, size: Size) => string): string {
  const icons = names.map((n) => {
    const drawings = SIZES.map((s) => `  ${s}: ${jsx(readSvg(n, s))},`).join("\n");
    return `export const ${componentName(n)} = /* @__PURE__ */ icon("${n}", {\n${drawings}\n});`;
  });
  return `// Generated from packages/icons/svg by \`pnpm --filter @kitabo/icons build\`. Do not edit.\nimport { icon } from "./icon.tsx";\n\n${icons.join("\n\n")}\n`;
}
