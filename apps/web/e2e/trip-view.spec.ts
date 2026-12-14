import { expect, test } from "@playwright/test";

test("expand and collapse a vehicle in the sidebar and replay both history views", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/map");
  const list = page.getByRole("list", { name: "Vehicles" });
  const truck = list.getByRole("button", { name: /^Truck 101/ });
  await truck.click({ timeout: 90000 });
  const details = list.getByRole("region", { name: "Selected vehicle" });
  await expect(details).toBeVisible();
  await details.getByRole("button", { name: "Collapse vehicle details" }).click();
  await expect(details).toBeHidden();
  await truck.click();
  await details.getByRole("button", { name: "Trip history" }).click();
  const model = page.locator("canvas[data-trip-vehicle]");
  await expect(model).toBeVisible({ timeout: 90000 });
  await page.goto("/trips");
  await expect(model).toBeVisible({ timeout: 90000 });
  await page.getByRole("button", { name: "Play the whole window" }).click({ timeout: 90000 });
  await expect(page.getByRole("button", { name: "Pause replay" })).toBeVisible();
});
