import { expect, test } from "@playwright/test";
import { BUSY_PAGE, CRASH_PAGE, EMPTY_PAGE, PREVIEW_PAGES } from "./pages.ts";

for (const path of [...PREVIEW_PAGES, EMPTY_PAGE, BUSY_PAGE, CRASH_PAGE]) {
  test(`${path} doesn't exist for shop owners`, async ({ request }) => {
    expect((await request.get(`http://localhost:3101${path}`)).status()).toBe(404);
    expect((await request.get(path)).status()).toBe(path === CRASH_PAGE ? 500 : 200);
  });
}

for (const width of [320, 390, 1280]) {
  test(`/preview at ${width} px shows all 54 icons and doesn't scroll sideways`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/preview", { waitUntil: "networkidle" });
    await expect(page.locator("section", { hasText: "Icons" }).last().locator("svg")).toHaveCount(54 * 3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath(`preview-${width}.png`), fullPage: true });
  });
}
