import { defineConfig } from "@playwright/test";

/** Where the stand-in for Supabase Auth and the API runs (apps/web/e2e/backend.ts). */
const BACKEND_PORT = 3190;
export const BACKEND = `http://localhost:${BACKEND_PORT}`;

/** What the web app is built and run with for its browser tests. No real address, and no real key. */
export const WEB_ENV = {
  NEXT_PUBLIC_API_URL: BACKEND,
  NEXT_PUBLIC_SUPABASE_URL: BACKEND,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_stand_in",
  NEXT_TELEMETRY_DISABLED: "1",
};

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
