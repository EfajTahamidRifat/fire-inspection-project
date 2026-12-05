import { expect, test } from "@playwright/test";
import { loggedInPage, login, outbox, resetData } from "./helpers";

test.beforeEach(resetData);

const resetLink = (to: string) => {
  const mail = outbox().find((m) => m.subject.startsWith("Reset your password") && m.to === to);
  return mail?.text.match(/https?:\/\/\S+\/reset\/\S+/)?.[0] ?? null;
};

test("anyone can change their own password from My account", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "tech@demo.com", true);
  await page.getByRole("link", { name: "My account" }).click();
  await expect(page.locator("main").getByText("Tom Technician")).toBeVisible();
  await page.getByLabel("Current password").fill("demo-password-1");
  await page.getByLabel(/^New password/).fill("my-new-password-9");
  await page.getByLabel("Repeat new password").fill("my-new-password-9");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText(/Password changed/)).toBeVisible();
  await expect(page).toHaveURL(/\/login$/, { timeout: 10_000 });
  await login(page, "tech@demo.com", "demo-password-1");
  await expect(page.getByText("Wrong email or password")).toBeVisible();
  await login(page, "tech@demo.com", "my-new-password-9");
  await expect(page).toHaveURL(/\/jobs$/);
  await ctx.close();
});

test("wrong current password is rejected", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "office@demo.com");
  await page.goto("/account");
  await page.getByLabel("Current password").fill("not-my-password");
  await page.getByLabel(/^New password/).fill("my-new-password-9");
  await page.getByLabel("Repeat new password").fill("my-new-password-9");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Current password is wrong")).toBeVisible();
  await ctx.close();
});

test("forgot password: email link sets a new password, and works only once", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await page.getByLabel("Email").fill("office@demo.com");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/we've emailed a link/)).toBeVisible();

  await expect.poll(() => resetLink("office@demo.com"), { timeout: 20_000 }).not.toBeNull();
  const link = resetLink("office@demo.com")!;
  await page.goto(link);
  await page.getByLabel(/^New password/).fill("fresh-password-77");
  await page.getByLabel("Repeat new password").fill("fresh-password-77");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("Your password has been changed.")).toBeVisible();
  await page.getByRole("button", { name: "Log in" }).click();
  await login(page, "office@demo.com", "fresh-password-77");
  await expect(page).toHaveURL(/\/dashboard$/);

  // same link again: refused
  await page.goto(link);
  await page.getByLabel(/^New password/).fill("another-password-1");
  await page.getByLabel("Repeat new password").fill("another-password-1");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText(/invalid or has expired/)).toBeVisible();
});

test("unknown email gets the same answer and no email", async ({ page }) => {
  await page.goto("/forgot");
  await page.getByLabel("Email").fill("nobody@demo.com");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/we've emailed a link/)).toBeVisible();
  await page.waitForTimeout(1500);
  expect(outbox().filter((m) => m.subject.startsWith("Reset"))).toHaveLength(0);
});

test("owner can send someone a reset link from the Team page", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "owner@demo.com");
  await page.goto("/users");
  const row = page.locator("main div.flex-wrap").filter({ hasText: "tech@demo.com" });
  await row.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("Password reset link emailed to tech@demo.com")).toBeVisible();
  await expect.poll(() => resetLink("tech@demo.com"), { timeout: 20_000 }).not.toBeNull();
  await ctx.close();
});
