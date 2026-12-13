import { test, expect } from "@playwright/test";

// Smoke test: every main page loads for a signed-in user, with no server error
// and no uncaught browser exception.
const pages = [
  "/dashboard", "/map", "/vehicles", "/devices", "/drivers", "/loads",
  "/alerts", "/geofences", "/trips", "/reports", "/maintenance", "/cameras",
  "/settings/account", "/settings/organization", "/settings/team", "/settings/plan"
];

for (const path of pages) {
  test(`loads ${path}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const res = await page.goto(path, { waitUntil: "domcontentloaded" });
    expect(res?.status(), `HTTP status for ${path}`).toBeLessThan(500);
    await expect(page).not.toHaveURL(/\/login/);
    await expect(page.locator("body")).not.toContainText(/Application error|Internal Server Error|Unhandled Runtime Error/);
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    expect(errors, `uncaught errors on ${path}`).toEqual([]);
  });
}
