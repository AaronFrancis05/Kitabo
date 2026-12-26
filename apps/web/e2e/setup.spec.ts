import { expect, type Page, test } from "@playwright/test";
import { newPerson, sessionCookie, SHOP, signedIn } from "./people.ts";

// Set up your shop (F04 step 8).

async function open(page: Page, baseURL: string | undefined, over: Parameters<typeof newPerson>[0] = {}) {
  const person = await newPerson(over);
  await signedIn(page.context(), baseURL!, person.email);
  await page.goto("/setup");
  return person;
}
const agree = (page: Page) => page.getByRole("checkbox", { name: /^I agree/ });
/** Taps the row, as a person does: the label covers the box. */
const tick = (page: Page, words: string) => page.locator("label", { hasText: words }).click();
const AGREE = "I agree to the terms";
const send = (page: Page) => page.getByRole("button", { name: "Set up my shop" });

test("makes the shop and a first code, then opens Connect", async ({ page, baseURL }) => {
  const person = await open(page, baseURL);
  await page.getByLabel("Shop name").fill("  Sample Shop ");
  await tick(page, "MTN MoMo");
  await tick(page, AGREE);
  await send(page).click();
  await expect(page).toHaveURL("/connect");
  expect(await person.now()).toMatchObject({ shops: [{ name: "Sample Shop", role: "owner" }], connect: { status: "waiting" } });
  const code = (await page.context().cookies(`${baseURL}/connect`)).find((c) => c.name === "kitabo-connect");
  expect(code).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/connect" });
});

test("nothing is ticked in advance, and both faults are said at once", async ({ page, baseURL }) => {
  await open(page, baseURL);
  for (const box of await page.getByRole("checkbox").all()) await expect(box).not.toBeChecked();
  await tick(page, "Airtel Money");
  await send(page).click();
  await expect(page.getByLabel("Shop name")).toBeFocused();
  await expect(page.getByLabel("Shop name")).toHaveAccessibleDescription("Enter your shop’s name");
  await expect(agree(page)).toHaveAccessibleDescription("Tick this box to go on");
  await expect(page.getByLabel("Airtel Money")).toBeChecked();
  await expect(agree(page)).not.toBeChecked();
});

test("a name of 80 letters is kept whole; a longer one, or a web address, is refused", async ({ page, baseURL }) => {
  const person = await open(page, baseURL);
  const name = "Nakasero Hardware & Général Traders ".repeat(3).slice(0, 80).trim().padEnd(80, "x");
  await tick(page, AGREE);
  for (const bad of [`${name}y`, "www.shop.example"]) {
    await page.getByLabel("Shop name").fill(bad);
    await send(page).click();
    await expect(page.getByLabel("Shop name")).toHaveAccessibleDescription("Use 80 letters or fewer, and no web address");
  }
  await page.getByLabel("Shop name").fill(name);
  await send(page).click();
  await expect(page).toHaveURL("/connect");
  expect((await person.now()).shops[0]!.name).toBe(name);
});

test("a double tap makes one shop", async ({ page, baseURL }) => {
  const person = await open(page, baseURL, { api: "slow" });
  await page.getByLabel("Shop name").fill("Sample Shop");
  await tick(page, AGREE);
  await send(page).dblclick();
  await expect(page).toHaveURL("/connect", { timeout: 15_000 });
  const seen = await person.now();
  expect(seen.shops).toHaveLength(1);
  expect(seen.calls.filter((c) => c === "POST /v1/account/setup")).toHaveLength(1);
});

test("someone who has a shop goes Home, and someone signed out signs in first", async ({ page, baseURL, browser }) => {
  await open(page, baseURL, { shops: [SHOP] });
  await expect(page).toHaveURL("/home");
  const nobody = await (await browser.newContext({ baseURL })).newPage();
  await nobody.goto("/setup");
  await expect(nobody).toHaveURL("/signin?next=%2Fsetup");
});

test("when the API is down it says so, keeps the form, and signs nobody out", async ({ page, baseURL }) => {
  const person = await open(page, baseURL);
  await page.getByLabel("Shop name").fill("Sample Shop");
  await tick(page, AGREE);
  await person.change({ api: "down" });
  await send(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "Kitabo can’t do that right now" })).toBeVisible();
  await expect(page.getByLabel("Shop name")).toHaveValue("Sample Shop");
  await expect(agree(page)).toBeChecked();
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "Kitabo can’t be reached" })).toBeVisible();
  expect(await sessionCookie(page)).toBeDefined();
});

test("when only the code fails, the shop is there and Connect opens", async ({ page, baseURL }) => {
  const person = await open(page, baseURL, { codesLeft: 0 });
  await page.getByLabel("Shop name").fill("Sample Shop");
  await tick(page, AGREE);
  await send(page).click();
  await expect(page).toHaveURL("/connect");
  expect((await person.now()).shops).toHaveLength(1);
});

test("the terms and the privacy notice open beside the form", async ({ page, baseURL }) => {
  await open(page, baseURL);
  await page.getByLabel("Shop name").fill("Sample Shop");
  for (const [name, path] of [["Read the terms", "/legal/terms"], ["Read the privacy notice", "/legal/privacy"]] as const) {
    const link = page.getByRole("link", { name });
    await expect(link).toHaveAttribute("href", new RegExp(`${path}$`));
    await expect(link).toHaveAccessibleName(/opens in a new tab/);
    const opened = page.waitForEvent("popup");
    await link.click();
    await (await opened).close();
  }
  await expect(page.getByLabel("Shop name")).toHaveValue("Sample Shop");
});

test("signing out ends the session at Supabase and here", async ({ page, baseURL }) => {
  const person = await open(page, baseURL);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/signin");
  expect(await sessionCookie(page)).toBeUndefined();
  expect((await person.now()).sessions).toBe(0);
});
