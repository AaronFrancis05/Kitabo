import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { newPerson, SHOP, signedIn } from "./people.ts";

// Compared as they stand in the repo, so the page, the deck and the drawn screens can't drift apart.
const repo = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const deck = repo("design/d6/landing-copy.md");
const { home, proofs } = JSON.parse(repo("design/d6/strings.json")) as {
  home: { week: string; amount: string; money_in: string; money_out: string; waiting: { line: string } };
  proofs: { t43: { amount: string; who: string; details: string; category: string; source: string; where: string; lines: string[][]; balance: string; checks: string[] } };
};
const proof = proofs.t43;

const flat = (text: string) => text.replace(/[\s\u00a0]+/g, " ").trim();
/** A minus sign on the page, a hyphen in strings.json. */
const plain = (text: string) => flat(text).replaceAll("\u2212", "-");

/** Notes about the page, and the video and film that aren't there yet (D5). */
const NOT_ON_THE_PAGE = /^(Shown: |Sign in\. The button sits |The three problems are |Bot message |\[Play the film\]$|Pause video|Phone: )/;

/** Every sentence of the deck that belongs on the page, without its marks and its sources. */
function deckSentences(): string[] {
  const page = deck.slice(deck.indexOf("## Top bar"), deck.indexOf("## Shot list"));
  return page
    .split("\n")
    .filter((line) => line && !line.startsWith("## "))
    .flatMap((line) => {
      const bare = line.replace(/ \*\([^)]*(\([^)]*\)[^)]*)*\)\*$/, "").replace(/^(> |\d+\. |Caption: |Label: )/, "");
      const heading = /^\*\*#+ (.+)\*\*$/.exec(bare)?.[1];
      const question = /^\*\*([^[].+?)\*\* (.+)$/.exec(bare);
      if (heading) return [heading];
      if (question) return [question[1]!, question[2]!];
      return bare.replaceAll("**", "").replace(/^· /, "").split(" · ");
    })
    .map((s) => flat(s.replace(/^\*|\*$/g, "")))
    .filter((s) => !NOT_ON_THE_PAGE.test(s))
    .map((s) => s.replace(/^\[(.+)\]$/, "$1"));
}

/** What someone sees in there: one entry for each piece of text, without what only a screen reader gets. */
const texts = async (within: Locator) =>
  (
    await within.evaluate((root) => {
      const found: string[] = [];
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const el = n.parentElement!;
        if (!n.textContent?.trim() || !el.checkVisibility() || el.closest("next-route-announcer")) continue;
        if (!["absolute", "fixed"].includes(getComputedStyle(el).position) || el.offsetWidth > 1) found.push(n.textContent);
      }
      return found;
    })
  ).map(plain);
const seen = async (within: Locator) => (await texts(within)).join(" ");

test("every sentence of the approved copy is on the page", async ({ page }) => {
  await page.goto("/");
  const all = (await texts(page.locator("body"))).join("\n");
  const sentences = deckSentences();
  expect(sentences.length).toBeGreaterThan(60); // the deck was read
  expect(sentences.filter((s) => !all.includes(s))).toEqual([]);
  await expect(page).toHaveTitle(flat(/^- Title: (.+)$/m.exec(deck)![1]!));
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", flat(/^- Description: (.+)$/m.exec(deck)![1]!));
});

test("the page says nothing that isn't in the copy or the sample shop", async ({ page }) => {
  await page.goto("/");
  const allowed = [
    ...deckSentences(),
    ...Object.values(home).flatMap((v) => (typeof v === "string" ? [v] : [v.line])),
    ...[proof.amount, proof.who, proof.details, proof.category, proof.source, proof.where, proof.balance, ...proof.checks, ...proof.lines.flat()],
    ...["K", "Business account", "Mon 21 Dec", "08:00", "Sat 19 Dec", "What Kitabo checked", `From your ${proof.source}`], // D7 and D5's parts
  ].map(plain);
  const known = allowed.join("\n");
  expect((await texts(page.locator("body"))).filter((t) => !known.includes(t))).toEqual([]);
});

