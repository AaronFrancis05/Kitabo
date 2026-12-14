import { createApp, type AppDeps } from "../src/app.ts";
import { loadEnv, type ApiEnv } from "../src/env.ts";
import { createLogger } from "../src/log.ts";
import type { Runtime } from "../src/runtime.ts";

export const testRuntime: Runtime = {
  waitUntil: (p) => void p.catch(() => {}),
  deadline: () => null,
};

/** A complete, valid env with placeholder values. No real key ever appears in tests. */
export const TEST_ENV_SOURCE = {
  KITABO_ENV: "test",
  SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_placeholder",
  WEB_ORIGIN: "https://app.kitabo.test",
  RATE_LIMIT_KEY_SECRET: "test-only-rate-limit-secret-0123456789abcdef",
} as const;

export function testEnv(overrides: Record<string, string | undefined> = {}): ApiEnv {
  return loadEnv({ ...TEST_ENV_SOURCE, ...overrides });
}

/** Log lines captured in memory, parsed. */
export function memoryLog() {
  const lines: string[] = [];
  const log = createLogger({ sink: (l) => lines.push(l), now: () => new Date("2026-12-14T09:00:00.000Z") });
  return { log, lines, parsed: () => lines.map((l) => JSON.parse(l) as Record<string, unknown>) };
}

/** A key source that fails the test if any route without auth asks for a key. */
const noJwks: AppDeps["jwks"] = async () => {
  throw new Error("this test did not inject a JWKS");
};

/** A database that fails the test if touched without being injected. */
const noDb: AppDeps["userDb"] = () => {
  throw new Error("this test did not inject a UserDb");
};

/** createApp with test defaults; override any dep. */
export function testApp(deps: Partial<AppDeps> = {}) {
  return createApp({ env: testEnv(), runtime: testRuntime, log: memoryLog().log, jwks: noJwks, userDb: noDb, ...deps });
}
