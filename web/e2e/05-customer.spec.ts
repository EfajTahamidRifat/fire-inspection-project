import { expect, test } from "@playwright/test";
import { loggedInPage, login, resetData, sentQuoteLink } from "./helpers";

test.beforeEach(resetData);

test("customer approves a quote from the email link, without logging in", async ({ browser }) => {
  const link = sentQuoteLink();
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })).newPage();
  await page.goto(link);
  await expect(page.getByRole("heading", { name: /Westside Medical — Main Building/ })).toBeVisible();
  await expect(page.getByText("Viewed")).toBeVisible(); // opening it marks it viewed
  await expect(page.getByText("A$165.00")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve quote" })).toBeDisabled(); // name required
  await page.getByLabel("Your name").fill("Dr Priya Nair");
  await page.getByLabel("Comment (optional)").fill("Please book for a weekday morning.");
  await page.getByRole("button", { name: "Approve quote" }).click();
  await expect(page.getByText(/Approved — thank you/)).toBeVisible();

  // can't change the answer afterwards
  await page.reload();
  await expect(page.getByRole("button", { name: "Approve quote" })).toHaveCount(0);

  // the office sees it accepted, and who approved it is in the audit log
  const owner = await loggedInPage(browser, "owner@demo.com");
  await owner.page.goto("/quotes");
  await owner.page.getByRole("button", { name: "Accepted" }).click();
  await expect(owner.page.getByRole("cell", { name: "A$165.00" })).toBeVisible();
  await owner.page.goto("/audit");
  await expect(owner.page.getByText("Quote accepted").first()).toBeVisible();
  await expect(owner.page.getByText(/name: Dr Priya Nair/)).toBeVisible();
  await owner.page.goto("/dashboard");
  await expect(owner.page.getByText("Won this month").locator("xpath=..")).toContainText("A$165.00");
  await owner.ctx.close();
});

test("customer can decline, with confirmation", async ({ page }) => {
  await page.goto(sentQuoteLink());
  await page.getByLabel("Your name").fill("Dr Priya Nair");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Decline" }).click();
  await expect(page.getByText("This quote was declined.")).toBeVisible();
});

test("a tampered link shows a friendly error", async ({ page }) => {
  await page.goto(sentQuoteLink().slice(0, -5) + "xxxxx");
  await expect(page.getByText("This link is invalid or has expired")).toBeVisible();
});

test("customer-portal login sees only their own quotes", async ({ browser }) => {
  const owner = await loggedInPage(browser, "owner@demo.com");
  await owner.page.goto("/users");
  await owner.page.getByRole("button", { name: "Add person" }).click();
  const d = owner.page.getByRole("dialog");
  await d.getByLabel("Role").selectOption("customer");
  await d.getByLabel("Customer company").selectOption({ label: "Westside Medical Centre" });
  await d.getByLabel("Full name").fill("Priya Nair");
  await d.getByLabel("Email").fill("priya@westsidemedical.example.com");
  await d.getByLabel("Temporary password").fill("portal-password-1");
  await d.getByRole("button", { name: "Add", exact: true }).click();
  await expect(owner.page.locator("main").getByText("Priya Nair", { exact: true })).toBeVisible();
  await owner.ctx.close();

  const page = await (await browser.newContext()).newPage();
  await login(page, "priya@westsidemedical.example.com", "portal-password-1");
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.locator("aside nav a")).toHaveText(["My quotes"]);
  await expect(page.getByText(/Quote Q-2026-/)).toHaveCount(1); // Westside's only; Harbour's draft hidden
  await page.getByRole("button", { name: "Approve quote" }).click();
  await expect(page.getByText(/Approved — thank you/)).toBeVisible();
  await page.goto("/inspections");
  await expect(page).toHaveURL(/\/portal$/);
});
