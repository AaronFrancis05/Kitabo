import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Manifest, toTsx } from "./generate.ts";

const root = join(import.meta.dirname, "..");
const manifest = JSON.parse(readFileSync(join(root, "figma.json"), "utf8")) as Manifest;
const names = manifest.frames.flatMap((f) => f.icons.map((i) => i.name));
writeFileSync(join(root, "src", "icons.tsx"), toTsx(names, (n, s) => readFileSync(join(root, "svg", `${n}-${s}.svg`), "utf8")));
