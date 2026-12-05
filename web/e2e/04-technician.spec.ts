import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
import { login, resetData } from "./helpers";

test.describe.configure({ mode: "serial" });
test.beforeAll(resetData);

const PHOTO = path.resolve(__dirname, "fixtures/photo.jpg");
let ctx: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, permissions: ["microphone"] });
  page = await ctx.newPage();
  await login(page, "tech@demo.com");
});

const goOffline = async () => {
  await ctx.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
};
const goOnline = async () => {
  await ctx.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
};

test("technician sees only their assigned jobs", async () => {
  await expect(page.getByRole("heading", { name: "My jobs" })).toBeVisible();
  await expect(page.getByText("Riverside Apartments")).toBeVisible();
  await expect(page.getByText("Westside Medical — Main Building").first()).toBeVisible();
  await expect(page.getByText("Recently submitted")).toBeVisible();
});

test("starts an inspection and sees access notes", async () => {
  await page.getByText("Riverside Apartments").first().click();
  await expect(page.getByText("Call building manager on arrival.")).toBeVisible();
  await page.getByRole("button", { name: "Start inspection" }).click();
  await expect(page.getByText("In progress")).toBeVisible();
});

test("adds a finding with a photo and a recorded voice note", async () => {
  await page.getByRole("button", { name: "Add finding" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Where is it?").fill("Basement car park, bay 12");
  await dialog.locator('input[type="file"]').setInputFiles(PHOTO);
  await expect(dialog.locator("img")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Voice note" }).click();
  await expect(dialog.getByRole("button", { name: /Stop/ })).toBeVisible();
  await page.waitForTimeout(2200);
  await dialog.getByRole("button", { name: /Stop/ }).click();
  await expect(dialog.locator("audio")).toHaveCount(1);
  await dialog.getByPlaceholder(/sprinkler head corroded/).fill("hose reel nozzle cracked, tag out of date");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("1 photos · 1 voice")).toBeVisible();
  // uploads finish while online
  await expect(page.getByText(/uploading|saved on this phone/)).toHaveCount(0, { timeout: 20_000 });
});

test("keeps working with no signal, and nothing is lost after a reload", async () => {
  await goOffline();
  await expect(page.getByText(/You're offline/)).toBeVisible();
  await page.getByRole("button", { name: "Add finding" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Where is it?").fill("Stairwell A, level 2");
  await dialog.locator('input[type="file"]').setInputFiles(PHOTO);
  await expect(dialog.locator("img")).toHaveCount(1);
  await dialog.getByPlaceholder(/sprinkler head corroded/).fill("extinguisher missing from bracket");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/items? saved on this phone/)).toBeVisible();
  await page.getByLabel("General notes for this visit").fill("Lift lobby lights were off during the visit.");
  await page.getByLabel("General notes for this visit").blur();
  await expect(page.getByRole("button", { name: "Connect to the internet to submit" })).toBeDisabled();

  // reload while still offline: the installed app (service worker) + on-phone storage keep everything
  await page.reload();
  await expect(page.locator("header")).toContainText("Demo Fire Protection Co."); // branding remembered offline
  await expect(page.getByText("Stairwell A, level 2")).toBeVisible();
  await expect(page.getByText("Basement car park, bay 12")).toBeVisible();
  await expect(page.getByLabel("General notes for this visit")).toHaveValue("Lift lobby lights were off during the visit.");
});

test("syncs when signal returns, then submits", async () => {
  await goOnline();
  await expect(page.getByText(/items? (uploading|saved on this phone)/)).toHaveCount(0, { timeout: 30_000 });
  await page.getByRole("button", { name: "Submit inspection" }).click();
  await expect(page.getByRole("heading", { name: "My jobs" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Riverside Apartments").last()).toBeVisible();
});

test("office receives the AI draft with both findings, photos and the voice note", async ({ browser }) => {
  const office = await (await browser.newContext()).newPage();
  await login(office, "office@demo.com");
  await office.getByRole("link", { name: "Inspections" }).click();
  const row = office.getByRole("link", { name: "Riverside Apartments" });
  // "To review" lists the job once the AI draft is ready; slow machines (CI) take longer, so refresh like a user would
  await expect(async () => {
    await office.reload();
    await expect(row).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
  await row.click();
  await office.waitForURL(/\/inspections\/[^/?]+$/);
  await expect(office.getByText("Ready for review").first()).toBeVisible({ timeout: 30_000 });
  await expect(office.getByText("Findings (2)")).toBeVisible();
  await expect(office.getByAltText("Inspection photo")).toHaveCount(2);
  await expect(office.getByText(/transcript unavailable in fake mode|Transcribing/)).toHaveCount(1);
  await expect(office.getByText("Lift lobby lights were off during the visit.")).toBeVisible();
  await office.context().close();
});
