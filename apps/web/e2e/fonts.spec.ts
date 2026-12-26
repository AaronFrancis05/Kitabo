import { expect, type Page, test } from "@playwright/test";

const LATIN = 52_496; // bytes (V232)
const LATIN_EXT = 42_656;

/** Sizes of the font files the page downloads, filled in as they arrive. */
function fontSizes(page: Page): number[] {
  const sizes: number[] = [];
  page.on("response", async (r) => {
    if (r.url().endsWith(".woff2")) sizes.push((await r.body()).length);
  });
  return sizes;
}

const widths = (page: Page, className: string, texts: string[]) =>
  page.evaluate(
    ([cls, list]) => {
      return list.map((text) => {
        const el = document.createElement("span");
        el.className = cls;
        el.textContent = text;
        el.style.position = "absolute";
        el.style.whiteSpace = "nowrap";
        document.body.append(el);
        const { width } = el.getBoundingClientRect();
        el.remove();
        return width;
      });
    },
    [className, texts] as const,
  );

test("a page in English downloads one font file, and uses it", async ({ page }) => {
  const sizes = fontSizes(page);
  await page.goto("/", { waitUntil: "networkidle" });
  expect(sizes).toEqual([LATIN]);
  const used = await page.evaluate(() => {
    const family = getComputedStyle(document.body).getPropertyValue("--font-literata").split(",")[0] ?? "";
    return document.fonts.check(`500 28px ${family}`);
  });
  expect(used).toBe(true);
});

test("the page asks for that file before anything else, and not for the second one", async ({ request }) => {
  // Next sends the preload as a header, so the browser sees it before the HTML.
  const link = (await request.get("/")).headers()["link"] ?? "";
  expect(link.match(/\.woff2/g)).toHaveLength(1);
  expect(link).toMatch(/literata_latin-[^>]+>; rel=preload; as="font"/);
});

test("Luganda's ŋ brings in the second file and is drawn in Literata", async ({ page }) => {
  const sizes = fontSizes(page);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(() => document.querySelector("h1")?.append(" ŋ"));
  await expect.poll(() => sizes).toEqual([LATIN, LATIN_EXT]);
  const [literata, times] = await page.evaluate(async () => {
    await document.fonts.ready;
    const measure = (family: string) => {
      const el = document.createElement("span");
      el.textContent = "ŋŋŋŋ";
      el.style.fontFamily = family;
      el.style.fontSize = "100px";
      el.style.position = "absolute";
      document.body.append(el);
      const { width } = el.getBoundingClientRect();
      el.remove();
      return width;
    };
    return [measure("var(--type-family)"), measure(`var(--font-literata), Georgia, serif`)];
  });
  expect(literata).not.toBe(times);
});

for (const size of ["xl", "l", "m", "s"]) {
  test(`amounts with the same number of digits are equally wide (money-${size})`, async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const w = await widths(page, `type-money-${size}`, ["UGX 652,000", "UGX 111,111", "UGX 300,000"]);
    expect(w[0]).toBeGreaterThan(50);
    expect(Math.max(...w) - Math.min(...w)).toBeLessThan(0.05);
  });
}

test("a 9-digit amount at the largest app size fits a card on a 360 px phone", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  const [w = Infinity] = await widths(page, "type-money-xl", ["UGX 150,000,000"]);
  expect(w).toBeLessThanOrEqual(296); // V134
});

test("text doubles when the reader doubles their text size", async ({ page }) => {
  await page.goto("/signin"); // its title is the size of an app page
  const size = () => page.locator("h1").evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).lineHeight]);
  expect(await size()).toEqual(["28px", "36px"]);
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  expect(await size()).toEqual(["56px", "72px"]);
});
