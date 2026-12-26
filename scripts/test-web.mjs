// `pnpm test:web`: builds apps/web for production, then runs the browser tests against it.
// `--no-build` reuses the last build when only tests changed. Other arguments go to Playwright,
// for example `pnpm test:web --no-build fonts`.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const web = join(root, "apps", "web");
const require = createRequire(import.meta.url);

/** @param {string} script @param {string[]} args @param {string} cwd */
function run(script, args, cwd) {
  const { status } = spawnSync(process.execPath, [script, ...args], {
    cwd,
    stdio: "inherit",
    env: { ...process.env, NEXT_PUBLIC_API_URL: "https://api.example.invalid", NEXT_TELEMETRY_DISABLED: "1" },
  });
  if (status !== 0) process.exit(status ?? 1);
}

const args = process.argv.slice(2);
if (!args.includes("--no-build")) run(join(web, "node_modules", "next", "dist", "bin", "next"), ["build"], web);
run(require.resolve("@playwright/test/cli"), ["test", ...args.filter((a) => a !== "--no-build")], root);
