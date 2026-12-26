import { expect, type Page, test } from "@playwright/test";
import { OPEN_PAGES, PREVIEW_PAGES, SIGNED_IN_PAGES } from "./pages.ts";
import { signInFor } from "./people.ts";

// a11y-spec line 8 and DESIGN.md "Large text": every part, on every width, in every way text grows.
const WIDTHS = [320, 360, 390, 1280];
const SPACING = "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }";

/** What is wrong with the page as it is drawn now: too wide, or something cut that must stay whole. */
const faults = (page: Page, whole: boolean) =>
  page.evaluate((whole) => {
    const found: string[] = [];
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > innerWidth) found.push(`the page is ${document.documentElement.scrollWidth} wide`);
    const seen = (el: Element) => el.checkVisibility() && el.getBoundingClientRect().width > 1;
    for (const money of document.querySelectorAll("[data-length] > [aria-hidden]")) {
      if (!seen(money)) continue;
      for (let box = money.parentElement; box && box !== document.body; box = box.parentElement) {
        if (getComputedStyle(box).overflowX === "visible") continue;
        const outer = box.getBoundingClientRect(), inner = money.getBoundingClientRect();
        if (inner.right > outer.right + 1 || inner.left < outer.left - 1 || inner.bottom > outer.bottom + 1) found.push(`cut amount: ${money.textContent}`);
      }
      const { left, right } = money.getBoundingClientRect();
      if (left < 0 || right > width + 1) found.push(`amount off the page: ${money.textContent}`);
    }
    if (whole) {
      for (const el of document.querySelectorAll("main *")) {
        const style = getComputedStyle(el);
        if (style.overflowX !== "hidden" || !seen(el) || !el.textContent) continue;
        if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2) found.push(`cut text: ${el.textContent.slice(0, 60)}`);
      }
    }
    return found;
  }, whole);

for (const path of [...PREVIEW_PAGES, ...OPEN_PAGES, ...SIGNED_IN_PAGES]) {
  test(`${path} holds at 320 to 1280 px, with large text, wide spacing and longer words`, async ({ page, baseURL }, info) => {
    test.setTimeout(60_000);
    await signInFor(path, page.context(), baseURL);
    await page.goto(path, { waitUntil: "networkidle" });
    if (path === "/connect") {
      await page.getByRole("button", { name: "Get a code" }).click();
      await page.getByText(/^Expires in/).waitFor(); // with the code, the QR code and Kitabo's number
    }
    const check = async (what: string, widths: number[], whole = false) => {
      for (const width of widths) {
        await page.setViewportSize({ width, height: 844 });
        expect.soft(await faults(page, whole), `${what} at ${width} px`).toEqual([]);
        if (process.env.SHOTS) await page.screenshot({ path: info.outputPath(`${what}-${width}.png`), fullPage: true });
      }
    };
    await check("as designed", WIDTHS);

    await page.evaluate((css) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      document.adoptedStyleSheets = [sheet];
    }, SPACING);
    await check("wide spacing", [320, 1280]);
    await page.evaluate(() => (document.adoptedStyleSheets = []));

    // At 200% on the narrowest phones we design for. (320 px at 200% is WCAG's 160 px, which it doesn't ask for.)
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    await check("200% text", [360, 390, 1280], true);
    await page.evaluate(() => (document.documentElement.style.fontSize = ""));

    // Luganda runs longer. Everything but figures grows by 40%.
    await page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const text = node.data.trim();
        if (/[a-z]{3}/.test(text) && !node.parentElement!.closest("[data-length], script")) node.data = `${text} ${text.slice(0, Math.ceil(text.length * 0.4)).trim()}`;
      }
    });
    await check("40% longer", [320, 390, 1280]);
  });
}
