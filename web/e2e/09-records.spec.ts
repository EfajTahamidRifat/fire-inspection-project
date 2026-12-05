import { expect, test } from "@playwright/test";
import { loggedInPage, resetData } from "./helpers";

test.beforeEach(resetData);

test("edit a site and its equipment, then remove the equipment", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "office@demo.com");
  await page.goto("/customers");
  await page.getByPlaceholder("Search customers").fill("harbour");
  await expect(page.getByRole("heading", { name: "Harbour Tower Pty Ltd" })).toBeVisible();

  await page.getByRole("button", { name: "Edit Harbour Tower" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Site name").fill("Harbour Tower North");
  await d.getByLabel("Access notes").fill("Concierge desk, lockbox 9911");
  await d.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Harbour Tower North")).toBeVisible();
  await expect(page.getByText("Access: Concierge desk, lockbox 9911")).toBeVisible();

  await page.getByText("Show equipment").click();
  await page.getByRole("button", { name: "Edit fire alarm panel" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Location").fill("Ground floor security room");
  await d.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/Ground floor security room/)).toBeVisible();

  page.once("dialog", (dlg) => dlg.accept());
  await page.getByRole("button", { name: "Remove extinguisher" }).click();
  await expect(page.getByRole("button", { name: "Remove extinguisher" })).toHaveCount(0);

  // the change shows up everywhere the site is used
  await page.goto("/inspections?tab=review");
  await expect(page.getByRole("link", { name: "Harbour Tower North" })).toBeVisible();
  await ctx.close();
});

test("customers with open jobs can't be archived; others can", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "office@demo.com");
  await page.goto("/customers");
  await page.getByRole("button", { name: /Riverside Apartments Strata/ }).click();
  page.once("dialog", (dlg) => dlg.accept());
  await page.getByRole("button", { name: "Archive customer" }).click();
  await expect(page.getByText(/has open inspections/)).toBeVisible();

  await page.getByRole("button", { name: "New customer" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Company name").fill("Temporary Test Co");
  await d.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Temporary Test Co" })).toBeVisible();
  page.once("dialog", (dlg) => dlg.accept());
  await page.getByRole("button", { name: "Archive customer" }).click();
  await expect(page.getByText("Temporary Test Co archived")).toBeVisible();
  await expect(page.getByRole("button", { name: /Temporary Test Co/ })).toHaveCount(0);
  await ctx.close();
});

test("viewers see records but no edit or delete buttons", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "viewer@demo.com");
  await page.goto("/customers");
  await expect(page.getByRole("heading", { name: "Harbour Tower Pty Ltd" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Archive customer" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Edit / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New customer" })).toHaveCount(0);
  await ctx.close();
});
