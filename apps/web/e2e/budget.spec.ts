import { gzipSync } from "node:zlib";
import { expect, type Page, test } from "@playwright/test";
import { BUSY_PAGE, EMPTY_PAGE, OPEN_PAGES, PREVIEW_PAGES, SIGNED_IN_PAGES } from "./pages.ts";
import { signInFor } from "./people.ts";

// ADR-0052: what we add to a page, and what Next and React bring (V234). KB = 1,000 bytes, gzipped.
const OURS_KB = 20;
const FRAMEWORK_KB = 140.6;
const FRAMEWORK_GROWTH_KB = 5;

// ADR-0055: the landing page's libraries come at the visitor's first move. Three.js isn't here: it waits for the mouse.
const LANDING = "/";
const LANDING_FIRST_KB = 5;
const LANDING_ALL_KB = { phone: 65, computer: 75 };

/** The gzipped size of every script a page runs on first load, before any tap; with `moves`, also what the visitor's first move fetches. */
async function scriptKb(page: Page, path: string, moves = false): Promise<number> {
  const sizes = new Map<string, Promise<number>>();
  // A link's prefetch is the next page's cost, not this one's.
  await page.route("**/*", (route) => (route.request().headers()["next-router-prefetch"] ? route.abort() : route.continue()));
  page.on("response", (r) => {
    if (r.request().resourceType() === "script" && r.ok()) sizes.set(r.url(), r.body().then((b) => gzipSync(b).length));
  });
  await page.goto(path, { waitUntil: "networkidle" });
  if (moves) {
    await page.keyboard.press("Shift");
    await page.waitForTimeout(1_500);
    await page.waitForLoadState("networkidle");
  }
  const bytes = await Promise.all(sizes.values());
  return bytes.reduce((a, b) => a + b, 0) / 1000;
}

// One test, so the empty page is measured once and every page against the same figure.
test(`the framework hasn't grown, and each page adds at most ${OURS_KB} KB of our own`, async ({ context, baseURL }) => {
  test.setTimeout(90_000);
  const framework = await scriptKb(await context.newPage(), EMPTY_PAGE);
  console.log(`  framework ${framework.toFixed(1)} KB`);
  expect(framework).toBeGreaterThan(100); // the measurement itself works
  expect(framework).toBeLessThan(FRAMEWORK_KB + FRAMEWORK_GROWTH_KB);

  for (const path of [...PREVIEW_PAGES, BUSY_PAGE, ...OPEN_PAGES.filter((p) => p !== LANDING), ...SIGNED_IN_PAGES]) {
    await signInFor(path, context, baseURL);
    const ours = (await scriptKb(await context.newPage(), path)) - framework;
    console.log(`  ${path} ${ours.toFixed(1)} KB of our own`);
    expect.soft(ours, path).toBeLessThanOrEqual(OURS_KB);
  }
});

test("the landing page is light first, and its motion stays within its own budget", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const sizes = async (options: Parameters<typeof browser.newContext>[0]) => {
    const context = await browser.newContext({ baseURL, ...options });
    const framework = await scriptKb(await context.newPage(), EMPTY_PAGE);
    const first = (await scriptKb(await context.newPage(), LANDING)) - framework;
    const all = (await scriptKb(await context.newPage(), LANDING, true)) - framework;
    await context.close();
    return { first, all };
  };
  const phone = await sizes({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const computer = await sizes({ viewport: { width: 1440, height: 820 } });
  console.log(`  / at first: ${phone.first.toFixed(1)} KB; in all: phone ${phone.all.toFixed(1)} KB, computer ${computer.all.toFixed(1)} KB`);
  expect(Math.max(phone.first, computer.first)).toBeLessThanOrEqual(LANDING_FIRST_KB);
  expect(phone.all).toBeGreaterThan(phone.first); // the libraries were measured
  expect(phone.all).toBeLessThanOrEqual(LANDING_ALL_KB.phone);
  expect(computer.all).toBeLessThanOrEqual(LANDING_ALL_KB.computer);
});