test("the figures are the sample shop's, in the message, the books and the proof", async ({ page }) => {
  await page.goto("/");
  const message = page.getByRole("figure");
  for (const line of [`Your week, ${home.week}`, `You earned ${home.amount}`, `Money in: ${home.money_in}`, `Money out: ${home.money_out}`, home.waiting.line]) {
    await expect(message.getByText(line, { exact: true })).toBeVisible();
  }
  const row = page.getByRole("link", { name: proof.who });
  expect(await seen(row)).toContain(plain(proof.amount));

  const example = page.locator("#proof-example");
  const text = await seen(example);
  for (const part of [proof.amount, proof.who, proof.details, proof.source, proof.where, proof.balance, ...proof.checks]) expect(text).toContain(plain(part));
  const lines = await Promise.all((await example.locator("ul").first().getByRole("listitem").all()).map(seen));
  expect(lines.map((l) => l.replace(` ${plain(proof.balance)}`, ""))).toEqual(proof.lines.map((l) => plain(l.join(" "))));
  await expect(example.locator('[aria-current="true"]')).toContainText(proof.who);
});

test("the tax text is labelled as an estimate", async ({ page }) => {
  await page.goto("/");
  const tax = page.getByRole("heading", { name: "When tax time comes" }).locator("..");
  await expect(tax.getByText("Estimate, not tax advice", { exact: true })).toBeVisible();
});

test("every link leads somewhere", async ({ page, request, baseURL }) => {
  await page.goto("/");
  const hrefs = await page.locator("a").evaluateAll((els) => els.map((a) => a.getAttribute("href") ?? ""));
  expect(hrefs.length).toBeGreaterThan(9);
  for (const href of new Set(hrefs)) {
    if (href.startsWith("#")) await expect(page.locator(href), href).toHaveCount(1);
    else if (href.startsWith("/")) expect((await request.get(new URL(href, baseURL).href)).status(), href).toBe(200);
    else expect(href).toMatch(/\/legal\/(terms|privacy)$/); // text pages of the API
  }
});

test("a phone and a computer both show the button on the first screen", async ({ page }) => {
  for (const [width, height] of [[390, 780], [360, 640], [1440, 820], [1366, 650]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const button = page.locator("section").first().getByRole("link", { name: "Create your account" });
    await expect(button, `${width} × ${height}`).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("banner").getByRole("link", { name: "Sign in" })).toBeInViewport({ ratio: 1 });
  }
});

test("nothing is wider than a small phone, also with text at 200%", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  const wider = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(await wider()).toBeLessThanOrEqual(0);
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  expect(await wider()).toBeLessThanOrEqual(0);
});

test("the proof section reads in order: heading, payment, note, with the proof beside or between", async ({ page }) => {
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const section = page.locator("#proof");
    const parts = [section.getByRole("heading", { level: 2 }), section.getByRole("link"), section.getByText(/^If a statement/)];
    const tops = await Promise.all(parts.map(async (part) => (await part.boundingBox())!.y));
    expect(tops, `${width} px`).toEqual(tops.toSorted((a, b) => a - b));
  }
});

test("the first Tab offers to skip the bar of links", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
});

test("there is no button for a video or film that isn't there, and no shooting note", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.getByText(/pause video|play the film|photo:|shoot/i)).toHaveCount(0);
});

test("search engines are asked not to list the site before launch", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
});

test("a signed-in person goes to their shop, as from Sign in", async ({ browser, baseURL }) => {
  const cases = [
    { shops: [SHOP], to: "/home" },
    { shops: [{ ...SHOP, role: "staff" as const }], to: "/transactions" },
    { shops: [], to: "/setup" },
  ];
  for (const { shops, to } of cases) {
    const context = await browser.newContext({ baseURL });
    await signedIn(context, baseURL!, (await newPerson({ shops })).email);
    const page = await context.newPage();
    await page.goto("/");
    await expect(page).toHaveURL(to);
    await context.close();
  }
});

test("a signed-in person sees the page when Kitabo can't be reached", async ({ page, baseURL }) => {
  await signedIn(page.context(), baseURL!, (await newPerson({ api: "down" })).email);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Know your real profit");
});

