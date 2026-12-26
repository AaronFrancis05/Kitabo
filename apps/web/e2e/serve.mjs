// Runs `next start` and keeps all it prints in .next/e2e-<port>.log, where a test looks for tokens (SEC-14).
import { spawn } from "node:child_process";
import { openSync } from "node:fs";
import { join } from "node:path";

const web = join(import.meta.dirname, "..");
const port = process.argv[2] ?? "";
const log = openSync(join(web, ".next", `e2e-${port}.log`), "w");
const next = spawn(process.execPath, [join(web, "node_modules", "next", "dist", "bin", "next"), "start", "-p", port], { cwd: web, stdio: ["ignore", log, log] });
next.on("exit", (code) => process.exit(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => next.kill());
