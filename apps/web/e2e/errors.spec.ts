import { expect, test } from "@playwright/test";
import { CRASH_PAGE } from "./pages.ts";

// Only with JavaScript: Next sends a crashed page with an empty body, and nothing of ours can fill it (V241).
test("a page that breaks says so in plain words, and Try again works", async ({ page }) => {
  const blocked: string[] = [];
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) blocked.push(m.text()); });
  const response = await page.goto(CRASH_PAGE);
  expect(response?.status()).toBe(500);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Something went wrong");
  await expect(page.getByText("Your records are safe.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-size", "28px"); // our stylesheet
  await expect(page.locator("body")).not.toContainText("always breaks"); // never our own words for it
  const again = page.waitForRequest((r) => r.isNavigationRequest() && r.url().endsWith(CRASH_PAGE));
  await page.getByRole("link", { name: "Try again" }).click();
  await again;
  expect(blocked).toEqual([]);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("a block that failed says so, and Try again loads the page again", async ({ page }) => {
    await page.goto("/preview/states");
    const failed = page.getByTestId("block-error").getByRole("alert");
    await expect(failed).toContainText("Your week didn’t load");
    const again = page.waitForRequest((r) => r.isNavigationRequest() && r.url().endsWith("/preview/states"));
    await failed.getByRole("link", { name: "Try again" }).click();
    await again;
  });

  test("a page that isn't there says so, and leads home", async ({ page }) => {
    const response = await page.goto("/no-such-page");
    expect(response?.status()).toBe(404);
    await expect(page).toHaveTitle("Page not found · Kitabo");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("We can’t find this page");
    await expect(page.getByRole("link", { name: "Go to Kitabo" })).toHaveAttribute("href", "/");
  });
});
