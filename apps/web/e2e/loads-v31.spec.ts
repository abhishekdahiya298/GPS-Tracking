import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Loads v3.1 on the website (docs/LOADS_V31.md): loads list chips and sorts, no appointment
 * (FCFS) and team driver in the load form and on the list, a finished load's "Edit details",
 * archive / restore, delete only a load that never started, and service records on the vehicle
 * page. Signed in as the internal-testing admin (fleet + loads). Each test makes its own data.
 */
test.setTimeout(240_000);

const RUN = Date.now().toString(36).toUpperCase().slice(-5);
const ref = (s: string) => `V31-${RUN}-${s}`;
const H = 3_600_000;
const iso = (hours: number) => new Date(Date.now() + hours * H).toISOString();
const PICKUP = { name: "Acme DC", address: "100 Front St W, Toronto, ON", latitude: 43.6453, longitude: -79.3806, radiusM: 500, appointmentAt: null };
const DELIVERY = { name: "Hamilton Yard", address: "1 King St W, Hamilton, ON", latitude: 43.2557, longitude: -79.8711, radiusM: 500, appointmentAt: null };

async function json<T>(r: Awaited<ReturnType<APIRequestContext["get"]>>): Promise<T> {
  expect(r.status(), await r.text()).toBeLessThan(300);
  return (await r.json()) as T;
}
const origin = (page: Page) => ({ origin: new URL(page.url() || "http://localhost").origin });

async function createLoad(page: Page, body: Record<string, unknown>): Promise<{ id: string }> {
  await page.goto("/drivers/loads");
  return json(await page.request.post("/api/loads", { headers: origin(page), data: { driverName: "Sam V31", driverPhone: "(416) 555-0199", pickup: PICKUP, delivery: DELIVERY, sendInvite: false, ...body } }));
}

test("loads list: stage chips, Late, Cancelled, Archived and the new sorts", async ({ page }) => {
  await page.goto("/drivers/loads");
  // Chips with no loads are hidden (FilterTiles); the demo data always has loads in transit and cancelled ones.
  const tiles = page.getByRole("radiogroup", { name: "Filter loads" });
  for (const chip of ["All loads", "In transit", "Cancelled"]) await expect(tiles.getByRole("radio", { name: new RegExp(chip) })).toBeVisible();
  const sort = page.getByRole("combobox", { name: "Sort loads" });
  for (const label of ["Sort: Newest first", "Sort: Pickup time", "Sort: Delivery time"]) await expect(sort.locator("option", { hasText: label })).toHaveCount(1);
  await sort.selectOption("newest");
  await expect(page).toHaveURL(/sort=newest/);
});

test("FCFS stop and team driver: saved, shown as tags, not late while open", async ({ page }) => {
  const r = ref("FCFS");
  const { id } = await createLoad(page, { reference: r, pickup: { ...PICKUP, appointmentAt: iso(-2), fcfs: true, windowEndAt: iso(4) }, coDriverName: "Manpreet V31", coDriverPhone: "(416) 555-0198" });
  const dto = await json<{ late: boolean; pickup: { fcfs: boolean; windowEndAt: string | null }; coDriverName: string }>(await page.request.get(`/api/loads/${id}`));
  expect(dto).toMatchObject({ late: false, pickup: { fcfs: true }, coDriverName: "Manpreet V31" });
  await page.goto(`/drivers/loads?q=${r}&when=any`);
  const row = page.locator("tr", { hasText: r });
  await expect(row.getByText("FCFS", { exact: true })).toBeVisible();
  await expect(row.getByText("Team", { exact: true })).toBeVisible();
  await expect(row.getByText(/Manpreet V31 \(team\)/)).toBeVisible();
});

