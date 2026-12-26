import { expect, type Page, test } from "@playwright/test";
import { BACKEND } from "../../../playwright.config.ts";
import { OPEN_PAGES, PREVIEW_PAGES } from "./pages.ts";

/** Everything the browser blocked because of the CSP. */
function violations(page: Page): string[] {
  const blocked: string[] = [];
  page.on("console", (m) => {
    if (/content security policy/i.test(m.text())) blocked.push(m.text());
  });
  return blocked;
}

const nonceOf = (csp: string | undefined) => /'nonce-([^']+)'/.exec(csp ?? "")?.[1];

test("pages carry a strict CSP with a fresh nonce", async ({ request }) => {
  const [a, b] = [await request.get("/"), await request.get("/")];
  const csp = a.headers()["content-security-policy"];
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain(`connect-src 'self' ${BACKEND};`);
  expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|ws:/);
  expect(nonceOf(csp)?.length).toBeGreaterThanOrEqual(22); // 128 bits
  expect(nonceOf(b.headers()["content-security-policy"])).not.toBe(nonceOf(csp));
});

for (const path of ["/", "/no-such-page"]) {
  test(`every response carries the other security headers: ${path}`, async ({ request }) => {
    const h = (await request.get(path)).headers();
    expect(h["strict-transport-security"]).toMatch(/max-age=31536000/);
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["permissions-policy"]).toMatch(/camera=\(\), microphone=\(\)/);
    expect(h["x-powered-by"]).toBeUndefined();
  });
}

for (const path of [...OPEN_PAGES, ...PREVIEW_PAGES, "/no-such-page"]) {
  test(`nothing on the page itself is blocked by the CSP: ${path}`, async ({ page }) => {
    const blocked = violations(page);
    await page.goto(path, { waitUntil: "networkidle" });
    expect(blocked).toEqual([]);
  });
}

test("a script that slipped into the page's HTML doesn't run", async ({ page }) => {
  // What a counterparty name would do if escaping ever failed (SEC-12).
  const payload = `<script>window.pwned = "inline"</script><img src="x" onerror="window.pwned = 'handler'">`;
  await page.route("/", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace("</h1>", `</h1>${payload}`);
    expect(body).toContain(payload);
    await route.fulfill({ response, body });
  });
  const blocked = violations(page);
  await page.goto("/", { waitUntil: "networkidle" });
  expect(await page.evaluate(() => (window as { pwned?: string }).pwned)).toBeUndefined();
  expect(blocked.length).toBeGreaterThanOrEqual(2);
});
