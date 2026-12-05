import { expect, test, type Page } from "@playwright/test";
import { login, outbox, resetData } from "./helpers";

test.describe.configure({ mode: "serial" });
test.beforeAll(resetData);

let page: Page;
test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
  await login(page, "office@demo.com");
});

test("dashboard shows the AI draft waiting for review", async () => {
  await expect(page.getByText("Waiting for review")).toBeVisible();
  const queue = page.getByRole("link", { name: /Harbour Tower/ });
  await expect(queue).toContainText("Ready for review");
  await queue.click();
  await expect(page.getByRole("heading", { name: "Harbour Tower" })).toBeVisible();
});

test("AI draft shows severities, confidence and flags", async () => {
  await expect(page.getByText("Findings (5)")).toBeVisible();
  await expect(page.getByText("critical", { exact: true })).toBeVisible();
  await expect(page.getByText(/2 findings need a human check/)).toBeVisible();
  await expect(page.getByText("AI 93%")).toBeVisible();
  await expect(page.locator("main aside")).toContainText("Q-2026-");
});

test("report preview PDF opens", async () => {
  // Headless Chrome may download the PDF instead of showing it, so catch the request itself
  const req = page.context().waitForEvent("request", (r) => /documents\/previews\/.+\.pdf/.test(r.url()));
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Preview PDF" }).click();
  const url = (await req).url();
  const res = await page.request.get(url);
  expect((await res.body()).subarray(0, 5).toString()).toBe("%PDF-");
  await (await popup).close().catch(() => {});
});

test("approval is blocked until every flagged finding is checked", async () => {
  await page.getByRole("button", { name: "Start review" }).click();
  await expect(page.getByText("In review").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve report" })).toBeDisabled();

  // the exit-sign finding has no price: choose one, then mark it checked
  const flagged = page.locator("div.ring-2");
  await expect(flagged).toHaveCount(2);
  for (let remaining = 2; remaining > 0; remaining--) {
    const card = flagged.first();
    const price = card.getByLabel("Price list item");
    if ((await price.inputValue()) === "") await price.selectOption({ label: "EXIT-LED — Replace exit sign with LED unit" });
    await card.getByRole("button", { name: /mark checked/i }).click();
    await expect(flagged).toHaveCount(remaining - 1); // wait for the page to refresh
  }
  await expect(page.getByText(/need a human check/)).toHaveCount(0);
});

test("editing a finding and updating the quote changes the total", async () => {
  const card = page.locator("div.rounded-xl").filter({ hasText: "Level 3 corridor near lift" }).filter({ has: page.getByLabel("Quantity") }).first();
  await card.getByLabel("Quantity").fill("3");
  await card.getByRole("button", { name: /Save & mark checked/ }).click();
  await expect(page.getByText("Finding checked").last()).toBeVisible();
  await page.getByRole("button", { name: "Update quote from findings" }).click();
  await expect(page.getByText("Quote updated from findings")).toBeVisible();
  // 290 + 3x85 + 140 + 220 + 25 = 930 + 10% tax = 1023
  await expect(page.locator("main aside")).toContainText("A$1,023.00");
});

test("approve and send the report: customer gets an email with the PDF", async () => {
  await page.getByRole("button", { name: "Approve report" }).click();
  await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText("Sent", { exact: true }).first()).toBeVisible();
  await expect
    .poll(() => outbox().filter((m) => m.subject.startsWith("Fire safety inspection report")).length, { timeout: 20_000 })
    .toBe(1);
  const mail = outbox().find((m) => m.subject.startsWith("Fire safety inspection report"))!;
  expect(mail.to).toBe("facilities@harbourtower.example.com");
  expect(mail.attachments[0].is_pdf).toBe(true);
});

test("approved reports can't be edited", async () => {
  await expect(page.getByLabel("Description")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add finding" })).toHaveCount(0);
});

test("approve and send the quote: email contains the approval link", async () => {
  await page.locator("aside a[href^='/quotes/']").first().click();
  await expect(page.getByRole("heading", { name: /Quote Q-2026-/ })).toBeVisible();
  await expect(page.getByText("A$1,023.00")).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Quote approved")).toBeVisible();
  await page.getByRole("button", { name: "Send to customer" }).click();
  await expect(page.getByText(/Quote emailed to/)).toBeVisible();
  await expect.poll(() => outbox().filter((m) => m.subject.startsWith("Quote ")).length, { timeout: 20_000 }).toBe(1);
  const mail = outbox().find((m) => m.subject.startsWith("Quote "))!;
  expect(mail.text).toContain("/q/");
  expect(mail.attachments[0].is_pdf).toBe(true);
});

test("sent quotes are locked; revising creates a new version", async () => {
  await expect(page.getByRole("button", { name: "Add line" })).toHaveCount(0);
  await page.getByRole("button", { name: "Revise" }).click();
  await expect(page.getByRole("heading", { name: /· v2/ })).toBeVisible();
  await page.getByRole("button", { name: "Add line" }).click();
  await page.getByRole("button", { name: "Custom line" }).click();
  await page.getByLabel("Description").fill("After-hours call-out");
  await page.getByLabel("Unit price").fill("150");
  await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("After-hours call-out")).toBeVisible();
  await expect(page.getByText("A$1,188.00")).toBeVisible(); // (930 + 150) * 1.1
});

test("quotes list and dashboard reflect the sent quote", async () => {
  await page.getByRole("link", { name: "Quotes" }).click();
  await expect(page.getByRole("cell", { name: "A$1,023.00" })).toBeVisible();
  await page.getByRole("link", { name: "Dashboard" }).click();
  // open value = Westside (A$165, seeded) + Harbour v1 (A$1,023) waiting on the customer
  const open = page.getByText("Open quotes (value)").locator("xpath=..");
  await expect(open).toContainText("A$1,188.00");
  await expect(page.getByText("Nothing waiting.")).toBeVisible();
});
