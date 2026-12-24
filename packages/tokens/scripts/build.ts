import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Snapshot, toCss, toTs } from "./generate.ts";

const root = join(import.meta.dirname, "..");
const snapshot = JSON.parse(readFileSync(join(root, "figma.json"), "utf8")) as Snapshot;
writeFileSync(join(root, "src", "tokens.css"), toCss(snapshot));
writeFileSync(join(root, "src", "index.ts"), toTs(snapshot));
