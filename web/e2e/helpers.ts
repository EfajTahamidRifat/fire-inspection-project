import { expect, type Browser, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BACKEND = path.resolve(__dirname, "../../backend");
export const PASSWORD = "demo-password-1";

function backend(cmd: string): string {
  return execFileSync("python3", ["-m", "scripts.e2e_support", cmd], { cwd: BACKEND, env: process.env, encoding: "utf8" }).trim();
}

/** Fresh database with the demo company, before each test file. */
export const resetData = () => backend("reset");

export interface Mail {
  subject: string;
  to: string;
  text: string;
  attachments: { name: string; type: string; size: number; is_pdf: boolean }[];
}
export const outbox = (): Mail[] => JSON.parse(backend("outbox"));
export const sentQuoteLink = () => backend("link");

export async function login(page: Page, email: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

export async function loggedInPage(browser: Browser, email: string, mobile = false) {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true } : {});
  const page = await ctx.newPage();
  await login(page, email);
  await expect(page.getByRole("button", { name: /log out/i }).first()).toBeAttached();
  return { ctx, page };
}

/** The visible nav links (desktop sidebar). */
export const navLinks = (page: Page) => page.locator("aside nav a").allTextContents();
