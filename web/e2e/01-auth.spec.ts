import { expect, test } from "@playwright/test";
import { login, resetData } from "./helpers";

test.beforeAll(resetData);

test("wrong password shows a clear message", async ({ page }) => {
  await login(page, "office@demo.com", "not-the-password");
  await expect(page.getByText("Wrong email or password")).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test("unknown email gets the same message (no account probing)", async ({ page }) => {
  await login(page, "nobody@demo.com", "whatever-whatever");
  await expect(page.getByText("Wrong email or password")).toBeVisible();
});

test("each role lands on its own home page", async ({ browser }) => {
  for (const [email, path] of [
    ["owner@demo.com", "/dashboard"],
    ["office@demo.com", "/dashboard"],
    ["tech@demo.com", "/jobs"],
    ["viewer@demo.com", "/dashboard"],
  ]) {
    const page = await (await browser.newContext()).newPage();
    await login(page, email);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await page.context().close();
  }
});

test("session survives a page reload, and logout ends it", async ({ page }) => {
  await login(page, "office@demo.com");
  await expect(page.getByText("Your review queue")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Your review queue")).toBeVisible();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.reload();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/inspections");
  await expect(page).toHaveURL(/\/login$/);
});

test("account locks after 5 wrong passwords", async ({ page }) => {
  for (let i = 0; i < 5; i++) {
    await login(page, "viewer@demo.com", `wrong-${i}-password`);
    await expect(page.getByText("Wrong email or password")).toBeVisible();
  }
  await login(page, "viewer@demo.com");
  await expect(page.getByText(/Too many attempts/)).toBeVisible();
});
