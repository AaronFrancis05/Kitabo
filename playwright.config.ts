import { defineConfig } from "@playwright/test";

// Browser tests for apps/web, on a production build. Run them with `pnpm test:web`, which builds first.
// They drive the installed Google Chrome, here and on the CI runner, so nothing is downloaded (V233).
export const API_URL = "https://api.example.invalid";
const next = "node node_modules/next/dist/bin/next start";
const server = (port: number, env: Record<string, string>) => ({
  command: `${next} -p ${port}`,
  cwd: "apps/web",
  url: `http://localhost:${port}/`, // a page, not only the port: a cold server's first answer is slow
  env: { NEXT_PUBLIC_API_URL: API_URL, NEXT_TELEMETRY_DISABLED: "1", ...env },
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
    server(3100, { KITABO_PREVIEW: "1" }),
    server(3101, { KITABO_PREVIEW: "" }), // as shop owners get it
  ],
});
