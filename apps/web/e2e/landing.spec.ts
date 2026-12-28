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
    // The stand-in address must be one that can never be a stranger's (V262).
    else if (href.startsWith("mailto:")) expect(href).toBe("mailto:hello@kitabo.example");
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

/** The files of the four libraries: anything fetched as a script once the page has loaded (ADR-0055). */
function lateScripts(page: Page): string[] {
  const late: string[] = [];
  let loaded = false;
  page.on("load", () => (loaded = true));
  page.on("request", (r) => {
    if (loaded && r.resourceType() === "script") late.push(r.url());
  });
  return late;
}

/** The visitor's first move, which starts the motion, away from the first photo's water. */
async function wake(page: Page) {
  const moving = async () => {
    await page.keyboard.press("Shift"); // again if the page wasn't listening yet, as a visitor would
    return page.locator("html").getAttribute("class");
  };
  await expect.poll(moving, { timeout: 12_000 }).toContain("lenis"); // the fourth of five parts
  await page.waitForLoadState("networkidle");
}

const seeThrough = (page: Page) => page.locator("[data-reveal]").evaluateAll((els) => els.filter((el) => getComputedStyle(el).opacity !== "1").length);

test("texts arrive as someone scrolls, and every one ends up whole", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  /** What each text is made of. Titles are cut into lines while they rise, and must be put back. */
  const made = () => page.locator("[data-reveal]").evaluateAll((els) => els.map((el) => el.innerHTML.replaceAll(' style=""', "")));
  const before = await made();
  await wake(page);
  expect(await seeThrough(page)).toBeGreaterThan(20); // still to come
  await expect(page.locator("h1")).toHaveCSS("opacity", "1");
  // Two frames at each text, as with real scrolling: on a busy computer a burst of jumps can pass one between two frames, unseen.
  for (const part of await page.locator("[data-reveal]").all())
    await part.evaluate((el) => new Promise((seen) => {
      el.scrollIntoView({ block: "center" });
      requestAnimationFrame(() => requestAnimationFrame(seen));
    }));
  await expect.poll(() => seeThrough(page)).toBe(0);
  const styled = () => page.locator("[data-reveal]").evaluateAll((els: HTMLElement[]) => els.filter((el) => el.style.length > 0).length);
  await expect.poll(styled).toBe(0); // and nothing of the motion stays on them
  await expect.poll(made).toEqual(before);
});

test("each photo opens as it is reached, with its picture showing from the start", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await wake(page);
  const frames = await page.locator("picture[data-opens]:not([data-opens=window])").all();
  expect(frames.length).toBeGreaterThanOrEqual(7);
  for (const [i, frame] of frames.entries()) {
    const look = () => frame.evaluate((el) => ({ clip: getComputedStyle(el).clipPath, inside: getComputedStyle(el).contentVisibility, loaded: el.querySelector("img")!.naturalWidth > 0 }));
    const { clip } = await look();
    if (i === 0) expect(clip).toContain("100%"); // still shut; a later one may have opened beside the one before it
    await frame.evaluate((el) => el.scrollIntoView({ block: "center" }));
    // Skipped contents (content-visibility: auto) made Chrome open an empty place and add the photo at the end (D18).
    await expect.poll(async () => (await look()).inside, `photo ${i + 1}`).toBe("visible");
    await expect.poll(async () => (await look()).clip, `photo ${i + 1}`).toBe("none");
    expect((await look()).loaded, `photo ${i + 1}`).toBe(true);
  }
});

test("photos drift with the scroll without showing an edge, and the wide one grows to its full width", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await wake(page);
  const wide = page.locator("picture[data-opens=window]");
  const read = () => wide.evaluate((el) => {
    const [frame, photo] = [el.getBoundingClientRect(), el.querySelector("img")!.getBoundingClientRect()];
    return {
      size: photo.width / frame.width,
      gap: Math.max(photo.left - frame.left, photo.top - frame.top, frame.right - photo.right, frame.bottom - photo.bottom),
      clip: getComputedStyle(el).clipPath,
    };
  });
  const seen: Awaited<ReturnType<typeof read>>[] = [];
  for (const away of [0.8, 0.5, 0.2, 0, -0.3]) {
    await wide.evaluate((el, part) => scrollTo(0, el.getBoundingClientRect().top + scrollY - part * innerHeight), away);
    await page.waitForTimeout(300);
    seen.push(await read());
  }
  expect(seen[0]!.clip).toMatch(/^inset\([1-9]/); // a small window at first
  expect(seen.at(-1)!.clip).toMatch(/^inset\(0(px|%)?( 0(px|%)?)*\)$/);
  expect(new Set(seen.map((s) => s.size.toFixed(3))).size).toBeGreaterThan(2); // it moves
  for (const { gap } of seen) expect(gap).toBeLessThanOrEqual(0); // and always covers its place
});

