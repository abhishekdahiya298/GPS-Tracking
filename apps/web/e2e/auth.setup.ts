import { test as setup, expect } from "@playwright/test";

const email = process.env.E2E_EMAIL ?? "demo-plan-free-internal-testing-admin@example.com";
const password = process.env.E2E_PASSWORD ?? "Demo@2026";

// Signs in once and saves the session cookie for every "app" test.
setup("sign in", async ({ page }) => {
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 90_000, waitUntil: "commit" });
  await page.context().storageState({ path: "e2e/.auth/user.json" });
});
