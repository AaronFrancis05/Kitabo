import { expect, type Page, test } from "@playwright/test";
import { fillSignIn, newPerson, sessionCookie, SHOP, signedIn } from "./people.ts";

// A plain Home, where each role lands, and signing out (F04 step 10).

const as = (role: "owner" | "staff" | "accountant") => ({ shops: [{ ...SHOP, role }] });
const places = (page: Page) => page.getByRole("navigation", { name: "Places" });
const signOut = async (page: Page) => {
  await page.getByRole("button", { name: "Sample Shop, shop menu" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/signin");
};

test("Home says what will show there, and offers Connect until a number is connected", async ({ page, baseURL }) => {
  const person = await newPerson(as("owner"));
  await signedIn(page.context(), baseURL!, person.email);
  await page.goto("/home");
  await expect(page).toHaveTitle(/^Home/);
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeAttached();
  await expect(page.getByRole("heading", { name: "What you earn will show here" })).toBeVisible();
  await expect(places(page).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText(/receipt/i)).toHaveCount(0); // B14 (D5.2)
  const connect = page.getByRole("link", { name: "Connect your WhatsApp" });
  await expect(connect).toHaveAttribute("href", "/connect");

  await person.change({ phone: "2567XXXXX123" });
  await page.reload();
  await expect(page.getByRole("heading", { name: "What you can send" })).toBeVisible();
  await expect(connect).toHaveCount(0);
});

for (const [role, home, away] of [
  ["owner", "/home", []],
  ["staff", "/transactions", ["/home", "/reports", "/team", "/billing"]],
  ["accountant", "/home", ["/connect", "/team", "/billing"]],
] as const) {
  test(`${role}: lands on ${home}, and every place in the menu opens`, async ({ page }) => {
    test.setTimeout(45_000);
    const person = await newPerson(as(role));
    await page.goto("/signin");
    await fillSignIn(page, person.email);
    await expect(page).toHaveURL(home);

    await page.getByRole("button", { name: "Sample Shop, shop menu" }).click();
    const links = await page.getByRole("link").evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute("href")!))].filter((href) => href.startsWith("/") && href !== "/connect"));
    expect(links).toContain("/settings");
    for (const path of links) {
      const response = await page.goto(path);
      expect.soft(response!.status(), path).toBe(200);
      await expect.soft(page, path).toHaveURL(path);
      if (path !== "/home") await expect.soft(page.getByRole("heading", { name: "This page isn’t ready yet" }), path).toBeVisible();
    }
    for (const path of away) {
      await page.goto(path);
      await expect.soft(page, `${role} at ${path}`).toHaveURL(home);
    }
  });
}

test("without a session a place goes to Sign in, and back to that place afterwards", async ({ page }) => {
  const person = await newPerson(as("owner"));
  await page.goto("/reports");
  await expect(page).toHaveURL("/signin?next=%2Freports");
  await fillSignIn(page, person.email);
  await expect(page).toHaveURL("/reports");
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
});

test("someone without a shop is sent to set one up", async ({ page, baseURL }) => {
  const person = await newPerson();
  await signedIn(page.context(), baseURL!, person.email);
  for (const path of ["/home", "/settings"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/setup");
  }
});

test("when the API is down the page says so, and nobody is signed out", async ({ page, baseURL }) => {
  const person = await newPerson({ ...as("owner"), api: "down" });
  await signedIn(page.context(), baseURL!, person.email);
  for (const path of ["/home", "/transactions"]) {
    await page.goto(path);
    await expect(page.getByRole("alert").filter({ hasText: "Kitabo can’t be reached" })).toBeVisible();
  }
  expect(await sessionCookie(page)).toBeDefined();
  await person.change({ api: "ok" });
  await page.getByRole("link", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Transactions" })).toBeVisible();
});

test("after signing out, Back and the old address show no signed-in page", async ({ page, baseURL }) => {
  const person = await newPerson(as("owner"));
  await signedIn(page.context(), baseURL!, person.email);
  await page.goto("/home");
  await places(page).getByRole("link", { name: "Transactions" }).click();
  await expect(page).toHaveURL("/transactions");
  await signOut(page);
  expect(await sessionCookie(page)).toBeUndefined();
  expect((await person.now()).sessions).toBe(0);

  for (let step = 0; step < 2; step++) {
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Sign in to Kitabo" })).toBeVisible();
    await expect(page.getByText("Sample Shop")).toHaveCount(0);
  }
  await page.goto("/home");
  await expect(page).toHaveURL("/signin?next=%2Fhome");
});

test("a page kept in another tab stops working once this one signs out", async ({ page, baseURL }) => {
  const person = await newPerson(as("owner"));
  await signedIn(page.context(), baseURL!, person.email);
  const other = await page.context().newPage();
  await other.goto("/home");
  await page.goto("/home");
  await signOut(page);
  await places(other).getByRole("link", { name: "Reports" }).click();
  await expect(other).toHaveURL("/signin?next=%2Freports");
});
