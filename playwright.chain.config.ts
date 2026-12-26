import { defineConfig } from "@playwright/test";

/** Ports of their own, so this can run beside `pnpm test:web`. */
export const CHAIN = { api: "http://localhost:3290", web: "http://localhost:3200" };
export const API_LOG = "test-results-chain/api.log";

// One test of the whole chain: browser → web server → API → local Supabase, with real emails in Mailpit.
// Run it with `pnpm test:chain`, which finds the stack's address and public key and builds the web app.
const auth = { url: process.env.CHAIN_AUTH_URL ?? "", key: process.env.CHAIN_AUTH_KEY ?? "" };

export default defineConfig({
  testDir: "apps/web/chain",
  outputDir: "test-results-chain/out",
  forbidOnly: !!process.env.CI,
  reporter: "list",
  timeout: 90_000,
  workers: 1,
  use: { baseURL: CHAIN.web, channel: "chrome", trace: "off" },
  expect: { timeout: 10_000 },
  webServer: [
    { command: `node apps/api/test/system/chain/server.ts 3290 ${CHAIN.web} ${API_LOG}`, url: `${CHAIN.api}/health`, timeout: 60_000 },
    {
      command: "node e2e/serve.mjs 3200",
      cwd: "apps/web",
      url: `${CHAIN.web}/signin`,
      timeout: 60_000,
      env: { NEXT_PUBLIC_API_URL: CHAIN.api, NEXT_PUBLIC_SUPABASE_URL: auth.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: auth.key, NEXT_TELEMETRY_DISABLED: "1" },
    },
  ],
});
