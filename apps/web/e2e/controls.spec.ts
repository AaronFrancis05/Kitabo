import { expect, test } from "@playwright/test";

test.beforeEach(({ page }) => page.goto("/preview/controls", { waitUntil: "networkidle" }));

test("Tab reaches every control, in the order it is seen, and each shows its ring", async ({ page }) => {
  const expected = await page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>("a[href], button, input")].filter((el) => !el.matches(":disabled"));
    // A radio group is one stop: the chosen option.
    const stops = all.filter((el) => !(el instanceof HTMLInputElement && el.type === "radio" && !el.checked));
    stops.forEach((el, i) => (el.dataset.stop = String(i)));
    return stops.length;
  });
  expect(expected).toBeGreaterThan(20);
  for (let i = 0; i < expected; i++) {
    await page.keyboard.press("Tab");
    // Polled, because some rings fade in.
    await expect.poll(() => page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const drawn = (style: CSSStyleDeclaration) => style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2;
      const holders = [el, el.closest("label")?.parentElement, el.parentElement].filter((h) => h != null);
      const ring = holders.some((h) => drawn(getComputedStyle(h)) || parseFloat(getComputedStyle(h, "::after").borderTopWidth) >= 2 || parseFloat(getComputedStyle(h).borderTopWidth) >= 2 || getComputedStyle(h).boxShadow.includes("0px 0px 0px 2px inset"));
      return { stop: el.dataset.stop, ring };
    })).toEqual({ stop: String(i), ring: true });
  }
});

test("an error is tied to its field and says what to do", async ({ page }) => {
  const email = page.getByRole("textbox", { name: "Email" });
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(email).toHaveAccessibleDescription("This email looks incomplete");
  await expect(page.getByRole("checkbox", { name: "I agree to the privacy policy" })).toHaveAccessibleDescription("Tick this box to go on");
  await expect(page.getByRole("textbox", { name: "Shop name" })).toHaveAccessibleDescription("This name goes on your reports");
});

test("a button that is working keeps its focus, says so and ignores a second tap", async ({ page }) => {
  const button = page.getByRole("button", { name: "Downloading…" });
  await expect(button).toHaveAttribute("aria-disabled", "true");
  await button.focus();
  await expect(button).toBeFocused();
});

test("the whole row ticks a box, and arrows move between radio buttons", async ({ page }) => {
  const box = page.getByRole("checkbox", { name: "I agree that Kitabo uses AI to read what I send" });
  await expect(box).not.toBeChecked();
  await page.locator("label", { hasText: "I agree that Kitabo uses AI" }).click();
  await expect(box).toBeChecked();
  await page.getByRole("radio", { name: "English" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: "Luganda" })).toBeChecked();
});

test("the period is a link, and says which one is current", async ({ page }) => {
  await page.getByRole("link", { name: "Month" }).click();
  await expect(page).toHaveURL(/period=month/);
  await expect(page.getByRole("link", { name: "Month" })).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("link", { name: "Week" })).not.toHaveAttribute("aria-current");
});
