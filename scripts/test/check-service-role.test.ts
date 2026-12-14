import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findViolations } from "../check-service-role.mjs";

const KEY = ["SUPABASE", "SERVICE", "ROLE", "KEY"].join("_");
const ROLE = ["service", "role"].join("_");

describe("check-service-role (SEC-24)", () => {
  it("flags the key outside system/**", () => {
    const files = [
      { path: "apps/api/src/routes/webhook.ts", text: `const k = process.env.${KEY};` },
      { path: "apps/web/src/env.ts", text: `\nrole: "${ROLE}"` },
    ];
    expect(findViolations(files)).toEqual(["apps/api/src/routes/webhook.ts:1", "apps/web/src/env.ts:2"]);
  });

  it("allows system/**, docs, markdown and .env.example", () => {
    const text = `${KEY}=`;
    const files = ["apps/api/src/system/supabase-admin.ts", "docs/adr/0004.md", "plans/B06.md", ".env.example"].map((path) => ({ path, text }));
    expect(findViolations(files)).toEqual([]);
  });

  it("passes on this repo", () => {
    const root = join(import.meta.dirname, "..", "..");
    const out = execFileSync("node", ["scripts/check-service-role.mjs"], { cwd: root, encoding: "utf8" });
    expect(out).toMatch(/no service-role key outside/);
  });
});