test("the mouse makes ripples on the first photo, and then the plain photo is back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 820 });
  await page.goto("/", { waitUntil: "networkidle" });
  await wake(page);
  const water = page.locator("main section").first().locator("canvas");
  await expect(water).toHaveCount(0); // not fetched for someone who doesn't move the mouse there
  await page.mouse.move(900, 600);
  await page.mouse.move(1000, 640, { steps: 4 });
  await expect(water).toHaveCount(1);
  await page.mouse.click(1200, 700);
  await expect(water).toBeVisible();
  await expect(water).toBeHidden({ timeout: 6_000 });
});

test("the ripples never bend the trader's face", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 820 });
  await page.goto("/", { waitUntil: "networkidle" });
  await wake(page);
  await page.waitForTimeout(1_500); // the entrance is over
  await page.mouse.move(1300, 600);
  await page.mouse.move(1340, 640, { steps: 4 });
  const water = page.locator("main canvas");
  await expect(water).toHaveCount(1);
  await expect(water).toBeHidden({ timeout: 6_000 });
  const places = [{ x: 875, y: 150, width: 110, height: 170 }, { x: 1180, y: 420, width: 110, height: 170 }]; // the face, and the stall
  // Read from the water in every frame of one ripple. A screenshot comes too late on a computer without a graphics card.
  await water.evaluate((canvas: HTMLCanvasElement, spots) => {
    const read = () => spots.map(({ x, y, width, height }) => {
      const draw = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d")!;
      const box = canvas.getBoundingClientRect();
      const scale = canvas.width / box.width;
      draw.drawImage(canvas, (x - box.left) * scale, (y - box.top) * scale, width * scale, height * scale, 0, 0, width, height);
      return draw.getImageData(0, 0, width, height).data;
    });
    /** The most that a colour of each place changed on average, from 0 to 255, against the calm last frame. */
    const watched = new Promise<number[]>((done) => {
      const frames: Uint8ClampedArray[][] = [];
      const next = () => {
        if (!canvas.hidden) {
          frames.push(read());
          requestAnimationFrame(next);
          return;
        }
        const calm = frames.at(-1)!;
        done(spots.map((_, i) => Math.max(...frames.map((frame) => frame[i]!.reduce((sum, v, j) => sum + Math.abs(v - calm[i]![j]!), 0) / calm[i]!.length))));
      };
      // After the water's own listener, so each frame is read once it is drawn.
      addEventListener("pointerdown", () => requestAnimationFrame(next), { once: true });
    });
    Object.assign(window, { watched });
  }, places);
  await page.mouse.click(1080, 330); // between the two
  const [onFace = 99, onStall = 0] = await page.evaluate(() => (window as unknown as { watched: Promise<number[]> }).watched);
  console.log(`  most change of a colour: face ${onFace.toFixed(2)}, stall ${onStall.toFixed(2)}`);
  expect(onStall).toBeGreaterThan(1); // the water did move
  expect(onFace).toBeLessThan(1);
});

test("the wheel glides, and the page's own links still arrive", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 820 });
  await page.goto("/", { waitUntil: "networkidle" });
  await wake(page);
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(60);
  const early = await page.evaluate(() => scrollY);
  await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBe(600);
  expect(early).toBeLessThan(600);
  await page.mouse.wheel(0, -600);
  await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBe(0);
  await page.getByRole("banner").getByRole("link", { name: "Questions" }).click();
  await expect.poll(() => page.locator("#questions").evaluate((el) => Math.abs(Math.round(el.getBoundingClientRect().top)))).toBeLessThanOrEqual(2);
});

test("with reduced motion or data saving, no library is fetched and nothing waits to appear", async ({ browser, baseURL }) => {
  test.setTimeout(45_000); // three visits, one after another
  const check = async (options: Parameters<typeof browser.newContext>[0], saveData = false) => {
    const context = await browser.newContext({ baseURL, ...options });
    if (saveData) await context.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true } }));
    const page = await context.newPage();
    const late = lateScripts(page);
    await page.goto("/", { waitUntil: "networkidle" });
    const early = late.length;
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Shift"); // again if the page wasn't listening yet
      await page.waitForTimeout(250);
    }
    await page.waitForLoadState("networkidle");
    const result = { early, late: late.length, hidden: await seeThrough(page), entrance: await page.locator("h1").evaluate((el) => getComputedStyle(el).animationName) };
    await context.close();
    return result;
  };
  const [usual, still, saving] = [await check({}), await check({ reducedMotion: "reduce" }), await check({}, true)];
  expect(usual.early).toBe(0); // nor before the visitor's first move
  expect(usual.late).toBeGreaterThan(1); // the count works
  expect(still).toEqual({ early: 0, late: 0, hidden: 0, entrance: "none" });
  expect(saving).toMatchObject({ late: 0, hidden: 0 });
});

test("turning reduced motion on stops everything where it is", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await wake(page);
  expect(await seeThrough(page)).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => seeThrough(page)).toBe(0);
  await page.locator("#how").scrollIntoViewIfNeeded();
  const moved = () => page.locator("main picture, main picture img").evaluateAll((els) => els.filter((el) => {
    const { scale, transform, clipPath } = getComputedStyle(el);
    return !["none", "1"].includes(scale) || (transform !== "none" && !new DOMMatrix(transform).isIdentity) || clipPath !== "none";
  }).length);
  expect(await moved()).toBe(0); // no photo is left shut, closer or shifted
});

