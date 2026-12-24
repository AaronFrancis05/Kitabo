import { expect, type Page, test } from "@playwright/test";

const url = "/preview/shell";
const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const open = async (page: Page, query = "", viewport = phone) => {
  await page.setViewportSize(viewport);
  await page.goto(url + query, { waitUntil: "networkidle" });
};
const places = (page: Page) => page.getByRole("navigation", { name: "Places" }).getByRole("link");
const menuRows = async (page: Page) => {
  await page.getByRole("button", { name: "Sample Shop, shop menu" }).click();
  return page.getByRole("dialog", { name: "Sample Shop" }).locator("li").evaluateAll((els) => els.map((li) => li.querySelector("[class*=type-body-m]")!.textContent));
};

for (const viewport of [phone, desktop]) {
  test.describe(`at ${viewport.width} px`, () => {
    test("each role has its places and its menu", async ({ page }) => {
      const sets = {
        owner: [["Home", "Transactions", "Needs your help, 3 items", "Reports"], ["Team", "Billing", "Settings", "Get help", "Sign out"]],
        accountant: [["Home", "Transactions", "Needs your help, 3 items", "Reports"], ["Settings", "Get help", "Sign out"]],
        staff: [["Transactions", "Needs your help, 3 items"], ["Settings", "Get help", "Sign out"]],
      };
      for (const [role, [names = [], rows]] of Object.entries(sets)) {
        await open(page, `?role=${role}`, viewport);
        await expect(places(page)).toHaveCount(names.length);
        for (const [i, name] of names.entries()) await expect(places(page).nth(i)).toHaveAccessibleName(name);
        await expect(page.getByRole("link", { name: "Transactions", exact: true })).toHaveAttribute("aria-current", "page");
        expect(await menuRows(page)).toEqual(rows);
      }
    });

    test("the shop menu gives the focus back, by Escape and by its own button", async ({ page }) => {
      await open(page, "", viewport);
      const button = page.getByRole("button", { name: "Sample Shop, shop menu" });
      const menu = page.getByRole("dialog", { name: "Sample Shop" });
      await button.focus();
      await page.keyboard.press("Enter");
      await expect(button).toHaveAttribute("aria-expanded", "true");
      await expect(viewport === phone ? menu.getByRole("heading", { name: "Sample Shop" }) : menu.getByRole("link", { name: /Team/ })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(button).toBeFocused();
      await expect(button).toHaveAttribute("aria-expanded", "false");
    });

    test("no focused control is under a bar", async ({ page }) => {
      await open(page, "", viewport);
      const count = await page.locator("main a").count();
      expect(count).toBeGreaterThan(8);
      await page.locator("main").focus();
      for (const key of ["Tab", "Shift+Tab"]) {
        for (let i = 0; i < count; i++) {
          if (key === "Tab" || i > 0) await page.keyboard.press(key);
          const hidden = await page.evaluate(() => {
            const el = document.activeElement!;
            const r = el.getBoundingClientRect();
            const at = (y: number) => el.contains(document.elementFromPoint(r.left + r.width / 2, y));
            return at(r.top + 2) && at(r.bottom - 2) ? null : `${el.textContent}: ${r.top} to ${r.bottom}`;
          });
          expect(hidden).toBeNull();
        }
      }
    });
  });
}

for (const query of ["", "?child=Loan+pack"]) {
  test(`nothing shows over the bars while the page scrolls under them: ${query || "a place"}`, async ({ page }) => {
    await open(page, query);
    const over = await page.evaluate(() => {
      const bars = [document.querySelector("nav")!, document.querySelector("h1")!.closest<HTMLElement>("[class*=child] [class*=title]") ?? document.querySelector("header")!];
      const found = new Set<string>();
      for (let top = 0; top <= 300; top += 20) {
        scrollTo(0, top);
        for (const bar of bars) {
          const { left, right, top: y, bottom } = bar.getBoundingClientRect();
          for (let x = left + 8; x < right; x += 24) {
            for (const at of [y + 6, (y + bottom) / 2, bottom - 6]) {
              const el = document.elementFromPoint(x, at);
              if (el && !bar.contains(el)) found.add(`${bar.tagName}: ${el.textContent}`);
            }
          }
        }
      }
      return [...found];
    });
    expect(over).toEqual([]);
  });
}

test("Get help writes an email, and isn't there without an address", async ({ page }) => {
  await open(page);
  expect(await menuRows(page)).toContain("Get help");
  await expect(page.getByRole("link", { name: /^Get help/ })).toHaveAttribute("href", "mailto:help@example.invalid");
  await open(page, "?email=");
  expect(await menuRows(page)).toEqual(["Team", "Billing", "Settings", "Sign out"]);
});

test("on desktop a click or a Tab outside shuts the menu", async ({ page }) => {
  await open(page, "", desktop);
  const menu = page.getByRole("dialog", { name: "Sample Shop" });
  await menuRows(page);
  await page.getByRole("heading", { level: 1 }).click();
  await expect(menu).toBeHidden();
  await menuRows(page);
  for (let i = 0; i < 5; i++) await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();
});

test("a row of the menu opens its page and shuts the menu", async ({ page }) => {
  await open(page);
  await menuRows(page);
  await page.getByRole("link", { name: /^Team/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Team");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("no count is shown when nothing waits, and one is 1 item", async ({ page }) => {
  await open(page, "?count=0");
  await expect(places(page).nth(2)).toHaveAccessibleName("Needs your help");
  await open(page, "?count=1");
  await expect(places(page).nth(2)).toHaveAccessibleName("Needs your help, 1 item");
});

test("one h1, landmarks, a title and a way past the bars", async ({ page }) => {
  for (const query of ["", "?child=Loan+pack"]) {
    await open(page, query);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    for (const role of ["banner", "main"] as const) await expect(page.getByRole(role)).toHaveCount(1);
    await expect(page).toHaveTitle("Preview: Shell · Kitabo");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("main")).toBeFocused();
  }
});

test("on a phone's child page, Back and the title replace the shop's name", async ({ page }) => {
  await open(page, "?child=Loan+pack");
  await expect(page.getByRole("button", { name: /shop menu/ })).toBeHidden();
  const back = page.getByRole("link", { name: "Back to Transactions" });
  await page.mouse.wheel(0, 600);
  await expect(back).toBeInViewport();
  await back.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Transactions");
});

for (const width of [320, 360, 390]) {
  test(`no place's name is split or cut at ${width} px, and the bar is 68 high`, async ({ page }) => {
    await open(page, "", { width, height: 800 });
    const seen = await places(page).evaluateAll((links) => links.map((a) => {
      const name = [...a.querySelectorAll("span")].find((s) => s.children.length === 0)!;
      const range = document.createRange();
      const split = name.textContent!.split(" ").filter((word) => {
        const at = name.textContent!.indexOf(word);
        range.setStart(name.firstChild!, at);
        range.setEnd(name.firstChild!, at + word.length);
        return range.getClientRects().length > 1;
      });
      const box = name.getBoundingClientRect(), cell = a.getBoundingClientRect();
      return { split, inside: box.left >= cell.left && box.right <= cell.right && box.bottom <= innerHeight, gap: Math.min(box.left - cell.left, cell.right - box.right) };
    }));
    for (const place of seen) expect(place).toMatchObject({ split: [], inside: true });
    expect((await page.getByRole("navigation", { name: "Places" }).boundingBox())!.height).toBe(68);
  });
}
