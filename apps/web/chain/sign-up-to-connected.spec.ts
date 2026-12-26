import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { API_LOG, CHAIN } from "../../../playwright.chain.config.ts";

// A new owner's whole path with nothing of ours replaced (F04 step 11). Only Meta is played, by
// apps/api/test/system/chain/server.ts.

const RUN = randomBytes(4).toString("hex");
const EMAIL = `owner-${RUN}@example.test`;
/** The longest password Auth takes: 72 characters (V255). */
const PASSWORD = `Aa1-${RUN}`.padEnd(72, "x");
const SECOND = `Bb2-${RUN}-new`;
const SHOP = `Chain Duka ${RUN}`;

type Sent = { body: string; buttons: { id: string; title: string }[] };
async function phone(message: { text: string } | { tap: Sent["buttons"][number] }) {
  const response = await fetch(`${CHAIN.api}/test/phone`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(message) });
  const answer = (await response.json()) as { status: number; sent: Sent[]; refused: string[] };
  expect(answer.status).toBe(200);
  expect(answer.refused).toEqual([]);
  return answer.sent.at(-1)!;
}
const mail = async (count: number) => ((await (await fetch(`${CHAIN.api}/test/mail?to=${encodeURIComponent(EMAIL)}&count=${count}`)).json()) as { link: string }).link;
const signIn = async (page: Page, password: string) => {
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
};
const signOut = async (page: Page) => {
  await page.getByRole("button", { name: `${SHOP}, shop menu` }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/signin");
};

test.afterAll(() => fetch(`${CHAIN.api}/test/clean`, { method: "POST" }));

test("sign up, confirm, set up, connect; then sign in again, and reset the password", async ({ page }) => {
  let code = "";
  const sessions = new Set<string>();
  /** The session as the browser holds it: real tokens are long, so it comes in numbered pieces. */
  const keep = async () => {
    const pieces = (await page.context().cookies()).filter((c) => /^kitabo-session(\.\d+)?$/.test(c.name)).sort((a, b) => a.name.localeCompare(b.name));
    expect(pieces.length).toBeGreaterThan(0);
    for (const c of pieces) expect(c).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
    sessions.add(pieces.map((c) => c.value).join(""));
  };

  await test.step("sign up, and confirm from the email", async () => {
    await page.goto("/signup");
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Create your account" }).click();
    await expect(page).toHaveURL("/check-email");
    await page.goto(await mail(1));
    await expect(page).toHaveURL("/setup");
    await keep();
  });

  await test.step("set up the shop, and get a code without signing in again (D4)", async () => {
    await page.getByLabel("Shop name").fill(SHOP);
    await page.locator("label", { hasText: "MTN" }).click();
    await page.locator("label", { hasText: "I agree to the terms" }).click();
    await page.getByRole("button", { name: "Set up my shop" }).click();
    await expect(page).toHaveURL("/connect");
    await expect(page.getByText(/^Expires in/)).toBeVisible();
  });

  await test.step("send the code from the phone, say yes, and see it here", async () => {
    const written = new URL((await page.getByRole("link", { name: "Open WhatsApp" }).getAttribute("href"))!).searchParams.get("text")!;
    code = written.replace("Connect ", "");
    const question = await phone({ text: written });
    await expect(page.getByRole("heading", { name: "Say yes on your phone" })).toBeVisible();
    await expect(page.getByText(question.body, { exact: true })).toBeVisible(); // word for word what the bot asks
    await phone({ tap: question.buttons.find((b) => b.id.endsWith(":y"))! });
    await expect(page.getByRole("heading", { name: "You’re ready to start" })).toBeVisible();
    await page.getByRole("link", { name: "Go to Home" }).click();
    await expect(page.getByRole("heading", { name: "What you earn will show here" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Connect your WhatsApp" })).toHaveCount(0);
  });

  await test.step("sign out, and in again with the password", async () => {
    await signOut(page);
    await signIn(page, "Wrong-password-1");
    await expect(page.getByText("That email or password isn’t right.")).toBeVisible();
    await signIn(page, PASSWORD);
    await expect(page).toHaveURL("/home");
    await keep();
    await signOut(page);
  });

  await test.step("reset the password from the email, and sign in with the new one", async () => {
    await page.goto("/reset");
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByRole("button", { name: "Send me a link" }).click();
    await expect(page).toHaveURL("/check-email");
    await page.goto(await mail(2));
    await expect(page).toHaveURL("/new-password");
    await page.getByLabel("New password").fill(SECOND);
    await page.getByRole("button", { name: "Save my new password" }).click();
    await expect(page).toHaveURL("/home");
    await signOut(page);
    await signIn(page, SECOND);
    await expect(page).toHaveURL("/home");
    await keep();
  });

  await test.step("no log holds an address, a password, a code or a session (invariant 12)", () => {
    const root = join(import.meta.dirname, "..", "..", "..");
    const logs = { api: readFileSync(join(root, API_LOG), "utf8"), web: readFileSync(join(root, "apps", "web", ".next", "e2e-3200.log"), "utf8") };
    expect(logs.api).toContain("wa_connect"); // the log is this run's
    const tokens = [...sessions].map((v) => Buffer.from(v.replace("base64-", ""), "base64url").toString()).flatMap((v) => [...v.matchAll(/"(?:access|refresh)_token":"([^"]+)"/g)].map((m) => m[1]!));
    expect(tokens.length).toBeGreaterThanOrEqual(4);
    for (const secret of [EMAIL, PASSWORD, SECOND, code, code.replace("-", ""), ...tokens]) {
      for (const [where, text] of Object.entries(logs)) expect(text.includes(secret), `${where} log`).toBe(false);
    }
  });
});
