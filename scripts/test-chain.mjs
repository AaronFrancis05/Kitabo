// `pnpm test:chain`, after `pnpm db:start`: the whole chain in a real browser (F04 step 11).
// `--no-build` reuses the last build of apps/web, which reads its settings when it starts (F04 D18).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const web = join(root, "apps", "web");
const require = createRequire(import.meta.url);

const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32" });
const status = JSON.parse(out.slice(out.indexOf("{")));
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(status.API_URL ?? "")) throw new Error("this test runs only against a local stack");
// Only what the web app may have: its server never sees the secret key.
const env = { ...process.env, CHAIN_AUTH_URL: status.API_URL, CHAIN_AUTH_KEY: status.PUBLISHABLE_KEY };

/** @param {string} script @param {string[]} args @param {string} cwd @param {NodeJS.ProcessEnv} env */
function run(script, args, cwd, env) {
  const { status } = spawnSync(process.execPath, [script, ...args], { cwd, stdio: "inherit", env });
  if (status !== 0) process.exit(status ?? 1);
}

const args = process.argv.slice(2);
if (!args.includes("--no-build")) {
  run(join(web, "node_modules", "next", "dist", "bin", "next"), ["build"], web, {
    ...env, NEXT_PUBLIC_API_URL: "http://localhost:3290", NEXT_PUBLIC_SUPABASE_URL: env.CHAIN_AUTH_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: env.CHAIN_AUTH_KEY, NEXT_TELEMETRY_DISABLED: "1",
  });
}
mkdirSync(join(root, "test-results-chain"), { recursive: true });
run(require.resolve("@playwright/test/cli"), ["test", "-c", "playwright.chain.config.ts", ...args.filter((a) => a !== "--no-build")], root, env);
