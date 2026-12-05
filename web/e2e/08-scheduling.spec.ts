import { expect, test } from "@playwright/test";
import { loggedInPage, login, outbox, resetData } from "./helpers";

test.beforeEach(resetData);

test("office reassigns a job: new technician is emailed and sees it, the old one doesn't", async ({ browser }) => {
  const office = await loggedInPage(browser, "office@demo.com");
  const p = office.page;
  await p.goto("/inspections?tab=active");
  await p.getByRole("link", { name: "Riverside Apartments" }).click();
  await expect(p.getByText("Waiting for the technician to start this job.")).toBeVisible();
  await p.getByRole("button", { name: "Reschedule / reassign" }).click();
  const d = p.getByRole("dialog");
  await expect(d.getByLabel("Site")).toBeDisabled();
  await d.getByLabel("Technician").selectOption({ label: "Olivia Owner (owner)" });
  await d.getByRole("button", { name: "Save" }).click();
  await expect(p.getByText(/Job updated/)).toBeVisible();
  await expect(p.getByText("Technician: Olivia Owner")).toBeVisible();
  await expect.poll(() => outbox().filter((m) => m.subject === "New job: Riverside Apartments" && m.to === "owner@demo.com").length, { timeout: 20_000 }).toBe(1);

  const tech = await (await browser.newContext()).newPage();
  await login(tech, "tech@demo.com");
  await expect(tech.getByText("Westside Medical — Main Building").first()).toBeVisible();
  await expect(tech.getByText("Riverside Apartments")).toHaveCount(0);
  await Promise.all([office.ctx.close(), tech.context().close()]);
});

test("office reschedules a job: technician gets a 'Job moved' email", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "office@demo.com");
  await page.goto("/inspections?tab=active");
  await page.getByRole("link", { name: "Riverside Apartments" }).click();
  await page.getByRole("button", { name: "Reschedule / reassign" }).click();
  await page.getByRole("dialog").getByLabel("Date & time").fill("2027-01-15T10:30");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/Scheduled (Jan 15, 2027|15 Jan 2027)/)).toBeVisible();
  await expect.poll(() => outbox().filter((m) => m.subject === "Job moved: Riverside Apartments").length, { timeout: 20_000 }).toBe(1);
  await ctx.close();
});

test("cancelling a job removes it from the technician's list", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "office@demo.com");
  await page.goto("/inspections?tab=active");
  await page.getByRole("link", { name: "Riverside Apartments" }).click();
  page.once("dialog", (dlg) => dlg.accept());
  await page.getByRole("button", { name: "Cancel job" }).click();
  await expect(page.getByText("This inspection was cancelled.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reschedule / reassign" })).toHaveCount(0);
  await page.goto("/inspections?tab=cancelled");
  await expect(page.getByRole("link", { name: "Riverside Apartments" })).toBeVisible();
  await expect.poll(() => outbox().filter((m) => m.subject === "Job cancelled: Riverside Apartments").length, { timeout: 20_000 }).toBe(1);

  const tech = await (await browser.newContext()).newPage();
  await login(tech, "tech@demo.com");
  await expect(tech.getByText("Westside Medical — Main Building").first()).toBeVisible();
  await expect(tech.getByText("Riverside Apartments")).toHaveCount(0);
  await Promise.all([ctx.close(), tech.context().close()]);
});

test("calendar shows this week's jobs and schedules from a day", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "office@demo.com");
  await page.goto("/inspections");
  await page.getByRole("button", { name: "Calendar view" }).click();
  await expect(page.getByRole("link", { name: /Riverside Apartments/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Riverside Apartments/ })).toContainText("Tom Technician");

  // filter by technician
  await page.getByLabel("Filter by technician").selectOption({ label: "Olivia Owner" });
  await expect(page.getByRole("link", { name: /Riverside Apartments/ })).toHaveCount(0);
  await page.getByLabel("Filter by technician").selectOption({ label: "All technicians" });

  // next week, add a job on a day
  await page.getByRole("button", { name: "Next week" }).click();
  await page.getByRole("button", { name: /^Schedule on / }).nth(2).click();
  const d = page.getByRole("dialog");
  await expect(d.getByLabel("Date & time")).toHaveValue(/T09:00$/);
  await d.getByLabel("Site").selectOption({ label: "Harbour Tower — 1 Quay Street, Sydney NSW" });
  await d.getByLabel("Technician").selectOption({ label: "Tom Technician" });
  await d.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(page.getByRole("link", { name: /09:00( AM)? · Harbour Tower/ })).toBeVisible();
  await ctx.close();
});

test("search finds inspections and quotes", async ({ browser }) => {
  const { page, ctx } = await loggedInPage(browser, "office@demo.com");
  await page.goto("/inspections?tab=all");
  await expect(page.getByText("4 inspections")).toBeVisible();
  await page.getByPlaceholder("Search site or customer").fill("westside");
  await expect(page.getByText("2 inspections")).toBeVisible();
  await expect(page.getByRole("link", { name: "Riverside Apartments" })).toHaveCount(0);
  await page.getByPlaceholder("Search site or customer").fill("zzz-nothing");
  await expect(page.getByText(/Nothing matches/)).toBeVisible();

  await page.goto("/quotes");
  await page.getByRole("button", { name: "All" }).click();
  await expect(page.getByText("2 quotes")).toBeVisible();
  await page.getByPlaceholder("Search number or customer").fill("harbour");
  await expect(page.getByText("1 quotes")).toBeVisible();
  await ctx.close();
});
