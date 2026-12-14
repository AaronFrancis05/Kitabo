// Vercel's Hono preset finds its entry by file name (root app|index|server.ts before src/*)
// and expects a file that imports hono with the app as default export. This shim points it
// at the esbuild bundle of src/entry/vercel.ts (the `build` script, run by vercel.json's
// buildCommand), which inlines the workspace packages Vercel can't run as .ts (V64).
// src/app.ts stays platform-free (ADR-0002).
import type { Hono } from "hono";
import type { AppEnv } from "./src/context.ts";
import app from "./bundle/vercel.js";

export default app satisfies Hono<AppEnv>;
