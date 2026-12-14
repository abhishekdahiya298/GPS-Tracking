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

test("map settings offer only Photo and Live 3D and the card stays within the sidebar", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/map");
  await page.getByRole("button", { name: "Map settings" }).click({ timeout: 60000 });
  for (const name of ["Live 3D", "Photo"]) {
    await expect(page.getByRole("menuitemradio", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("menuitemradio", { name: /^(Pin|Circle|Square)$/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const list = page.getByRole("list", { name: "Vehicles" });
  await list.getByRole("button", { name: /^Box Truck 106/ }).click({ timeout: 60000 });
  const card = list.getByRole("region", { name: "Selected vehicle" });
  await expect(card).toContainText("DEMO 106");
  await expect(card.getByRole("button", { name: "Trip history" })).toBeVisible();
  expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(page.getByRole("button", { name: "Nearby", exact: true })).toHaveAttribute("aria-expanded", "true", { timeout: 30000 });
  await page.getByRole("button", { name: "Nearby", exact: true }).click();
  await expect(page.getByRole("button", { name: "Nearby", exact: true })).toHaveAttribute("aria-expanded", "false");
});
