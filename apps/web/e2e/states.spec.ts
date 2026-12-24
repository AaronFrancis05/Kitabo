import { expect, type Locator, test } from "@playwright/test";

const height = async (l: Locator) => Math.round((await l.boundingBox())!.height * 10) / 10;

for (const width of [390, 1280]) {
  test(`loading blocks have the size of the real thing at ${width} px, so nothing shifts`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/preview/states", { waitUntil: "networkidle" });
    const tile = await height(page.getByTestId("block-loading"));
    expect(tile).toBeGreaterThan(80);
    expect(tile).toBe(await height(page.getByTestId("block-ready")));
    const lists = page.getByRole("region", { name: "Rows, loading and loaded" }).locator("ul");
    expect(await height(lists.nth(0))).toBe(await height(lists.nth(1)));
  });
}

test("each state says what it is", async ({ page }) => {
  await page.goto("/preview/states", { waitUntil: "networkidle" });
  await expect(page.getByTestId("block-loading").getByRole("status")).toHaveText("Loading");
  await expect(page.getByTestId("block-empty").getByRole("heading")).toHaveText("No payments yet");
  const failed = page.getByTestId("block-error").getByRole("alert");
  await expect(failed).toContainText("Your week didn’t load");
  await expect(failed).toContainText("Last loaded at 14:05");
  await expect(failed.getByRole("link", { name: "Try again" })).toHaveAttribute("href", "/preview/states");
});

test("offline and back online are each announced once, and the page keeps what it had", async ({ page, context }) => {
  await page.goto("/preview/states", { waitUntil: "networkidle" });
  const region = page.locator("main > [role=status]");
  await expect(region).toHaveText("");
  // Every change in a region that is read aloud, as a screen reader would hear it.
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    for (const live of document.querySelectorAll("[role=status], [role=alert]")) {
      new MutationObserver((changes) => {
        for (const c of changes) for (const n of c.addedNodes) if (n.textContent) heard.push(n.textContent);
      }).observe(live, { childList: true, subtree: true, characterData: true });
    }
  });
  await context.setOffline(true);
  await expect(region).toHaveText("OfflineShowing what was saved at 14:05.");
  await expect(page.getByTestId("block-ready")).toContainText("652,000");
  await context.setOffline(false);
  await expect(region).toHaveText("Back online");
  expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual(["OfflineShowing what was saved at 14:05.", "Back online"]);
});
