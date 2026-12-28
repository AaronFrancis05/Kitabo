import { expect, test } from "@playwright/test";

for (const path of ["/", "/signin", "/no-such-page"]) {
  test(`the logo names Kitabo at the top of ${path}`, async ({ page }) => {
    await page.goto(path);
    const logo = page.getByRole("img", { name: "Kitabo", exact: true }).first();
    await expect(logo).toBeInViewport({ ratio: 1 });
    const { width, height } = (await logo.boundingBox())!;
    expect(height).toBeGreaterThanOrEqual(30);
    expect(width / height).toBeCloseTo(1812 / 456, 1); // never stretched
  });
}

test("the tab and the home screen have the icon, and asking for it never touches the session", async ({ page, request }) => {
  await page.goto("/signin");
  const links = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((els: HTMLLinkElement[]) => els.map((el) => el.href));
  expect(links.map((href) => new URL(href).pathname).sort()).toEqual(["/apple-icon.png", "/favicon.ico", "/icon.svg"]);
  for (const href of links) {
    const answer = await request.get(href);
    expect(answer.status(), href).toBe(200);
    expect(answer.headers()["content-type"], href).toMatch(/^image\//);
    expect(answer.headers()["content-security-policy"], href).toBeUndefined(); // proxy.ts let it by
  }
});
