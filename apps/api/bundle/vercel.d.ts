// Types for bundle/vercel.js, which scripts/bundle-vercel.mjs builds from src/entry/vercel.ts.
// The .js is git-ignored and built on Vercel; this file is committed so typecheck needs no build.
import type { Hono } from "hono";
import type { AppEnv } from "../src/context.ts";

declare const app: Hono<AppEnv>;
export default app;
