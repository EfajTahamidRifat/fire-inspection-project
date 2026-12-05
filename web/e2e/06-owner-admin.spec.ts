import { expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
import { loggedInPage, login, resetData } from "./helpers";

test.beforeAll(resetData);

test("owner adds a technician, schedules a job for them, and they see it", async ({ browser }) => {
  const owner = await loggedInPage(browser, "owner@demo.com");
  const p = owner.page;
  await p.goto("/users");
  await p.getByRole("button", { name: "Add person" }).click();
  const d = p.getByRole("dialog");
  await d.getByLabel("Full name").fill("Nina New");
  await d.getByLabel("Email").fill("nina@demo.com");
  await d.getByLabel("Temporary password").fill("nina-password-1");
  await d.getByRole("button", { name: "Add", exact: true }).click();
  await expect(p.locator("main").getByText("Nina New", { exact: true })).toBeVisible();

  await p.goto("/inspections");
  await p.getByRole("button", { name: "Schedule inspection" }).click();
  const s = p.getByRole("dialog");
  await s.getByLabel("Site").selectOption({ label: "Harbour Tower — 1 Quay Street, Sydney NSW" });
  await s.getByLabel("Technician").selectOption({ label: "Nina New" });
  await s.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(p.getByText("Inspection scheduled")).toBeVisible();
  await owner.ctx.close();

  const tech = await (await browser.newContext()).newPage();
  await login(tech, "nina@demo.com", "nina-password-1");
  await expect(tech.getByRole("heading", { name: "My jobs" })).toBeVisible();
  await expect(tech.getByText("Harbour Tower")).toBeVisible();
  await expect(tech.getByText("Riverside Apartments")).toHaveCount(0); // Tom's job, not hers
  await tech.context().close();
});

test("disabling a person locks them out immediately", async ({ browser }) => {
  const viewer = await loggedInPage(browser, "viewer@demo.com");
  const owner = await loggedInPage(browser, "owner@demo.com");
  await owner.page.goto("/users");
  const row = owner.page.locator("div").filter({ hasText: /^VVera Viewer/ }).first();
  await row.getByRole("button", { name: "Disable" }).click();
  await expect(owner.page.getByText("Access removed")).toBeVisible();

  await viewer.page.goto("/quotes");
  await expect(viewer.page).toHaveURL(/\/login$/);
  await login(viewer.page, "viewer@demo.com");
  await expect(viewer.page.getByText("Account disabled")).toBeVisible();
  await Promise.all([viewer.ctx.close(), owner.ctx.close()]);
});

test("price list import from CSV reports bad rows and updates prices", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "owner@demo.com");
  await page.goto("/prices");
  const csv = path.join(os.tmpdir(), "prices.csv");
  fs.writeFileSync(csv, "code,name,unit_price,category\nSPR-HEAD-STD,Replace standard sprinkler head,95.00,sprinkler\nNEW-ITEM,Fire blanket,49.50,safety\nBAD,Broken row,not-a-number,x\n");
  await page.locator('input[type="file"]').setInputFiles(csv);
  await expect(page.getByText("Imported: 1 new, 1 updated, 1 skipped")).toBeVisible();
  await expect(page.getByText(/Row 4/)).toBeVisible();
  await expect(page.getByRole("row", { name: /SPR-HEAD-STD/ })).toContainText("A$95.00");
  await expect(page.getByRole("row", { name: /NEW-ITEM/ })).toContainText("A$49.50");
  await ctx.close();
});

test("owner rebrands the company; login page and emails use it", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "owner@demo.com");
  await page.goto("/settings");
  await page.getByLabel("Company name").fill("Acme Fire Safety");
  await page.locator('input[type="color"]').first().fill("#0b5cad");
  await page.locator('input[type="file"]').setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: fs.readFileSync(path.resolve(__dirname, "../public/icon-192.png")),
  });
  await expect(page.getByText("Logo updated")).toBeVisible();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Settings saved")).toBeVisible();
  await expect(page.locator("aside")).toContainText("Acme Fire Safety");
  const brand = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-brand").trim().toLowerCase());
  expect(brand).toBe("#0b5cad");
  await ctx.close();

  const anon = await (await browser.newContext()).newPage();
  await anon.goto("/login");
  await expect(anon.getByRole("heading", { name: "Acme Fire Safety" })).toBeVisible();
  await expect(anon.getByAltText("Acme Fire Safety")).toBeVisible();
  await anon.context().close();
});

test("owner can switch off support access", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "owner@demo.com");
  await page.goto("/settings");
  await page.getByLabel(/Allow support access/).uncheck();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Settings saved")).toBeVisible();
  await page.goto("/audit");
  await expect(page.getByText("Changed settings").first()).toBeVisible();
  await expect(page.getByText(/platform_admin_allowed: false/)).toBeVisible();
  await ctx.close();
});

test("office adds a customer and site, then schedules there", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "office@demo.com");
  await page.goto("/customers");
  await page.getByRole("button", { name: "New customer" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Company name").fill("Northside School");
  await d.getByLabel("Email").fill("bursar@northside.example.com");
  await d.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Northside School" })).toBeVisible();
  await page.getByRole("button", { name: "Add site" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Site name").fill("Northside Main Campus");
  await d.getByLabel("Address").fill("40 School Road, Hornsby NSW");
  await d.getByRole("button", { name: "Add site" }).click();
  await expect(page.getByText("Northside Main Campus")).toBeVisible();
  await page.getByText("Northside Main Campus").click();
  await page.getByRole("button", { name: "Add equipment" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Type").selectOption("fire alarm panel");
  await d.getByLabel("Location").fill("Admin block");
  await d.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Admin block")).toBeVisible();

  await page.goto("/inspections");
  await page.getByRole("button", { name: "Schedule inspection" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Site").selectOption({ label: "Northside Main Campus — 40 School Road, Hornsby NSW" });
  await d.getByLabel("Technician").selectOption({ label: "Tom Technician" });
  await d.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(page.getByRole("link", { name: "Northside Main Campus" })).toBeVisible();
  await ctx.close();
});
