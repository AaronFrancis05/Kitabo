import { expect, type Page, test } from "@playwright/test";
import { newEmail, newPerson, PASSWORD, sessionCookie, SHOP, signedIn } from "./people.ts";

// A forgotten password (F04 step 7, D8, D12).

async function askFor(page: Page, email: string) {
  await page.goto("/reset");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send me a link" }).click();
}
async function choose(page: Page, password: string) {
  await page.getByLabel("New password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Save my new password" }).click();
}

test("a link, a new password, and the other sessions end", async ({ page, browser, baseURL }) => {
  const person = await newPerson({ shops: [SHOP] });
  const other = await browser.newContext({ baseURL });
  await signedIn(other, baseURL!, person.email);

  await askFor(page, person.email);
  await expect(page).toHaveURL("/check-email");
  await expect(page.getByText(`If ${person.email} has an account, look there for a link.`)).toBeVisible();
  await page.goto(await person.link());
  await expect(page).toHaveURL("/new-password");
  expect((await person.now()).sessions).toBe(2);

  await choose(page, "New-shop-2027!");
  await expect(page).toHaveURL("/home");
  expect(await person.now()).toMatchObject({ password: "New-shop-2027!", sessions: 1 });
  expect(await sessionCookie(page)).toMatchObject({ httpOnly: true, secure: true });
  const otherPage = await other.newPage();
  await otherPage.goto("/setup");
  await expect(otherPage).toHaveURL("/signin?next=%2Fsetup");
});

test("an address without an account gets the same page", async ({ page }) => {
  const email = newEmail();
  await askFor(page, email);
  await expect(page).toHaveURL("/check-email");
  await expect(page.getByText(`If ${email} has an account, look there for a link.`)).toBeVisible();
});

test("New password opens only after a reset link, and for 15 minutes", async ({ page, baseURL }) => {
  await page.goto("/new-password");
  await expect(page).toHaveURL("/reset?note=old-link");

  const person = await newPerson({ shops: [SHOP] });
  await signedIn(page.context(), baseURL!, person.email); // by password, just now
  await page.goto("/new-password");
  await expect(page).toHaveURL("/reset?note=old-link");

  for (const [ago, address] of [[890, "/new-password"], [901, "/reset?note=old-link"]] as const) {
    await person.change({ signedInAgoS: ago });
    await askFor(page, person.email);
    await expect(page).toHaveURL("/check-email");
    await page.goto(await person.link());
    await expect(page).toHaveURL(address);
  }
});

test("the 15 minutes count when it is saved, too", async ({ page }) => {
  const person = await newPerson({ shops: [SHOP], signedInAgoS: 893 });
  await askFor(page, person.email);
  await expect(page).toHaveURL("/check-email");
  await page.goto(await person.link());
  await expect(page).toHaveURL("/new-password");
  await page.waitForTimeout(8_000);
  await choose(page, "New-shop-2027!");
  await expect(page).toHaveURL("/reset?note=old-link");
  expect((await person.now()).password).toBe(PASSWORD);
});

test("the link in another browser says where to open it", async ({ page, browser, baseURL }) => {
  const person = await newPerson();
  await askFor(page, person.email);
  await expect(page).toHaveURL("/check-email");
  const second = await (await browser.newContext({ baseURL })).newPage();
  await second.goto(await person.link());
  await expect(second).toHaveURL("/reset?note=other-browser");
  await expect(second.getByText("Open the link on the phone and browser where you asked for it")).toBeVisible();
});

test("a weak password and the old one are refused at the field", async ({ page }) => {
  const person = await newPerson();
  await askFor(page, person.email);
  await expect(page).toHaveURL("/check-email");
  await page.goto(await person.link());
  const field = page.getByLabel("New password", { exact: true });
  await choose(page, "kampala");
  await expect(field).toHaveAccessibleDescription(/^Use 8 or more characters/);
  await expect(field).toBeFocused();
  await choose(page, PASSWORD);
  await expect(field).toHaveAccessibleDescription("That is your old password. Choose a new one.");
});
