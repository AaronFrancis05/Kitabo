import "server-only";
import { loadWebEnv, type WebEnv } from "../env.ts";

let env: WebEnv | undefined;

/** Read when the server runs, not when it is built, so one build works against any backend. */
export const webEnv = (): WebEnv => (env ??= loadWebEnv(process.env));
