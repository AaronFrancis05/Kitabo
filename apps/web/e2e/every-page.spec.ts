import { expect, test } from "@playwright/test";
import { OPEN_PAGES, PREVIEW_PAGES, SIGNED_IN_PAGES } from "./pages.ts";
import { signInFor } from "./people.ts";

// a11y-spec "Every screen", on every preview page.
for (const path of [...PREVIEW_PAGES, ...OPEN_PAGES, ...SIGNED_IN_PAGES]) {
  test(`every tap target on ${path} is at least 44 × 44`, async ({ page, baseURL }) => {
    await signInFor(path, page.context(), baseURL);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path, { waitUntil: "networkidle" });
    const small = await page.locator("a[href], button, summary, label:has(input), input:not(label input)").evaluateAll((els) =>
      els.flatMap((el) => {
        // A choice takes the tap on its whole row, which its label stretches over.
        const { width, height } = (el.matches("label") ? el.parentElement! : el).getBoundingClientRect();
        const hidden = !el.checkVisibility() || width <= 1;
        return hidden || (width >= 43.99 && height >= 43.99) ? [] : [`${el.textContent || el.getAttribute("aria-label")}: ${width} × ${height}`];
      }),
    );
    expect(small).toEqual([]);
  });
}
