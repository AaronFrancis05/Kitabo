import type { Runtime } from "../src/runtime.ts";

export const testRuntime: Runtime = {
  waitUntil: (p) => void p.catch(() => {}),
  deadline: () => null,
};
