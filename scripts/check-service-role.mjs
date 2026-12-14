#!/usr/bin/env node
// SEC-24 / invariant 2: the Supabase service-role key may be named only under
// apps/api/src/system/**. Lint blocks imports of system code; this catches the
// key's name being read anywhere else (process.env, config, scripts, CI files).
// Names are built from pieces so this file does not trip its own check.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const KEY_NEEDLE = ["SUPABASE", "SERVICE", "ROLE", "KEY"].join("_");
const NEEDLES = [KEY_NEEDLE, ["service", "role"].join("_")];

/**
 * Database SQL under supabase/ must name the Postgres role (grants, revokes, test helpers),
 * so there only the key's name counts (B03; user's choice, session 13).
 * @param {string} path
 */
function needlesFor(path) {
  return path.startsWith("supabase/") && /\.(sql|psql)$/.test(path) ? [KEY_NEEDLE] : NEEDLES;
}

/**
 * Paths where the name may appear: privileged code, documentation, the env template.
 * @param {string} path
 */
export function isAllowed(path) {
  return (
    path.startsWith("apps/api/src/system/") ||
    path.startsWith("docs/") ||
    path.endsWith(".md") ||
    path === ".env.example"
  );
}

/**
 * @param {{ path: string, text: string }[]} files
 * @returns {string[]}
 */
export function findViolations(files) {
  /** @type {string[]} */
  const out = [];
  for (const { path, text } of files) {
    if (isAllowed(path)) continue;
    const needles = needlesFor(path);
    text.split("\n").forEach((line, i) => {
      if (needles.some((n) => line.includes(n))) out.push(`${path}:${i + 1}`);
    });
  }
  return out;
}

function repoFiles() {
  // Tracked plus untracked-but-not-ignored, so the check also works before a commit.
  const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" });
  return out.split("\0").filter(Boolean);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  /** @type {{ path: string, text: string }[]} */
  const files = [];
  for (const path of repoFiles()) {
    let text;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      continue; // deleted in the working tree
    }
    if (!text.includes("\0")) files.push({ path, text }); // skip binaries
  }
  const violations = findViolations(files);
  if (violations.length > 0) {
    console.error("SEC-24: the service-role key is named outside apps/api/src/system/**:");
    for (const v of violations) console.error(`  ${v}`);
    process.exit(1);
  }
  console.log(`SEC-24 check: ${files.length} files, no service-role key outside apps/api/src/system/**`);
}
