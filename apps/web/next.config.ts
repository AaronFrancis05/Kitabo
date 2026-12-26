import type { NextConfig } from "next";
import { loadWebEnv } from "./src/env.ts";
import { SECURITY_HEADERS } from "./src/headers.ts";

// Fails `next build` and `next start` when the env is invalid (SEC-47).
loadWebEnv(process.env);

const config: NextConfig = {
  // Workspace packages ship TypeScript source, not built JS.
  transpilePackages: ["@kitabo/contracts", "@kitabo/domain", "@kitabo/icons", "@kitabo/tokens"],
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: SECURITY_HEADERS }],
  // Next 16 writes apps/web/AGENTS.md on `next dev` by default. Instructions live in CLAUDE.md
  // and .claude/rules (ADR-0014); the bundled docs are in node_modules/next/dist/docs (Q25, V48).
  agentRules: false,
  experimental: { agentUpgrade: false, agentFeedback: false },
};

export default config;
