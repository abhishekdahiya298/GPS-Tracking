import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";

// Load the repo-root .env (as scripts/load-env.* does) so the dev server it may start
// gets RIO_DATABASE_URL, AUTH_SECRET, etc. Variables already set in the shell win.
if (existsSync("../../.env")) process.loadEnvFile("../../.env");

// E2E tests for the web app. Run: pnpm test:e2e  (UI mode: pnpm test:e2e:ui)
// Uses a running dev server on :3000 if there is one, otherwise starts `pnpm dev`.
// Login comes from E2E_EMAIL / E2E_PASSWORD, defaulting to the local demo admin.
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000, // first visit to a page in `next dev` compiles it
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "e2e/.report" }], ["json", { outputFile: "e2e/results.json" }]],
  outputDir: "e2e/.results",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    // Optional: use an already-installed Chrome/Chromium instead of Playwright's download.
    launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {}
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    { name: "public", testMatch: /public\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
    {
      name: "app",
      // Every signed-in spec (app, fleet, loads, settings…); public.spec.ts runs signed out.
      testMatch: /\.spec\.ts$/,
      testIgnore: /public\.spec\.ts/,
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], storageState: "e2e/.auth/user.json" }
    }
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : { command: "pnpm dev", url: baseURL, reuseExistingServer: true, timeout: 180_000 }
});
