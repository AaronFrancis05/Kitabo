// Bundles the Vercel entry into bundle/vercel.js (ADR-0002, V64). Vercel's Hono builder
// compiles only this app's own .ts files, so a runtime import of a workspace package
// (which ships .ts source) crashes with ERR_MODULE_NOT_FOUND. esbuild inlines the
// workspace packages and leaves every third-party dependency external, so Vercel still
// installs and traces those as usual. Docker and local runs don't use this file.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const external = Object.entries(pkg.dependencies ?? {})
  .filter(([, version]) => !String(version).startsWith("workspace:"))
  .map(([name]) => name); // esbuild also treats "name/sub/path" as external

await build({
  entryPoints: [fileURLToPath(new URL("../src/entry/vercel.ts", import.meta.url))],
  outfile: fileURLToPath(new URL("../bundle/vercel.js", import.meta.url)),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external,
  sourcemap: false,
  legalComments: "none",
  logLevel: "warning",
});
