import { defineConfig } from "@playwright/test";
import { BACKEND, BACKEND_PORT, WEB_ENV } from "./apps/web/e2e/env.ts";

// Browser tests for apps/web, on a production build. Run them with `pnpm test:web`, which builds first.
// They drive the installed Google Chrome, here and on the CI runner, so nothing is downloaded (V233).
const server = (port: number, env: Record<string, string>) => ({
  command: `node e2e/serve.mjs ${port}`,
  cwd: "apps/web",
  url: `http://localhost:${port}/`, // a page, not only the port: a cold server's first answer is slow
  env: { ...WEB_ENV, ...env },
  timeout: 60_000,
});

export default defineConfig({
  testDir: "apps/web/e2e",
  outputDir: "test-results",
  forbidOnly: !!process.env.CI,
  fullyParallel: true,
  reporter: "list",
  timeout: 20_000,
  use: { baseURL: "http://localhost:3100", channel: "chrome" },
  webServer: [
    { command: `node e2e/backend.ts ${BACKEND_PORT}`, cwd: "apps/web", url: `${BACKEND}/health` },
    server(3100, { KITABO_PREVIEW: "1" }),
    server(3101, { KITABO_PREVIEW: "" }), // as shop owners get it
  ],
});
