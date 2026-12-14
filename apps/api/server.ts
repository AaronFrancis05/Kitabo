// Vercel's Hono preset finds its entry by file name (root app|index|server.ts before src/*)
// and expects a file that imports hono with the app as default export. This shim points it
// at the real Vercel entry, so src/app.ts stays platform-free (ADR-0002).
import type { Hono } from "hono";
import app from "./src/entry/vercel.ts";

export default app satisfies Hono;
