import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { OPEN_PAGES, PREVIEW_PAGES } from "./pages.ts";

for (const path of [...PREVIEW_PAGES, ...OPEN_PAGES]) {
  test(`axe finds nothing on ${path}, on a phone and on desktop`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto(path, { waitUntil: "networkidle" });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const { violations } = await new AxeBuilder({ page }).options({ resultTypes: ["violations"] }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect.soft(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), `${width} px`).toEqual([]);
    }
  });
}
