// `node scripts/lighthouse.mjs /preview/busy`: the median of 3 Lighthouse mobile runs on the last build
// (ADR-0052: 90 or more). Run it with nothing else working on the computer, because it times the page.
// It isn't part of CI, where timings vary too much. Compare scores only at about the same computer speed:
// a laptop on battery is much slower.
// `--signed-in` measures a page of a shop, as the owner the stand-in for Auth and the API makes up.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { BACKEND, WEB_ENV } from "../playwright.config.ts";

const LIGHTHOUSE = "lighthouse@13.9.1";
const RUNS = 3;
const BAR = 90;
const PORT = 3102;
const CHROME_PORT = 9333;

const signedIn = process.argv.includes("--signed-in");
const path = process.argv.slice(2).find((a) => !a.startsWith("--"));
// Git Bash turns "/preview" into a Windows path, hence "preview/busy" is allowed too.
if (!path || /[^\w/-]/.test(path)) {
  console.error("Usage: node scripts/lighthouse.mjs preview/busy");
  process.exit(1);
}
const url = `http://localhost:${PORT}/${path.replace(/^\/+/, "")}`;
const web = join(import.meta.dirname, "..", "apps", "web");
const reports = mkdtempSync(join(tmpdir(), "kitabo-lighthouse-"));

const server = spawn(process.execPath, [join(web, "node_modules", "next", "dist", "bin", "next"), "start", "-p", String(PORT)], {
  cwd: web,
  stdio: "ignore",
  env: { ...process.env, ...WEB_ENV, KITABO_PREVIEW: "1" },
});
const backend = signedIn ? spawn(process.execPath, ["e2e/backend.ts", new URL(BACKEND).port], { cwd: web, stdio: "ignore" }) : undefined;
/** @type {import("@playwright/test").Browser | undefined} */
let chrome;

/** Waits until the page answers, and fails if it never answers with 200. @param {string} cookie */
async function ready(cookie) {
  for (let i = 0; i < 60; i++) {
    const status = await fetch(url, { headers: { cookie }, redirect: "manual" }).then((r) => r.status, () => 0);
    if (status === 200) return;
    if (status) throw new Error(`${url} answered ${status}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${url} never answered. Is there a build? Run: pnpm test:web`);
}

/** Makes an owner with a shop, and signs the measured browser in. @param {import("@playwright/test").Browser} browser */
async function signIn(browser) {
  for (let i = 0; i < 40 && !(await fetch(`${BACKEND}/health`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 250));
  const email = "owner@example.test";
  /** @param {string} at @param {unknown} body */
  const post = async (at, body) => /** @type {Record<string, unknown>} */ (await (await fetch(`${BACKEND}${at}`, { method: "POST", body: JSON.stringify(body) })).json());
  await post("/test/person", { email, shops: [{ business_id: "0b8f7f3e-6a55-4c3e-9b54-3f6f0a1f8f10", name: "Sample Shop", role: "owner" }] });
  const { access_token, refresh_token, expires_at } = await post("/auth/v1/token?grant_type=password", { email, password: "Kitabo-2026!" });
  const value = `base64-${Buffer.from(JSON.stringify({ access_token, refresh_token, expires_at })).toString("base64url")}`;
  const cdp = await browser.newBrowserCDPSession(); // Lighthouse's tab is in the browser's own context, not one of Playwright's
  await cdp.send("Storage.setCookies", { cookies: [{ name: "kitabo-session", value, url, httpOnly: true, secure: true, sameSite: "Lax" }] });
  return `kitabo-session=${value}`;
}

/** @param {number} run */
async function measure(run) {
  const file = join(reports, `${run}.json`);
  const args = ["dlx", LIGHTHOUSE, url, `--port=${CHROME_PORT}`, "--only-categories=performance", "--output=json", `--output-path="${file}"`, "--quiet", "--no-enable-error-reporting"];
  // Not spawnSync: Playwright must stay awake to let Lighthouse's new tab go on.
  const [status] = await once(spawn(`pnpm ${args.join(" ")}`, { shell: true, stdio: "inherit" }), "exit");
  if (status !== 0) throw new Error(`Lighthouse stopped with ${status}`);
  const { categories, audits, environment, finalDisplayedUrl } = JSON.parse(readFileSync(file, "utf8"));
  if (finalDisplayedUrl !== url) throw new Error(`it measured ${finalDisplayedUrl} instead: does this page need --signed-in?`);
  const score = Math.round(categories.performance.score * 100);
  /** @param {string} id */
  const value = (id) => audits[id].displayValue;
  console.log(`run ${run}: ${score}  (FCP ${value("first-contentful-paint")}, LCP ${value("largest-contentful-paint")}, TBT ${value("total-blocking-time")}, SI ${value("speed-index")}, CLS ${value("cumulative-layout-shift")})`);
  /** @type {{ groupLabel: string, duration: number }[]} */
  const work = audits["mainthread-work-breakdown"].details.items;
  console.log(`       computer speed ${Math.round(environment.benchmarkIndex)}; ${work.slice(0, 4).map((w) => `${w.groupLabel} ${Math.round(w.duration)} ms`).join(", ")}`);
  return score;
}

try {
  // Lighthouse's own way of starting Chrome fails on Windows here, so it joins the one Playwright starts.
  chrome = await chromium.launch({ channel: "chrome", args: [`--remote-debugging-port=${CHROME_PORT}`] });
  await ready(signedIn ? await signIn(chrome) : "");
  const scores = [];
  for (let run = 1; run <= RUNS; run++) {
    if (signedIn && run > 1) await signIn(chrome); // the browser forgets the cookie when a run's tab closes
    scores.push(await measure(run));
  }
  const median = scores.sort((a, b) => a - b)[Math.floor(RUNS / 2)] ?? 0;
  console.log(`median ${median}, wanted ${BAR} or more: ${url}`);
  if (median < BAR) process.exitCode = 1;
} finally {
  await chrome?.close();
  server.kill();
  backend?.kill();
  rmSync(reports, { recursive: true, force: true });
}
