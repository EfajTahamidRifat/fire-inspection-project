import { expect, test } from "@playwright/test";
import { loggedInPage, resetData } from "./helpers";

test.beforeAll(resetData);

test("owner switches to UAE dirham; old quotes keep their currency, new prices use AED", async ({ browser }) => {
  const { ctx, page } = await loggedInPage(browser, "owner@demo.com");

  // the demo company starts in AUD; note how the sent Westside quote shows today
  await page.goto("/quotes");
  const row = page.getByRole("row").filter({ hasText: "Westside Medical Centre" });
  const before = await row.locator("td.tabular").innerText();
  expect(before).toBe("A$165.00");

  await page.goto("/settings");
  const currency = page.getByLabel("Currency");
  await expect(currency.locator("option", { hasText: /^AED — .*Dirham/ })).toHaveCount(1);
  await expect(currency.locator("option", { hasText: /^ZAR — .*Rand/ })).toHaveCount(1);
  await currency.selectOption("AED");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Settings saved")).toBeVisible();

  // price list follows the company currency
  await page.goto("/prices");
  await expect(page.getByRole("row").filter({ hasText: "ALARM-BATT" })).toContainText("AED");

  // the quote made earlier is unchanged
  await page.goto("/quotes");
  await expect(page.getByRole("row").filter({ hasText: "Westside Medical Centre" }).locator("td.tabular")).toHaveText(before);
  await ctx.close();
});