test("without JavaScript, or with reduced motion, it is the same page", async ({ browser, baseURL }) => {
  const read = async (options: Parameters<typeof browser.newContext>[0]) => {
    const context = await browser.newContext({ baseURL, ...options });
    const page = await context.newPage();
    await page.goto("/");
    const all = await texts(page.locator("body"));
    const band = page.locator('#proof-example [aria-current="true"]');
    await band.scrollIntoViewIfNeeded();
    const wipe = await band.evaluate((el) => getComputedStyle(el, "::before").animationName);
    await context.close();
    return { all, wipe };
  };
  const [usual, noScript, still] = await Promise.all([read({}), read({ javaScriptEnabled: false }), read({ reducedMotion: "reduce" })]);
  expect(noScript.all).toEqual(usual.all);
  expect(still.all).toEqual(usual.all);
  expect(usual.wipe).toContain("wipe"); // the one scene (ADR-0025)
  expect(still.wipe).toBe("none");
});

/** The lowest contrast of a text's colour with anything the photo and its light layer put behind it. */
async function worstContrast(page: Page, text: Locator): Promise<number> {
  await text.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await text.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const { x, y, width, height } = range.getBoundingClientRect();
    return { x, y, width, height };
  });
  const shot = (await page.screenshot({ clip: box })).toString("base64");
  return text.evaluate(async (el, png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    const draw = canvas.getContext("2d")!;
    draw.drawImage(image, 0, 0);
    const light = (rgb: number[]) => {
      const [r = 0, g = 0, b = 0] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ink = light(getComputedStyle(el).color.match(/[\d.]+/g)!.slice(0, 3).map(Number));
    const { data } = draw.getImageData(0, 0, image.width, image.height);
    let darkest = 1;
    for (let i = 0; i < data.length; i += 4) darkest = Math.min(darkest, light([data[i]!, data[i + 1]!, data[i + 2]!]));
    return (darkest + 0.05) / (ink + 0.05);
  }, shot);
}

for (const width of [360, 390, 768, 1024, 1440, 1920]) {
  test(`words on a photo reach 4.5:1 at ${width} px, whatever is behind them`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.goto("/", { waitUntil: "networkidle" });
    // The words keep their place, so what is measured is only what lies behind them.
    await page.locator("header :is(p, a), main section :is(h1, h2, p, a)").evaluateAll((els: HTMLElement[]) => els.forEach((el) => (el.style.visibility = "hidden")));
    const over = { first: ["header p", "header div > a", "h1", "h1 + p", "a[href='#how']"], last: ["h2", "h2 + p"] };
    const ratios: Record<string, number> = {};
    for (const [place, words] of Object.entries(over)) {
      const section = page.locator(`main section:${place}-of-type`);
      await section.evaluate((el) => el.scrollIntoView());
      // Without this it would pass on plain stone when the photo is missing (s214).
      const covered = () => section.evaluate((el) => {
        const photo = el.querySelector("img")!;
        return photo.naturalWidth > 0 ? Math.round((100 * photo.getBoundingClientRect().height) / el.getBoundingClientRect().height) : 0;
      });
      await expect.poll(covered, "% of the section that its photo covers").toBe(100);
      for (const selector of words) {
        const text = selector.startsWith("header") ? page.locator(selector).last() : section.locator(selector).last();
        ratios[selector] = Math.round(10 * (await worstContrast(page, text))) / 10;
      }
    }
    console.log(`  ${width} px: ${JSON.stringify(ratios)}`);
    expect(Object.keys(ratios).length).toBeGreaterThanOrEqual(6);
    for (const [selector, ratio] of Object.entries(ratios)) expect.soft(ratio, selector).toBeGreaterThanOrEqual(4.5);
  });
}

test("before anyone scrolls, a phone asks only for photos within a screen and a half", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "networkidle" });
  const photos = await page.locator("img").evaluateAll((els: HTMLImageElement[]) =>
    els.map((img) => ({ asked: img.currentSrc !== "" && img.complete, below: (img.closest("picture")!.getBoundingClientRect().top - innerHeight) / innerHeight })),
  );
  expect(photos[0]!.asked).toBe(true);
  // Chrome fetches those ahead of the reader. Holding them back too would take script (D10).
  expect(photos.filter((p) => p.asked && p.below > 1.5)).toEqual([]);
  expect(photos.filter((p) => !p.asked).length).toBeGreaterThanOrEqual(7);
});