test("the footer sends people to the shop's own places, the law and a contact", async ({ page }) => {
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  for (const name of ["Explore", "Your account", "Legal", "Contact"]) await expect(footer.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(footer.getByRole("link", { name: "Terms" })).toHaveAttribute("href", /\/legal\/terms$/);
  await footer.getByRole("link", { name: "Back to top" }).click();
  await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBe(0);
});

test("the footer's links are never underlined, and still answer the mouse", async ({ page }) => {
  await page.goto("/");
  const links = page.getByRole("contentinfo").getByRole("link");
  const look = (link: Locator) => link.evaluate((el) => ({ line: getComputedStyle(el).textDecorationLine, color: getComputedStyle(el).color }));
  expect(await links.count()).toBeGreaterThanOrEqual(11);
  for (const link of await links.all()) {
    const before = await look(link);
    expect(before.line).toBe("none");
    await link.hover();
    await expect.poll(async () => (await look(link)).color).not.toBe(before.color);
    expect((await look(link)).line).toBe("none");
  }
});

test("both buttons on the first photo have a solid face, so no photo shows through their words", async ({ page }) => {
  await page.goto("/");
  const buttons = page.locator("h1 ~ div > a");
  await expect(buttons).toHaveCount(2);
  for (const face of await buttons.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor))) expect(face).toMatch(/^rgb\(/); // rgba is see-through
});

test("the mouse makes every button over a photo stronger in its own colour, never dark", async ({ page }) => {
  test.setTimeout(40_000);
  await page.setViewportSize({ width: 1366, height: 633 });
  await page.goto("/", { waitUntil: "networkidle" });
  /** The painted fill and words: opacity, brightness, colourfulness (0 is grey), and the contrast between them. */
  const look = (el: Locator) => el.evaluate((a) => {
    const { backgroundColor, color, transitionDuration, transitionProperty } = getComputedStyle(a);
    const draw = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;
    const paint = (value: string) => {
      draw.clearRect(0, 0, 1, 1);
      draw.fillStyle = value;
      draw.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0, alpha = 0] = draw.getImageData(0, 0, 1, 1).data;
      const [lr = 0, lg = 0, lb = 0] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return { alpha, light: 0.2126 * lr + 0.7152 * lg + 0.0722 * lb, colourful: Math.max(r, g, b) - Math.min(r, g, b) };
    };
    const fill = paint(backgroundColor);
    const words = paint(color).light;
    const contrast = (Math.max(fill.light, words) + 0.05) / (Math.min(fill.light, words) + 0.05);
    return { ...fill, color, contrast, transitionDuration, transitionProperty };
  });
  const buttons = await page.locator("header a, h1 ~ div > a, main section:last-of-type a").all();
  expect(buttons.length).toBe(8);
  for (const button of buttons) {
    const rest = await look(button);
    expect(rest.transitionProperty).toContain("background-color");
    expect(parseFloat(rest.transitionDuration)).toBeGreaterThanOrEqual(0.2);
    const green = rest.alpha === 255 && rest.light < 0.4;
    await button.hover();
    await expect.poll(async () => {
      const { alpha, colourful } = await look(button);
      return alpha === 255 && colourful >= (green ? rest.colourful * 1.5 : 20);
    }).toBe(true);
    await page.waitForTimeout(400); // the fade is over
    const over = await look(button);
    expect(over.color).toBe(rest.color);
    expect(over.light).toBeGreaterThan(green ? rest.light * 0.6 : 0.5);
    expect(over.contrast).toBeGreaterThanOrEqual(4.5);
  }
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
    test.setTimeout(40_000);
    await page.setViewportSize({ width, height: 820 });
    await page.goto("/", { waitUntil: "networkidle" });
    await wake(page); // measured with the photos zoomed, as visitors see them
    // The words keep their place, so what is measured is only what lies behind them.
    await page.locator("header :is(p, a), main section :is(h1, h2, p, a)").evaluateAll((els: HTMLElement[]) => els.forEach((el) => (el.style.visibility = "hidden")));
    const over = { first: ["header p", "header div > a", "h1", "h1 + p"], last: ["h2", "h2 + p"] };
    const ratios: Record<string, number> = {};
    for (const [place, words] of Object.entries(over)) {
      const section = page.locator(`main section:${place}-of-type`);
      await section.evaluate((el) => el.scrollIntoView());
      // Without this it would pass on plain stone when the photo is missing (s214).
      const covered = () => section.evaluate((el) => {
        const photo = el.querySelector("img")!;
        return photo.naturalWidth > 0 ? Math.round((100 * photo.getBoundingClientRect().height) / el.getBoundingClientRect().height) : 0;
      });
      await expect.poll(covered, "% of the section that its photo covers").toBeGreaterThanOrEqual(100); // more when zoomed
      await expect.poll(() => section.locator("picture").evaluate((el) => getComputedStyle(el).clipPath), "the photo is open").toBe("none");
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
