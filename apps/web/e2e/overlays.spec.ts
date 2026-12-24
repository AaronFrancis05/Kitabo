import { expect, type Page, test } from "@playwright/test";

const url = "/preview/overlays";
const open = async (page: Page, path = url) => page.goto(path, { waitUntil: "networkidle" });
const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };

test.describe("on a phone", () => {
  test.use({ viewport: phone });

  test("a sheet takes the focus to its title, keeps it, and gives it back", async ({ page }) => {
    await open(page);
    const opener = page.getByRole("button", { name: "Open a sheet" });
    const sheet = page.getByRole("dialog", { name: "Filter payments" });
    for (const shut of ["Escape", "Close", "scrim", "own button"]) {
      await opener.focus();
      await page.keyboard.press("Enter");
      await expect(sheet.getByRole("heading", { name: "Filter payments" })).toBeFocused();
      for (let i = 0; i < 5; i++) {
        await page.keyboard.press("Tab");
        // The browser's own bar may come between, but never the page behind.
        expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest("dialog"))).toBe(true);
      }
      if (shut === "Escape") await page.keyboard.press("Escape");
      if (shut === "Close") await sheet.getByRole("button", { name: "Close" }).click();
      if (shut === "scrim") await page.mouse.click(200, 10);
      if (shut === "own button") await sheet.getByRole("button", { name: "Show payments" }).click();
      await expect(sheet).toBeHidden();
      await expect(opener, shut).toBeFocused();
    }
  });

  test("a long sheet scrolls under its header", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Open a sheet" }).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: "Show payments" }).scrollIntoViewIfNeeded();
    await expect(sheet.getByRole("button", { name: "Close" })).toBeInViewport();
    expect((await sheet.boundingBox())!.height).toBeLessThanOrEqual(796);
  });
});

test("on desktop a sheet leaves the page usable, and Escape still shuts it", async ({ page }) => {
  await page.setViewportSize(desktop);
  await open(page);
  await page.getByRole("button", { name: "Open a sheet" }).click();
  const sheet = page.getByRole("dialog", { name: "Filter payments" });
  await expect(sheet.getByRole("heading", { name: "Filter payments" })).toBeFocused();
  await expect.poll(async () => Math.round((await sheet.boundingBox())!.x)).toBe(1280 - 480);
  await page.getByRole("button", { name: "Copy link" }).click(); // not behind a scrim
  await expect(page.getByText("Link copied.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
});

test("a sheet with its own address opens, and Close goes back to the page and its focus", async ({ page }) => {
  await page.setViewportSize(phone);
  await open(page);
  const link = page.getByRole("link", { name: "Open a sheet with its own address" });
  await link.click();
  await expect(page).toHaveURL(/proof=1/);
  await expect(page.getByRole("heading", { name: "How Kitabo knows this" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`${url}$`));
  await expect(link).toBeFocused();
});

test("opened by its address, a sheet gives the focus to the page's title", async ({ page }) => {
  await page.setViewportSize(phone);
  await open(page, `${url}?proof=1`);
  await expect(page.getByRole("heading", { name: "How Kitabo knows this" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("a sheet with its own address still shows its content and closes", async ({ page }) => {
    await page.goto(`${url}?proof=1`);
    await expect(page.getByText("page 2, line 8")).toBeVisible();
    await page.getByRole("link", { name: "Close" }).click();
    await expect(page).toHaveURL(new RegExp(`${url}$`));
    await expect(page.getByText("page 2, line 8")).toHaveCount(0);
  });
});

test("a dialog starts on the safe button, and Escape and the scrim are safe", async ({ page }) => {
  await open(page);
  const opener = page.getByRole("button", { name: "Delete my data" }).first();
  const dialog = page.getByRole("alertdialog", { name: "Delete all your data?" });
  for (const keep of ["Escape", "scrim", "Keep it"]) {
    await opener.click();
    await expect(dialog.getByRole("button", { name: "Keep it" })).toBeFocused();
    await expect(dialog).toHaveAccessibleDescription(/within 7 days/);
    if (keep === "Escape") await page.keyboard.press("Escape");
    if (keep === "scrim") await page.mouse.click(5, 5);
    if (keep === "Keep it") await page.keyboard.press("Enter");
    await expect(page.getByTestId("answer")).toHaveText("Kept");
    await expect(opener).toBeFocused();
  }
  await opener.click();
  await dialog.getByRole("button", { name: "Delete my data" }).click();
  await expect(page.getByTestId("answer")).toHaveText("Deleted");
});

test("when the row that opened it is gone, the next row gets the focus, and after the last the title", async ({ page }) => {
  await open(page);
  const remove = async (name: string) => {
    await page.getByRole("button", { name, exact: true }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
  };
  await remove("Achan Mary");
  await expect(page.getByRole("button", { name: "Okello Peter" })).toBeFocused();
  await remove("Okello Peter");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("a toast is announced, stays 10 s, waits while it has the focus, and can be undone", async ({ page }) => {
  await page.clock.install();
  await open(page);
  const save = page.getByRole("button", { name: "Save" });
  const toast = page.getByRole("status").filter({ hasText: "Saved as Sales." });
  await save.click();
  await expect(toast).toBeVisible();
  await expect(save).toBeFocused(); // the toast takes no focus
  await page.clock.runFor(9_500);
  await expect(toast).toBeVisible();
  await page.clock.runFor(1_000);
  await expect(toast).toHaveCount(0);

  await save.click();
  await page.getByRole("button", { name: "Undo" }).focus();
  await page.clock.runFor(60_000);
  await expect(toast).toBeVisible();
  await save.focus();
  await page.clock.runFor(10_500);
  await expect(toast).toHaveCount(0);

  await save.click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("undone")).toHaveText("Undone");
  await expect(toast).toHaveCount(0);
});

for (const viewport of [phone, desktop]) {
  test(`with reduced motion nothing slides, at ${viewport.width} px`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize(viewport);
    await open(page);
    // Watches every frame of the opening.
    const moved = await page.evaluate(async () => {
      const dialog = document.querySelector("dialog")!;
      [...document.querySelectorAll("button")].find((b) => b.textContent === "Open a sheet")!.click();
      const places = new Set<string>();
      const end = performance.now() + 500;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        if (dialog.open) { const r = dialog.getBoundingClientRect(); places.add(`${Math.round(r.x)},${Math.round(r.y)}`); }
      }
      return places.size;
    });
    expect(moved).toBe(1);
    await page.getByRole("button", { name: "Close" }).first().click();
    await page.getByRole("button", { name: "Save" }).click();
    expect(await page.getByRole("status").locator("> div").evaluate((el) => getComputedStyle(el).animationName)).toMatch(/appear/);
  });
}
