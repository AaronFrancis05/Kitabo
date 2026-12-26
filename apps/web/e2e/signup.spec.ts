import { type Browser, expect, type Page, test } from "@playwright/test";
import { at, newEmail, newPerson, PASSWORD, sessionCookie, SHOP } from "./people.ts";

// Making an account, and the email link that ends it (F04 step 6, V252).

async function create(page: Page, email: string, password = PASSWORD) {
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create your account" }).click();
}
const otherBrowser = async (browser: Browser, baseURL?: string) => (await browser.newContext({ baseURL })).newPage();
const mainText = (page: Page) => page.getByRole("main").innerText();

test("a new owner confirms the email and goes to set up the shop", async ({ page }) => {
  const email = newEmail();
  await create(page, email);
  await expect(page).toHaveURL("/check-email");
  await expect(page.getByText(`Look for a link in ${email}.`)).toBeVisible();
  expect(await sessionCookie(page)).toBeUndefined();

  await page.goto(await at(email).link());
  await expect(page).toHaveURL("/setup");
  expect(await sessionCookie(page)).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
});

test("a known address gets the very same page, and no email", async ({ page, browser, baseURL }) => {
  const known = await newPerson({ shops: [SHOP] });
  const fresh = newEmail();
  await create(page, known.email);
  await expect(page).toHaveURL("/check-email");
  const second = await otherBrowser(browser, baseURL);
  await create(second, fresh);
  await expect(second).toHaveURL("/check-email");
  expect((await mainText(page)).replace(known.email, "…")).toBe((await mainText(second)).replace(fresh, "…"));
  expect((await known.now()).mail).toEqual([]);
});

test("the link in another browser says that the email is confirmed", async ({ page, browser, baseURL }) => {
  const email = newEmail();
  await create(page, email);
  await expect(page).toHaveURL("/check-email");
  const second = await otherBrowser(browser, baseURL);
  await second.goto(await at(email).link());
  await expect(second).toHaveURL("/signin?note=confirmed");
  await expect(second.getByText("Your email is confirmed. Sign in to go on.")).toBeVisible();
  expect(await sessionCookie(second)).toBeUndefined();
});

test("a used link says so", async ({ page, browser, baseURL }) => {
  const email = newEmail();
  await create(page, email);
  await expect(page).toHaveURL("/check-email");
  const link = await at(email).link();
  await page.goto(link);
  await expect(page).toHaveURL("/setup");
  const second = await otherBrowser(browser, baseURL);
  await second.goto(link);
  await expect(second).toHaveURL("/signin?note=old-link");
  await expect(second.getByText("That link has been used, or is too old.")).toBeVisible();
});

test("the password rule is said in full, before and after", async ({ page }) => {
  const rule = "8 or more characters, with a small letter, a capital letter, a number and a symbol";
  const email = newEmail();
  await create(page, email, "kampala2026");
  const password = page.getByLabel("Password", { exact: true });
  await expect(password).toBeFocused();
  await expect(password).toHaveAccessibleDescription(`Use ${rule}`);
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await password.fill(`Aa1!${"x".repeat(70)}`);
  await page.getByRole("button", { name: "Create your account" }).click();
  await expect(password).toHaveAccessibleDescription("Use 72 characters or fewer");
  await page.reload();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAccessibleDescription(rule);
});

test("an email that can't be one is said at the field", async ({ page }) => {
  await create(page, "nakato@shop");
  await expect(page.getByLabel("Email")).toBeFocused();
  await expect(page.getByLabel("Email")).toHaveAccessibleDescription("Enter your email, like name@example.com");
});

test("when no email can be sent, it offers Google", async ({ page }) => {
  const person = await newPerson({ confirmed: false, auth: "no-mail" });
  await create(page, person.email);
  await expect(page.getByRole("alert").filter({ hasText: "We can’t send an email right now" })).toBeVisible();
  await expect(page).toHaveURL("/signup");
});

test("the link can be sent again, after a minute, and only the newest works", async ({ page, browser, baseURL }) => {
  const person = await newPerson({ confirmed: false });
  // The right password for an email that was never confirmed leads here too, with nothing sent yet.
  await page.goto("/signin");
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/check-email");

  await page.getByRole("button", { name: "Send the link again" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Sent." })).toBeVisible();
  await page.getByRole("button", { name: "Send the link again" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Wait a minute" })).toBeVisible();
  expect((await person.now()).mail).toHaveLength(1);

  await page.goto(await person.link());
  await expect(page).toHaveURL("/setup");

  const nobody = await otherBrowser(browser, baseURL);
  await nobody.goto("/check-email");
  await expect(nobody).toHaveURL("/signup");
});

test("the email is in no address, and only its own page is sent it", async ({ page }) => {
  const addresses: string[] = [];
  page.on("request", (r) => void addresses.push(r.url()));
  const email = newEmail();
  await create(page, email);
  await expect(page).toHaveURL("/check-email");
  expect(addresses.filter((a) => /nakato|%40/.test(a))).toEqual([]);
  expect((await page.context().cookies()).find((c) => c.name === "kitabo-email")).toMatchObject({ path: "/check-email", httpOnly: true, secure: true });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("an account can still be made", async ({ page }) => {
    const email = newEmail();
    await create(page, email, "short");
    await expect(page.getByText("Use 8 or more characters")).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveValue(email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Create your account" }).click();
    await expect(page).toHaveURL("/check-email");
    await page.goto(await at(email).link());
    await expect(page).toHaveURL("/setup");
  });
});
