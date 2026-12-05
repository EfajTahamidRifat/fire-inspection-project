import { defineConfig, devices } from "@playwright/test";

// End-to-end tests drive a real browser against the full running stack
// (API + worker + storage + built web app). Start it with ../e2e.sh.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "e2e-report" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:4173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: {
      executablePath: process.env.CHROME_PATH || undefined,
      // a simulated microphone, so voice notes can be recorded in tests
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--no-sandbox"],
    },
  },
  projects: [{ name: "chrome", use: { ...devices["Desktop Chrome"], channel: undefined } }],
});
