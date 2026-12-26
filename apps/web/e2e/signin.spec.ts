import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { BACKEND } from "../../../playwright.config.ts";
import { fillSignIn, newPerson, PASSWORD, sessionCookie, SHOP, signedIn } from "./people.ts";

// Signing in (F04 step 5, SEC-09). /home and /setup come in later steps, so these look at the address only.

test("the right password goes to the shop, with a cookie no script can read", async ({ page }) => {
  const person = await newPerson({ shops: [SHOP] });
  await page.goto("/signin");
  await fillSignIn(page, person.email);
  await expect(page).toHaveURL("/home");

  const cookie = await sessionCookie(page);
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
  const kept = Buffer.from(cookie!.value.slice("base64-".length), "base64url").toString();
  expect(kept).not.toContain(person.email);
  expect(await page.evaluate(() => [document.cookie, ...Object.values({ ...localStorage, ...sessionStorage })].join())).not.toContain("kitabo-session");
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test("someone without a shop goes to set one up", async ({ page }) => {
  const person = await newPerson();
  await page.goto("/signin");
  await fillSignIn(page, person.email);
  await expect(page).toHaveURL("/setup");
});

test("afterwards it goes where they were, and never to another site", async ({ page }) => {
  const person = await newPerson({ shops: [SHOP] });
  await page.goto("/signin?next=%2Fconnect");
  await fillSignIn(page, person.email);
  await expect(page).toHaveURL("/connect");

  for (const next of ["//evil.example", "https://evil.example/", "/\\evil.example", "/home/../preview"]) {
    await page.context().clearCookies();
    await page.goto(`/signin?next=${encodeURIComponent(next)}`);
    await fillSignIn(page, person.email);
    await expect(page).toHaveURL("/home");
  }
});

test("a wrong password is said at the field, and the email stays", async ({ page }) => {
  const person = await newPerson();
  await page.goto("/signin");
  await fillSignIn(page, person.email, "not-the-password");
  const password = page.getByLabel("Password", { exact: true });
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute("aria-invalid", "true");
  await expect(password).toHaveAccessibleDescription(/That email or password isn’t right/);
  await expect(page.getByLabel("Email")).toHaveValue(person.email);
  expect(await sessionCookie(page)).toBeUndefined();
});

test("an unknown email gets the very same message", async ({ page }) => {
  await page.goto("/signin");
  await fillSignIn(page, "nobody@example.test");
  await expect(page.getByLabel("Password", { exact: true })).toHaveAccessibleDescription(/That email or password isn’t right/);
});

test("empty fields are named before anything is sent", async ({ page }) => {
  let sent = 0;
  page.on("request", (r) => void (sent += r.url().includes("/auth/v1/") ? 1 : 0));
  await page.goto("/signin");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Email")).toBeFocused();
  await expect(page.getByLabel("Email")).toHaveAccessibleDescription(/Enter your email, like name@example.com/);
  await page.getByLabel("Email").fill("nakato@example.test");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAccessibleDescription("Enter your password");
  expect(sent).toBe(0);
});

for (const [auth, message] of [["busy", /Too many tries/], ["down", /can’t sign you in right now/]] as const) {
  test(`when Auth is ${auth}, it says so in an alert`, async ({ page }) => {
    const person = await newPerson({ auth });
    await page.goto("/signin");
    await fillSignIn(page, person.email);
    await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue(PASSWORD);
  });
}

test("with no connection, it says so and keeps what was typed", async ({ page }) => {
  const person = await newPerson();
  await page.goto("/signin");
  await page.route(`${BACKEND}/auth/**`, (route) => route.abort());
  await fillSignIn(page, person.email);
  await expect(page.getByRole("alert").filter({ hasText: /Check your connection/ })).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(person.email);
});

test("the password can be shown and hidden", async ({ page }) => {
  await page.goto("/signin");
  const field = page.getByLabel("Password", { exact: true });
  await field.fill("secret");
  await expect(field).toHaveAttribute("type", "password");
  const show = page.getByRole("button", { name: "Show password" });
  await show.click();
  await expect(show).toHaveAttribute("aria-pressed", "true");
  await expect(field).toHaveAttribute("type", "text");
  await show.click();
  await expect(field).toHaveAttribute("type", "password");
});

test("the code that sends a password is fetched only when the form is used", async ({ page }) => {
  let bytes = 0;
  page.on("response", async (r) => {
    if (r.url().endsWith(".js")) bytes += (await r.request().sizes()).responseBodySize;
  });
  await page.goto("/signin", { waitUntil: "networkidle" });
  const before = bytes;
  await page.getByLabel("Email").focus();
  await expect.poll(() => bytes - before).toBeGreaterThan(15_000);
  expect(bytes - before).toBeLessThan(30_000);
});

test("a tap before the code is ready never puts the password in an address", async ({ page }) => {
  const person = await newPerson({ shops: [SHOP] });
  const addresses: string[] = [];
  page.on("request", (r) => void addresses.push(r.url()));
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/*.js", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/signin", { waitUntil: "commit" });
  await fillSignIn(page, person.email);
  await page.waitForTimeout(300); // long enough for a plain form to have been sent
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe("/signin");
  release();
  await expect(page).toHaveURL("/home");
  expect(addresses.filter((a) => a.includes(encodeURIComponent(PASSWORD)) || a.includes("password="))).toEqual([]);
});

test("a made-up session is not kept, and does not end the one that is there", async ({ page, baseURL }) => {
  const person = await newPerson({ shops: [SHOP] });
  await signedIn(page.context(), baseURL!, person.email);
  const kept = (await sessionCookie(page))!.value;
  await page.route(`${BACKEND}/auth/v1/token**`, (route) =>
    route.fulfill({ json: { access_token: "a.b.c", refresh_token: "made-up", token_type: "bearer", expires_in: 3600, expires_at: 4e9, user: { id: "x" } }, headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.goto("/signin?next=%2Fconnect&again=1");
  await fillSignIn(page, person.email);
  await expect(page.getByRole("alert").filter({ hasText: /can’t sign you in right now/ })).toBeVisible();
  expect((await sessionCookie(page))!.value).toBe(kept);
  expect((await person.now()).sessions).toBe(1);
});

test("signing in again ends the session it replaces", async ({ page, baseURL }) => {
  const person = await newPerson({ shops: [SHOP] });
  await signedIn(page.context(), baseURL!, person.email);
  await page.goto("/signin?next=%2Fconnect&again=1");
  await fillSignIn(page, person.email);
  await expect(page).toHaveURL("/connect");
  expect((await person.now()).sessions).toBe(1);
});

test("someone who is signed in does not see the form", async ({ page, baseURL }) => {
  const person = await newPerson({ shops: [SHOP] });
  await signedIn(page.context(), baseURL!, person.email);
  await page.goto("/signin");
  await expect(page).toHaveURL("/home");
});

test.describe("Google", () => {
  const as = (email: string) => ({ name: "google-as", value: email, url: BACKEND });

  test("signs in and goes where they were", async ({ page }) => {
    const person = await newPerson({ shops: [SHOP] });
    await page.context().addCookies([as(person.email)]);
    await page.goto("/signin?next=%2Fconnect");
    await page.getByRole("link", { name: "Continue with Google" }).click();
    await expect(page).toHaveURL("/connect");
    expect(await sessionCookie(page)).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
    const others = (await page.context().cookies(new URL("/auth/callback/google", page.url()).href)).filter((c) => c.name !== "kitabo-session" && c.name !== "google-as");
    // What is left of the one-time secret is spent, and gone within the hour.
    for (const c of others) {
      expect(c.name).toMatch(/-code-verifier$/);
      expect(c.httpOnly).toBe(true);
      expect(c.expires).toBeLessThanOrEqual(Date.now() / 1000 + 3600);
    }
  });

  test("when the person says no, Sign in says so", async ({ page }) => {
    await page.goto("/auth/google");
    await expect(page).toHaveURL("/signin?note=google");
    await expect(page.getByText("Google didn’t sign you in")).toBeVisible();
  });

  test("a code from someone else's browser signs nobody in", async ({ page }) => {
    await page.goto("/auth/callback/google?code=11111111-1111-4111-8111-111111111111");
    await expect(page).toHaveURL("/signin?note=google");
    expect(await sessionCookie(page)).toBeUndefined();
  });

  test("its answers are never kept by a cache", async ({ request }) => {
    for (const path of ["/auth/google", "/auth/callback/google"]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status()).toBe(303);
      expect(response.headers()["cache-control"]).toContain("no-store");
    }
    expect((await request.get("/auth/callback/elsewhere")).status()).toBe(404);
  });
});

test("nothing private reaches the server's log", async ({ page }, info) => {
  const person = await newPerson({ shops: [SHOP] });
  await page.context().addCookies([{ name: "google-as", value: person.email, url: BACKEND }]);
  await page.goto("/signin");
  await fillSignIn(page, person.email, "wrong-one");
  await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
  await fillSignIn(page, person.email);
  await expect(page).toHaveURL("/home");
  const byPassword = (await sessionCookie(page))!.value;
  await page.goto("/auth/callback/google?code=22222222-2222-4222-8222-222222222222"); // this one is logged
  await page.goto("/auth/google");
  await expect(page).toHaveURL("/home");

  const port = new URL(info.project.use.baseURL!).port;
  const log = readFileSync(join(import.meta.dirname, "..", ".next", `e2e-${port}.log`), "utf8");
  expect(log).toContain("sign in by google"); // it is the right log
  const tokens = [byPassword, (await sessionCookie(page))!.value].map((v) => JSON.parse(Buffer.from(v.slice(7), "base64url").toString()) as { access_token: string; refresh_token: string });
  for (const secret of [person.email, PASSWORD, "wrong-one", "22222222-2222", ...tokens.flatMap((t) => [t.access_token, t.refresh_token])]) expect(log).not.toContain(secret);
});
