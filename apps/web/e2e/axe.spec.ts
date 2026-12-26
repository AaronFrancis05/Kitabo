import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { OPEN_PAGES, PREVIEW_PAGES, SIGNED_IN_PAGES } from "./pages.ts";
import { newPerson, signInFor, SHOP, signedIn } from "./people.ts";

async function check(page: Page) {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const { violations } = await new AxeBuilder({ page }).options({ resultTypes: ["violations"] }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    expect.soft(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), `${width} px`).toEqual([]);
  }
}

for (const path of [...PREVIEW_PAGES, ...OPEN_PAGES, ...SIGNED_IN_PAGES]) {
  test(`axe finds nothing on ${path}, on a phone and on desktop`, async ({ page, baseURL }) => {
    test.setTimeout(60_000);
    await signInFor(path, page.context(), baseURL);
    await page.goto(path, { waitUntil: "networkidle" });
    await check(page);
  });
}

test("axe finds nothing on Set up with its errors, or on Connect while it waits and confirms", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const person = await newPerson();
  await signedIn(page.context(), baseURL!, person.email);
  await page.goto("/setup");
  await page.getByRole("button", { name: "Set up my shop" }).click();
  await expect(page.getByText("Tick this box to go on")).toBeVisible();
  await check(page);

  await person.change({ shops: [SHOP] });
  await page.goto("/connect");
  await page.getByRole("button", { name: "Get a code" }).click();
  await expect(page.getByText(/^Expires in/)).toBeVisible();
  await check(page);
  await person.change({ connect: { status: "confirming" } });
  await expect(page.getByRole("heading", { name: "Say yes on your phone" })).toBeVisible();
  await check(page);
});
