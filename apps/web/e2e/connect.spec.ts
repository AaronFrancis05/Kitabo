import { expect, type Page, test } from "@playwright/test";
import { newPerson, SHOP, signedIn } from "./people.ts";

// Connect your WhatsApp (F04 step 9).

const CODE = /^[0-9A-Z]{4}-[0-9A-Z]{4}$/;
const shown = (page: Page) => page.getByText(CODE);
const title = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

/** Someone with a shop, on Connect. With a code unless `code` is false. */
async function open(page: Page, baseURL: string | undefined, over: Parameters<typeof newPerson>[0] = {}, code = true) {
  const person = await newPerson({ shops: [SHOP], ...over });
  await signedIn(page.context(), baseURL!, person.email);
  await page.goto("/connect");
  if (code) {
    await page.getByRole("button", { name: "Get a code" }).click();
    await expect(shown(page)).toBeVisible();
  }
  return person;
}

test("from a code to connected, each change said once", async ({ page, baseURL }) => {
  test.setTimeout(45_000); // it waits for several answers, 3 s apart
  const person = await open(page, baseURL);
  await expect(title(page, "Connect your WhatsApp")).toBeVisible();
  await expect(page.getByText("Expires in 10 min")).toBeVisible();
  const link = page.getByRole("link", { name: "Open WhatsApp" });
  await expect(link).toHaveAttribute("href", new RegExp(`^https://wa\\.me/256700000000\\?text=Connect%20${await shown(page).textContent()}$`));

  await page.evaluate(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver(() => {
      const text = [...document.querySelectorAll("[role=status]")].map((s) => s.textContent).join("");
      if (text && text !== said.at(-1)) said.push(text);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await person.change({ connect: { status: "confirming" } });
  await expect(title(page, "Say yes on your phone")).toBeVisible();
  const [first] = person.email;
  await expect(page.getByText(`Connect this WhatsApp to the Kitabo account ${first}•••@example.test (shop: Sample Shop)? Only say yes if this is your own account.`)).toBeVisible();
  await expect(page.getByRole("button", { name: /code/ })).toHaveCount(0);
  await page.waitForTimeout(3_500); // one more answer that changes nothing
  await person.change({ connect: { status: "connected" }, phone: "2567XXXXX000" });
  await expect(title(page, "You’re ready to start")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([
    "Say yes on your phone. Kitabo has sent you this question in WhatsApp. Tap Yes, connect.",
    "You’re ready to start. Connected. Send a statement or a voice note.",
  ]);
  await expect(page.getByRole("link", { name: "Go to Home" })).toHaveAttribute("href", "/home");
  await expect(link).toHaveAttribute("href", "https://wa.me/256700000000"); // no old code in the message
  await page.reload();
  await expect(title(page, "You’re ready to start")).toBeVisible();
});

test("a reload keeps the code, and so does a dropped tab", async ({ page, baseURL }) => {
  const person = await open(page, baseURL);
  const code = (await shown(page).textContent())!;
  await page.reload();
  await expect(shown(page)).toHaveText(code);
  const again = await page.context().newPage();
  await page.close();
  await again.goto("/connect");
  await expect(shown(again)).toHaveText(code);
  expect((await person.now()).calls.filter((c) => c === "POST /v1/whatsapp/connect")).toHaveLength(1);
});

test("the code is not a heading, is read letter by letter, and can be copied", async ({ page, baseURL, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const code = (await shown(page).textContent())!;
  await expect(page.getByRole("heading", { name: code })).toHaveCount(0);
  await expect(page.getByText([...code.replace("-", "")].join(" "), { exact: true })).toBeAttached();
  await page.getByRole("button", { name: "Copy code" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Code copied" })).toBeAttached();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
});

test("a new code takes the place of the old one, and is said", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const old = (await shown(page).textContent())!;
  const button = page.getByRole("button", { name: "Get a new code" });
  await button.click();
  await expect(shown(page)).not.toHaveText(old);
  const letters = [...(await shown(page).textContent())!.replace("-", "")].join(" ");
  await expect(page.getByRole("status").filter({ hasText: `Your new code is ${letters}` })).toBeAttached();
  await expect(button).toBeFocused();
});

test("a form that names someone else's shop still gets a code for the person's own", async ({ page, baseURL }) => {
  await open(page, baseURL, {}, false);
  const other = crypto.randomUUID();
  await newPerson({ shops: [{ ...SHOP, business_id: other }] });
  const button = page.getByRole("button", { name: "Get a code" });
  await button.evaluate((el, id) => {
    const field = Object.assign(document.createElement("input"), { type: "hidden", name: "business_id", value: id });
    (el as HTMLButtonElement).form!.append(field);
  }, other);
  await button.click();
  await expect(shown(page)).toBeVisible(); // the API answers 404 for a shop that isn't theirs
});

test("the end of a code is said, with a new one a tap away", async ({ page, baseURL }) => {
  const person = await newPerson({ shops: [SHOP], connect: { id: "", status: "expired", left: 5 } });
  await signedIn(page.context(), baseURL!, person.email);
  await page.goto("/connect");
  await page.getByRole("button", { name: "Get a code" }).click();
  await expect(page.getByText("Expires in less than a minute")).toBeVisible();
  await expect(title(page, "This code has expired")).toBeVisible({ timeout: 12_000 });
  await expect(page.getByRole("status").filter({ hasText: "This code has expired" })).toBeAttached();
  await page.reload();
  await expect(title(page, "This code has expired")).toBeVisible();
  await person.change({ connect: { left: 600 } });
  await page.getByRole("button", { name: "Get a new code" }).click();
  await expect(shown(page)).toBeVisible();
});

test("No in WhatsApp links nothing", async ({ page, baseURL }) => {
  const person = await open(page, baseURL);
  await person.change({ connect: { status: "declined" } });
  await expect(title(page, "OK, not connected")).toBeVisible();
  await page.getByRole("button", { name: "Get a new code" }).click();
  await expect(shown(page)).toBeVisible();
});

test("15 minutes after signing in it asks to sign in again, and comes back", async ({ page, baseURL }) => {
  const person = await open(page, baseURL, { signedInAgoS: 901 }, false);
  await page.getByRole("button", { name: "Get a code" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Sign in again to connect" });
  await expect(dialog.getByRole("button", { name: "Not now" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Get a code" }).click();
  await dialog.getByRole("link", { name: "Sign in again" }).click();
  await person.change({ signedInAgoS: 0 });
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill("Kitabo-2026!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/connect");
  await page.getByRole("button", { name: "Get a code" }).click();
  await expect(shown(page)).toBeVisible();
});

test("too many codes, and an API that is down, are said in an alert", async ({ page, baseURL }) => {
  const person = await open(page, baseURL, { codesLeft: 1 });
  const code = (await shown(page).textContent())!;
  await page.getByRole("button", { name: "Get a new code" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Too many codes. Try again in 15 minutes." })).toBeVisible();
  await expect(shown(page)).toHaveText(code);
  await person.change({ api: "down" });
  await page.waitForTimeout(3_500); // the page keeps asking, and keeps what it shows
  await expect(shown(page)).toHaveText(code);
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "Kitabo can’t be reached" })).toBeVisible();
});

test("it asks only while the page is on screen, and at once on coming back", async ({ page, baseURL }) => {
  await open(page, baseURL);
  let asked = 0;
  page.on("request", (r) => void (asked += r.url().endsWith("/connect/status") ? 1 : 0));
  const hide = (hidden: boolean) => page.evaluate((h) => {
    Object.defineProperty(document, "hidden", { value: h, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  await hide(true);
  await page.waitForTimeout(6_500);
  expect(asked).toBe(0);
  const back = page.waitForRequest("**/connect/status", { timeout: 1_000 });
  await hide(false);
  await back;
});

test("a computer shows Kitabo's number and a QR code of the same link", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, baseURL);
  await expect(page.getByText("+256 700 000 000")).toBeVisible();
  const qr = page.getByRole("img", { name: /^QR code/ });
  await expect(qr).toBeVisible();
  const href = await page.getByRole("link", { name: "Open WhatsApp" }).getAttribute("href");
  const read = await page.evaluate(async (svg) => {
    const Detector = (window as unknown as { BarcodeDetector?: new (o: object) => { detect: (i: ImageBitmapSource) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!Detector) return "no detector";
    const image = new Image();
    image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: 480, height: 480 });
    const pen = canvas.getContext("2d")!;
    pen.fillStyle = "white";
    pen.fillRect(0, 0, 480, 480);
    pen.drawImage(image, 60, 60, 360, 360);
    return (await new Detector({ formats: ["qr_code"] }).detect(canvas))[0]?.rawValue;
  }, (await qr.evaluate((el) => el.outerHTML)).replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"'));
  console.log(`  QR code read: ${read === href}${read === "no detector" ? " (this Chrome has no reader)" : ""}`);
  if (read !== "no detector") expect(read).toBe(href);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(qr).toBeHidden();
  await expect(page.getByText("+256 700 000 000")).toBeHidden();
});

test("the code is in no address and no script can read its cookie", async ({ page, baseURL }) => {
  const addresses: string[] = [];
  page.on("request", (r) => void addresses.push(r.url()));
  await open(page, baseURL);
  const code = (await shown(page).textContent())!;
  await page.waitForRequest("**/connect/status");
  expect(addresses.filter((a) => a.includes(code))).toEqual([]);
  expect(await page.evaluate(() => document.cookie)).toBe("");
  const answer = await page.request.get("/connect/status");
  expect(answer.headers()["cache-control"]).toContain("no-store");
  expect(await answer.text()).not.toContain(code);
});

test("without a session it goes to Sign in and back; without a shop, to setup", async ({ page, baseURL }) => {
  await page.goto("/connect");
  await expect(page).toHaveURL("/signin?next=%2Fconnect");
  expect((await page.request.get("/connect/status")).status()).toBe(200); // no code, nothing told
  await open(page, baseURL, { shops: [] }, false);
  await expect(page).toHaveURL("/setup");
});

test("staff, who have no Home, go on to Transactions", async ({ page, baseURL }) => {
  await open(page, baseURL, { shops: [{ ...SHOP, role: "staff" }], phone: "2567XXXXX123" }, false);
  await expect(title(page, "You’re ready to start")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to Transactions" })).toHaveAttribute("href", "/transactions");
});
