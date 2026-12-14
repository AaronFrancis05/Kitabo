#!/usr/bin/env node
// SEC-44: every `uses:` in GitHub workflows names a full 40-character commit SHA,
// so a moved tag can't change what CI runs. Local actions (./) are allowed, and
// docker:// images must be pinned by sha256 digest.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const USES = /^\s*-?\s*uses:\s*["']?([^"'\s#]+)["']?/;

/**
 * @param {string} text
 * @returns {{ line: number, ref: string }[]}
 */
export function findUnpinned(text) {
  /** @type {{ line: number, ref: string }[]} */
  const out = [];
  text.split("\n").forEach((line, i) => {
    const ref = USES.exec(line)?.[1];
    if (!ref || ref.startsWith("./")) return;
    const ok = ref.startsWith("docker://") ? /@sha256:[0-9a-f]{64}$/.test(ref) : /^[^@\s]+@[0-9a-f]{40}$/.test(ref);
    if (!ok) out.push({ line: i + 1, ref });
  });
  return out;
}

export function workflowFiles(root = ".") {
  const dir = join(root, ".github", "workflows");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => join(dir, f));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const files = workflowFiles();
  let bad = 0;
  for (const file of files) {
    for (const { line, ref } of findUnpinned(readFileSync(file, "utf8"))) {
      console.error(`${file}:${line}: not pinned to a full commit SHA: ${ref}`);
      bad++;
    }
  }
  if (bad > 0) process.exit(1);
  console.log(`SEC-44 check: ${files.length} workflow file(s), every action pinned to a full SHA`);
}
