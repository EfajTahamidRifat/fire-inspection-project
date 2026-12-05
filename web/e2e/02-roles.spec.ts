import { expect, test } from "@playwright/test";
import { loggedInPage, navLinks, resetData } from "./helpers";

test.beforeAll(resetData);

const NAV: Record<string, string[]> = {
  "owner@demo.com": ["Dashboard", "Inspections", "Quotes", "Customers", "Price list", "Team", "Settings", "Audit log"],
  "office@demo.com": ["Dashboard", "Inspections", "Quotes", "Customers", "Price list"],
  "viewer@demo.com": ["Dashboard", "Inspections", "Quotes", "Customers", "Price list"],
  "tech@demo.com": ["My jobs"],
};

for (const [email, expected] of Object.entries(NAV)) {
  test(`${email.split("@")[0]} sees exactly the right menu`, async ({ browser }) => {
    const { page, ctx } = await loggedInPage(browser, email);
    expect(await navLinks(page)).toEqual(expected);
    await ctx.close();
  });
}

test("technician is bounced from every office page", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "tech@demo.com");
  for (const path of ["/dashboard", "/inspections", "/quotes", "/customers", "/prices", "/users", "/settings", "/audit"]) {
    await page.goto(path);
    await expect(page, `technician opening ${path}`).toHaveURL(/\/jobs$/);
  }
  await ctx.close();
});

test("office can't reach owner-only pages", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "office@demo.com");
  for (const path of ["/users", "/settings", "/audit"]) {
    await page.goto(path);
    await expect(page, `office opening ${path}`).toHaveURL(/\/dashboard$/);
  }
  await ctx.close();
});

test("viewer is read-only", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "viewer@demo.com");
  await page.goto("/inspections");
  await expect(page.getByRole("heading", { name: "Inspections" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Schedule inspection" })).toHaveCount(0);
  await page.getByRole("link", { name: "Harbour Tower" }).first().click();
  await expect(page.getByText("Findings (5)")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start review" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Mark checked/ })).toHaveCount(0);
  await expect(page.getByLabel("Description")).toHaveCount(0); // no edit fields
  await page.goto("/prices");
  await expect(page.getByRole("button", { name: "Add item" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Cost" })).toBeVisible(); // viewers may see margins
  await ctx.close();
});

test("office doesn't see costs until the owner allows it", async ({ browser }) => {
  const office = await loggedInPage(browser, "office@demo.com");
  await office.page.goto("/prices");
  await expect(office.page.getByRole("columnheader", { name: "Price" })).toBeVisible();
  await expect(office.page.getByRole("columnheader", { name: "Cost" })).toHaveCount(0);

  const owner = await loggedInPage(browser, "owner@demo.com");
  await owner.page.goto("/settings");
  await owner.page.getByLabel(/Office can see costs and margins/).check();
  await owner.page.getByRole("button", { name: "Save changes" }).click();
  await expect(owner.page.getByText("Settings saved")).toBeVisible();

  // permissions refresh on next login
  await office.page.getByRole("button", { name: "Log out" }).click();
  const office2 = await loggedInPage(browser, "office@demo.com");
  await office2.page.goto("/prices");
  await expect(office2.page.getByRole("columnheader", { name: "Cost" })).toBeVisible();
  await Promise.all([office.ctx.close(), owner.ctx.close(), office2.ctx.close()]);
});
