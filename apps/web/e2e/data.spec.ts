import { expect, type Page, test } from "@playwright/test";

const LONGEST = "Kikuubo Packaging Supplies and Hardware";
const open = async (page: Page, width: number) => {
  await page.setViewportSize({ width, height: 844 });
  await page.goto("/preview/data", { waitUntil: "networkidle" });
};
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("UGX 150,000,000 is one line at full size in a card on a 360 px phone", async ({ page }) => {
  await open(page, 360);
  const figure = section(page, "Stat group").getByText("150,000,000", { exact: true }).first();
  const { size, lines, right, limit } = await figure.evaluate((el) => {
    const money = el.closest("[data-length]") as HTMLElement;
    const shown = money.firstElementChild as HTMLElement;
    return {
      size: getComputedStyle(money).fontSize,
      lines: new Set([...shown.getClientRects()].map((r) => Math.round(r.top))).size,
      right: shown.getBoundingClientRect().right,
      limit: el.closest("dd")!.getBoundingClientRect().right,
    };
  });
  expect({ size, lines }).toEqual({ size: "36px", lines: 1 });
  expect(right).toBeLessThanOrEqual(limit);
});

test("amounts and suggestions are read in words", async ({ page }) => {
  await open(page, 390);
  const read = await section(page, "Money").ariaSnapshot();
  expect(read).toContain("652,000 Uganda shillings plus 30,000 Uganda shillings minus 45,000 Uganda shillings 0 Uganda shillings No amount");
  expect(read).not.toContain("UGX");
  await expect(page.getByRole("button", { name: "Suggested: Stock", exact: true })).toBeVisible();
});

test("a tax figure is never without its label", async ({ page }) => {
  await open(page, 390);
  await expect(section(page, "Stat group").locator("div", { has: page.getByText("Tax for 2026/27") }).last()).toContainText("Estimate, not tax advice");
});

for (const width of [320, 360, 390, 1280]) {
  test(`the longest name and nine digits at ${width} px: the amount is whole, the name gives way`, async ({ page }) => {
    await open(page, width);
    const rows = section(page, "Transactions, longest").getByRole("link");
    await expect(rows).toHaveCount(4);
    for (const row of (await rows.all()).slice(0, 2)) {
      const seen = await row.evaluate((el) => {
        const figure = [...el.querySelectorAll("span")].find((s) => s.textContent === "150,000,000")!;
        const box = figure.getBoundingClientRect();
        const who = [...el.querySelectorAll("span")].find((s) => s.textContent?.startsWith("Kikuubo") && s.children.length === 0)!;
        const arrow = el.querySelector(":scope > svg")!.getBoundingClientRect();
        return {
          whole: figure.scrollWidth <= Math.ceil(box.width) && box.right <= arrow.left && box.left >= el.getBoundingClientRect().left,
          size: getComputedStyle(figure).fontSize,
          nameLines: Math.round(who.getBoundingClientRect().height / parseFloat(getComputedStyle(who).lineHeight)),
          nameWidth: who.getBoundingClientRect().width,
        };
      });
      expect(seen).toMatchObject({ whole: true, size: "16px" });
      expect(seen.nameLines).toBeLessThanOrEqual(2);
      expect(seen.nameWidth).toBeGreaterThanOrEqual(80);
    }
  });
}

for (const width of [390, 1280]) {
  test(`a row is one link that says everything once, at ${width} px`, async ({ page }) => {
    await open(page, width);
    const list = section(page, "Transactions");
    await expect(list.getByRole("link")).toHaveCount(7);
    await expect(list.getByRole("listitem")).toHaveCount(7);
    await expect(list.getByRole("table")).toHaveCount(0);
    const names = await list.getByRole("link").evaluateAll((links) => links.map((a) => {
      const copy = a.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("[aria-hidden]").forEach((el) => el.remove());
      return copy.textContent;
    }));
    expect(names[3]).toBe(`${LONGEST}minus 45,000 Uganda shillingsFrom your receipt photo, Shop supplies · CashNeeds your help`);
    expect(names[5]).toBe("MTN to Cash200,000 Uganda shillingsBetween my accounts · MTN, CashCharge minus 3,500 Uganda shillings");
    // The day is a heading at every width, though the desktop rows show the date.
    await expect(list.getByRole("heading", { level: 3 })).toHaveText(["Sun 20 Dec", "Sat 19 Dec", "Thu 17 Dec", "Wed 16 Dec"]);
    await expect(list.getByText("Date", { exact: true })).toBeVisible({ visible: width === 1280 });
  });
}

test("a row has one status mark at most", async ({ page }) => {
  await open(page, 390);
  for (const row of await page.getByRole("listitem").filter({ has: page.getByText("Uganda shillings") }).all()) {
    expect(await row.getByText(/Needs your help|Waiting for the owner/).count()).toBeLessThanOrEqual(1);
  }
});

test("a fold opens in place, by keyboard", async ({ page }) => {
  await open(page, 390);
  const fold = page.locator("summary", { hasText: "Technical details" });
  await expect(page.getByText("Read by version 3")).toBeHidden();
  await fold.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Read by version 3")).toBeVisible();
});