test("the load form offers No appointment (FCFS) with a closing time, and a team driver", async ({ page }) => {
  await page.goto("/loads/new");
  await page.getByText("Harjit Singh").first().click();
  const fcfs = page.getByLabel(/Pickup: no appointment \(FCFS\)/i);
  await expect(fcfs).toBeVisible();
  await expect(page.locator("#nl-pickup-close")).toHaveCount(0);
  await fcfs.check();
  await expect(page.locator("#nl-pickup-close")).toBeVisible();
  await expect(page.locator("#nl-pickup-at")).toContainText("Opens");
  await expect(page.locator("#nl-co-phone")).toHaveCount(0);
  await page.getByRole("button", { name: "+ Team driver" }).click();
  await expect(page.locator("#nl-co-phone")).toBeVisible();
  await expect(page.locator("#nl-co-name")).toBeDisabled();
});

test("a finished load: Edit details, archive and bring back; one that ran can't be deleted", async ({ page }) => {
  const r = ref("END");
  await page.goto("/drivers/loads");
  const vehicles = await json<{ vehicles: { id: string; devices: unknown[] }[] }>(await page.request.get("/api/vehicles"));
  const truck = vehicles.vehicles.find((v) => v.devices.length) ?? vehicles.vehicles[0]!;
  // Truck-tracked: it starts at once, so it "ran" and can only be archived.
  const { id } = await createLoad(page, { reference: r, trackingMode: "vehicle", vehicleId: truck.id });
  await json(await page.request.post(`/api/loads/${id}/status`, { headers: origin(page), data: { action: "cancel", reason: "V31 test" } }));
  expect((await page.request.delete(`/api/loads/${id}`, { headers: origin(page) })).status()).toBe(409);

  await page.goto(`/loads/${id}`);
  await page.getByRole("button", { name: "Edit details" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.locator("#ended-customerName").fill("Metro Foods V31");
  await dlg.getByRole("button", { name: /Save/ }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByText("Metro Foods V31").first()).toBeVisible();

  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: /Delete load/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: /^Archive$/ }).click();
  await expect(page.getByText(/archived/i).first()).toBeVisible();
  const archived = await json<{ loads: { id: string }[] }>(await page.request.get("/api/loads?archived=1"));
  expect(archived.loads.map((l) => l.id)).toContain(id);
  const active = await json<{ loads: { id: string }[] }>(await page.request.get("/api/loads?filter=all"));
  expect(active.loads.map((l) => l.id)).not.toContain(id);
  await json(await page.request.post(`/api/loads/${id}/status`, { headers: origin(page), data: { action: "restore" } }));
});

test("a load that never started can still be deleted for good", async ({ page }) => {
  const { id } = await createLoad(page, { reference: ref("DEL") });
  await page.goto(`/loads/${id}`);
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: /Delete load/ })).toBeVisible();
  await page.keyboard.press("Escape");
  expect((await page.request.delete(`/api/loads/${id}`, { headers: origin(page) })).status()).toBe(200);
});

test("vehicle page: add a repair with its cost, see the total, remove it", async ({ page }) => {
  await page.goto("/vehicles");
  const vehicles = await json<{ vehicles: { id: string; name: string }[] }>(await page.request.get("/api/vehicles"));
  const v = vehicles.vehicles[0]!;
  await page.goto(`/vehicles/${v.id}?tab=documents`);
  const card = page.locator("#vehicle-service");
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Add a receipt, invoice or repair" }).click();
  const title = `Brake chamber ${RUN}`;
  await card.locator(`#vs-${v.id}-title`).fill(title);
  await card.locator(`#vs-${v.id}-cost`).fill("1240.50");
  await card.locator(`#vs-${v.id}-vendor`).fill("401 Truck Repair");
  await card.getByRole("button", { name: "Save record" }).click();
  await expect(card.getByText(new RegExp(`${title} · \\$1,240\\.50`))).toBeVisible();
  await expect(card.getByText(/^Total \$/)).toBeVisible();
  await card.getByRole("button", { name: `Remove ${title} · $1,240.50` }).click();
  await page.getByRole("button", { name: /^Remove/ }).last().click();
  await expect(card.getByText(title)).toHaveCount(0);
});
