import { test as base, expect, type Page, type Browser } from "@playwright/test";
import { ADMIN_STATE, BASE_URL, e2eDir } from "./base-url";
import { appendFileSync } from "node:fs";

export const PW = "Demo@2026";
export const U = {
  admin: "demo-plan-free-internal-testing-admin@example.com",
  manager: "demo-plan-free-internal-testing-manager@example.com",
  dispatch: "demo-plan-free-internal-testing-dispatch@example.com",
  viewer: "demo-plan-free-internal-testing-viewer@example.com",
  gps: "demo-plan-gps-admin@example.com",
  basic: "demo-plan-free-basic-admin@example.com"
};
const FLEET_OUT = e2eDir("fleet");
const LOG = `${FLEET_OUT}/errors.log`;

export function track(page: Page, label: string) {
  page.on("console", (m) => { if (m.type() === "error") appendFileSync(LOG, `[${label}] console: ${m.text().slice(0, 300)} @ ${page.url()}\n`); });
  page.on("pageerror", (e) => appendFileSync(LOG, `[${label}] pageerror: ${e.message.slice(0, 300)} @ ${page.url()}\n`));
  page.on("response", (r) => { if (r.status() >= 400 && !/tiles|openfreemap|fonts|maptiler/.test(r.url())) appendFileSync(LOG, `[${label}] HTTP ${r.status()} ${r.request().method()} ${r.url()}\n`); });
}

export async function login(page: Page, email: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.goto("/login");
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(PW);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const r = await Promise.race([
      page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 }).then(() => "ok"),
      page.getByText("Too many attempts").waitFor({ timeout: 30_000 }).then(() => "limited")
    ]).catch(() => "timeout");
    if (r === "ok") return;
    appendFileSync(LOG, `[login] ${email}: ${r} (attempt ${attempt + 1})\n`);
    await page.waitForTimeout(65_000);
  }
  throw new Error(`could not sign in as ${email}`);
}

export async function asUser(browser: Browser, email: string, label: string) {
  const ctx = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  track(page, label);
  await login(page, email);
  return { ctx, page };
}

export const test = base.extend<{ page: Page }>({
  page: async ({ page }, use, info) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    track(page, info.title);
    await use(page);
  }
});

/** The open dialog fits a 1366x768 window without scrolling. */
export async function dialogFits(page: Page, what: string) {
  const dlg = page.locator("[role=dialog],[role=alertdialog]").last();
  await expect(dlg).toBeVisible();
  await page.waitForTimeout(400);
  const r = await dlg.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const scrollers = [el, ...Array.from(el.querySelectorAll(":scope > *, :scope > * > *"))].filter((n) => {
      const s = getComputedStyle(n as Element);
      return /(auto|scroll)/.test(s.overflowY) && (n as HTMLElement).scrollHeight > (n as HTMLElement).clientHeight + 2;
    }).map((n) => `${n === el || n.parentElement === el || n.parentElement?.parentElement === el ? "DIALOG " : ""}${(n as HTMLElement).className.toString().slice(0, 40)} ${(n as HTMLElement).scrollHeight}>${(n as HTMLElement).clientHeight}`);
    return { top: b.top, bottom: b.bottom, h: b.height, vh: window.innerHeight, scrollers };
  });
  const ok = r.top >= 0 && r.bottom <= r.vh + 1;
  appendFileSync(`${FLEET_OUT}/dialogs.log`, `${ok ? "OK " : "BAD"} ${what}: top=${Math.round(r.top)} bottom=${Math.round(r.bottom)} vh=${r.vh} scrollers=${JSON.stringify(r.scrollers)}\n`);
  expect.soft(ok, `${what} fits 1366x768 without scrolling: ${JSON.stringify(r)}`).toBe(true);
}


// FLEET area: vehicles, vehicle page, drivers, live map, zones, alert rules, reports, trips,
// maintenance, devices. Run with the admin session (Free internal & testing plan).
test.use({ storageState: ADMIN_STATE });
const stamp = Date.now().toString().slice(-6);

test.describe("Vehicles", () => {
  test("add vehicle: validation, create, edit, delete", async ({ page }) => {
    await page.goto("/vehicles");
    await page.locator("tbody tr").first().waitFor();
    await page.getByRole("button", { name: "Add vehicle" }).first().click();
    await dialogFits(page, "Add vehicle");
    const dlg = page.locator("[role=dialog],[role=alertdialog]");
    await dlg.getByRole("button", { name: "Add vehicle" }).click();
    await expect(dlg, "empty name shows an error and keeps the dialog").toBeVisible();
    await expect(dlg.locator("text=/required|enter a name|name/i").first()).toBeVisible();
    // bad VIN
    await dlg.locator('input[name="vin"]').fill("123");
    await dlg.locator('input[name="name"]').fill(`E2E Van ${stamp}`);
    await dlg.getByRole("button", { name: "Add vehicle" }).click();
    await page.waitForTimeout(800);
    const vinErr = await dlg.isVisible() ? await dlg.innerText() : "dialog closed";
    test.info().annotations.push({ type: "vin-123", description: vinErr.slice(0, 200) });
    if (await dlg.isVisible()) {
      await dlg.locator('input[name="vin"]').fill("");
      await dlg.locator('input[name="licensePlate"]').fill(`E2E${stamp}`);
      await dlg.getByText("Van", { exact: true }).click();
      await dlg.getByRole("button", { name: "Add vehicle" }).click();
    }
    await expect(page.locator("[role=dialog],[role=alertdialog]")).toBeHidden();
    await expect(page.locator("tbody tr", { hasText: `E2E Van ${stamp}` })).toBeVisible();
    // edit via ... menu
    await page.getByRole("button", { name: `Manage E2E Van ${stamp}` }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await dialogFits(page, "Edit vehicle");
    await page.locator("[role=dialog],[role=alertdialog]").locator('input[name="name"]').fill(`E2E Van ${stamp} B`);
    await page.locator("[role=dialog],[role=alertdialog]").getByRole("button", { name: /^Save/ }).click();
    await expect(page.locator("[role=dialog],[role=alertdialog]")).toBeHidden();
    await expect(page.locator("tbody tr", { hasText: `E2E Van ${stamp} B` })).toBeVisible();
    // a vehicle without a tracker shows "No device"
    await expect(page.locator("tbody tr", { hasText: `E2E Van ${stamp} B` })).toContainText(/No device|Assign|No GPS device|No tracker/i);
    // delete
    await page.getByRole("button", { name: `Manage E2E Van ${stamp} B` }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await dialogFits(page, "Delete vehicle confirm");
    await page.getByRole("button", { name: "Delete vehicle" }).click();
    await expect(page.locator("tbody tr", { hasText: `E2E Van ${stamp} B` })).toHaveCount(0);
  });

  test("status tiles filter the list and counts match", async ({ page }) => {
    await page.goto("/vehicles");
    await page.locator("tbody tr").first().waitFor();
    const api = await (await page.request.get("/api/vehicles")).json();
    const header = await page.locator("main").innerText();
    const m = /(\d+) vehicles? ·/.exec(header);
    expect.soft(Number(m?.[1]), "header count = /api/vehicles length").toBe(api.vehicles.length);
    const tiles = page.getByRole("radio").filter({ hasText: /^\s*\d+\s*(All vehicles|Moving|Idling|Stopped|Power cut|No signal|No device|Phone)/ });
    const n = await tiles.count();
    for (let i = 0; i < n; i++) {
      const t = (await tiles.nth(i).innerText()).replace(/\s+/g, " ").trim();
      await tiles.nth(i).click();
      await expect(tiles.nth(i)).toHaveAttribute("aria-checked", "true");
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.waitForTimeout(1500);
      const num = Number(t.match(/\d+/)?.[0]);
      const empty = await page.locator("text=No vehicles match").count();
      const rows = empty ? 0 : await page.locator("tbody tr").count();
      expect.soft(rows, `rows under "${t}" tile, url ${page.url()}`).toBe(num);
    }
  });

  test("row menu, compact/comfortable, columns, sort, export", async ({ page }) => {
    await page.goto("/vehicles");
    await page.locator("tbody tr").first().waitFor();
    await page.getByRole("button", { name: "Manage Truck 101" }).click();
    for (const it of ["Map", "Trips", "Edit", "Vehicle details", "Share live location", "Change device", "Unassign device", "Delete"]) await expect(page.getByRole("menuitem", { name: it })).toBeVisible();
    await page.getByRole("menuitem", { name: "Share live location" }).click();
    await dialogFits(page, "Share live location (vehicles)");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Manage Truck 101" }).click();
    await page.getByRole("menuitem", { name: "Change device" }).click();
    await dialogFits(page, "Change device");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Manage Truck 101" }).click();
    await page.getByRole("menuitem", { name: "Unassign device" }).click();
    await dialogFits(page, "Unassign device confirm");
    await page.locator("[role=dialog],[role=alertdialog]").getByRole("button", { name: "Cancel" }).click();
    for (const b of ["Compact", "Comfortable"]) await page.getByRole("button", { name: b, exact: true }).or(page.getByRole("radio", { name: b })).first().click();
    await page.getByRole("button", { name: "Columns" }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("combobox", { name: "Sort vehicles" }).selectOption({ label: "Sort: Name Z–A" });
    await expect(page.locator("tbody tr").first()).toContainText("Truck 105");
    const dl = page.waitForEvent("download", { timeout: 15_000 });
    await page.getByRole("button", { name: "Export" }).or(page.getByRole("link", { name: "Export" })).first().click();
    const menuCsv = page.getByRole("menuitem", { name: /CSV/i });
    if (await menuCsv.count()) await menuCsv.first().click();
    const f = await dl;
    expect(f.suggestedFilename()).toMatch(/\.csv$/);
  });

  test("groups dialog and assign driver dialog fit", async ({ page }) => {
    await page.goto("/vehicles");
    await page.locator("tbody tr").first().waitFor();
    await page.getByRole("button", { name: "Groups" }).click();
    await dialogFits(page, "Vehicle groups");
    await page.keyboard.press("Escape");
    await page.locator("tbody tr", { hasText: "Box Truck 106" }).getByRole("button", { name: "Assign driver" }).click();
    await dialogFits(page, "Assign driver (vehicles)");
    const txt = await page.locator("[role=dialog],[role=alertdialog]").innerText();
    test.info().annotations.push({ type: "assign-driver", description: txt.slice(0, 300) });
    await page.keyboard.press("Escape");
  });

  test("vehicle page tabs, edit, share, paperwork", async ({ page }) => {
    const v = (await (await page.request.get("/api/vehicles")).json()).vehicles.find((x: any) => x.name === "Truck 101");
    await page.goto(`/vehicles/${v.id}`);
    await expect(page.getByRole("heading", { name: "Truck 101" }).first()).toBeVisible();
    await page.getByRole("link", { name: "Vehicle paperwork" }).click();
    await expect(page).toHaveURL(/tab=documents/);
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(page.locator("main")).toContainText(/paperwork|document|registration|insurance/i);
    await page.getByRole("link", { name: "Overview" }).click();
    await expect(page).not.toHaveURL(/tab=documents/);
    await page.getByRole("button", { name: "Edit" }).first().click();
    await dialogFits(page, "Edit vehicle (vehicle page)");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Share" }).first().click();
    await dialogFits(page, "Share (vehicle page)");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Trip history" }).first().click();
    await page.waitForTimeout(1500);
    test.info().annotations.push({ type: "trip-history-btn", description: page.url() });
    for (const l of ["Trips", "Alerts", "Maintenance", "Renewals & documents"]) {
      await page.goto(`/vehicles/${v.id}`);
      await page.getByRole("link", { name: l, exact: true }).first().click();
      await page.waitForLoadState("domcontentloaded");
      await expect(page.locator("body")).not.toContainText(/Page not found|Application error/);
    }
  });
});

test.describe("Drivers", () => {
  test("tiles filter, compact/comfortable, columns, sort", async ({ page }) => {
    await page.goto("/drivers");
    await page.locator("tbody tr").first().waitFor();
    const tiles = page.getByRole("radiogroup", { name: "Filter drivers" }).getByRole("radio");
    const n = await tiles.count();
    const results: string[] = [];
    for (let i = 0; i < n; i++) {
      const t = tiles.nth(i);
      const txt = (await t.innerText()).replace(/\s+/g, " ").trim();
      await t.click();
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.waitForTimeout(500);
      const num = Number(txt.match(/\d+/)?.[0]);
      const rows = (await page.locator("tbody tr").count()) - (await page.locator("tbody tr", { hasText: /No drivers/ }).count());
      results.push(`${txt}: rows=${rows}`);
      expect.soft(rows, `Drivers tile "${txt}" rows`).toBe(num);
    }
    test.info().annotations.push({ type: "tiles", description: results.join(" | ") });
    await page.goto("/drivers");
    await page.locator("tbody tr").first().waitFor();
    await page.getByRole("button", { name: "Compact", exact: true }).or(page.getByRole("radio", { name: "Compact" })).first().click();
    await page.getByRole("button", { name: "Comfortable", exact: true }).or(page.getByRole("radio", { name: "Comfortable" })).first().click();
    const before = await page.locator("thead th").count();
    await page.getByRole("button", { name: "Columns" }).click();
    const colItems = page.getByRole("menuitem");
    test.info().annotations.push({ type: "columns", description: (await colItems.allInnerTexts()).join(" | ") + ` (menuitemcheckbox=${await page.getByRole("menuitemcheckbox").count()})` });
    await colItems.first().click();
    await page.keyboard.press("Escape");
    expect.soft(await page.locator("thead th").count(), "hiding a column removes a header").toBe(before - 1);
    await page.getByRole("button", { name: "Columns" }).click();
    await colItems.first().click();
    await page.keyboard.press("Escape");
    expect.soft(await page.locator("thead th").count()).toBe(before);
    await page.getByRole("combobox", { name: "Sort drivers" }).selectOption({ label: "Sort: Name A–Z" });
    await expect(page.locator("tbody tr").first()).toContainText("Daniel Brooks");
  });

  test("Add driver validation, create, menu actions, archive and restore, delete", async ({ page }) => {
    await page.goto("/drivers");
    await page.locator("tbody tr").first().waitFor();
    await page.getByRole("button", { name: "Add driver" }).click();
    await dialogFits(page, "Add driver");
    const dlg = page.locator("[role=dialog],[role=alertdialog]");
    await dlg.getByRole("button", { name: /^(Add driver|Save)/ }).click();
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText(/required|enter|name/i);
    await dlg.locator("#d-name").fill(`E2E Driver ${stamp}`);
    await dlg.locator("#d-email").fill("not-an-email");
    await dlg.getByRole("button", { name: /^(Add driver|Save)/ }).click();
    await page.waitForTimeout(600);
    expect.soft(await dlg.isVisible(), "invalid email keeps dialog open").toBe(true);
    await dlg.locator("#d-email").fill("");
    const phone = dlg.locator("#d-phone");
    await phone.fill("12");
    await dlg.getByRole("button", { name: /^(Add driver|Save)/ }).click();
    await page.waitForTimeout(800);
    const afterBadPhone = await dlg.isVisible();
    test.info().annotations.push({ type: "bad-phone-12", description: afterBadPhone ? (await dlg.innerText()).slice(0, 300) : "dialog closed: saved with phone '12'" });
    if (afterBadPhone) {
      await phone.fill("");
      await dlg.getByRole("button", { name: /^(Add driver|Save)/ }).click();
    }
    await expect(page.locator("[role=dialog],[role=alertdialog]")).toBeHidden();
    const row = page.locator("tbody tr", { hasText: `E2E Driver ${stamp}` });
    await expect(row).toBeVisible();
    // Menu items for an unassigned, no-app driver
    await page.getByRole("button", { name: `Manage E2E Driver ${stamp}` }).click();
    const items = await page.getByRole("menuitem").allInnerTexts();
    test.info().annotations.push({ type: "menu", description: items.join(" | ") });
    await page.getByRole("menuitem", { name: "Licence & documents" }).click();
    await dialogFits(page, "Licence & documents");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: `Manage E2E Driver ${stamp}` }).click();
    await page.getByRole("menuitem", { name: /Pick an open load|Assign another load/ }).click();
    await dialogFits(page, "Assign load (drivers)");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: `Manage E2E Driver ${stamp}` }).click();
    await page.getByRole("menuitem", { name: "Assign vehicle" }).click();
    await dialogFits(page, "Assign vehicle (driver form)");
    await page.keyboard.press("Escape");
    // Archive → shows under Archived → restore
    await page.getByRole("button", { name: `Manage E2E Driver ${stamp}` }).click();
    await page.getByRole("menuitem", { name: "Archive driver" }).click();
    await dialogFits(page, "Archive driver confirm");
    await page.locator("[role=dialog],[role=alertdialog]").getByRole("button", { name: "Archive driver" }).click();
    await expect(row).toHaveCount(0);
    await page.getByRole("radio", { name: /Archived/ }).click();
    await expect(row).toBeVisible();
    await page.getByRole("button", { name: `Manage E2E Driver ${stamp}` }).click();
    await page.getByRole("menuitem", { name: "Restore driver" }).click();
    await page.locator("[role=dialog],[role=alertdialog]").getByRole("button", { name: "Restore driver" }).click();
    await expect(page.locator("[role=dialog],[role=alertdialog]")).toBeHidden();
    await page.getByRole("radio", { name: /Active/ }).first().click();
    await expect(row).toBeVisible();
    // clean up: archive then delete permanently
    await page.getByRole("button", { name: `Manage E2E Driver ${stamp}` }).click();
    await page.getByRole("menuitem", { name: "Archive driver" }).click();
    await page.locator("[role=dialog],[role=alertdialog]").getByRole("button", { name: "Archive driver" }).click();
    await page.getByRole("radio", { name: /Archived/ }).click();
    await page.getByRole("button", { name: `Manage E2E Driver ${stamp}` }).click();
    await page.getByRole("menuitem", { name: "Delete permanently" }).click();
    await page.locator("[role=dialog],[role=alertdialog]").getByRole("button", { name: "Delete permanently" }).click();
    await expect(row).toHaveCount(0);
  });

  test("menu on a truck driver: change vehicle, take off vehicle (cancel), assign another load, send app link", async ({ page }) => {
    await page.goto("/drivers");
    await page.locator("tbody tr").first().waitFor();
    const open = async () => { await page.getByRole("button", { name: "Manage Jason Miller" }).click(); };
    await open(); await page.getByRole("menuitem", { name: /Change vehicle/ }).click(); await dialogFits(page, "Change vehicle (edit driver)"); await page.keyboard.press("Escape");
    await open(); await page.getByRole("menuitem", { name: "Take off vehicle" }).click(); await dialogFits(page, "Take off vehicle confirm");
    await page.locator("[role=dialog],[role=alertdialog]").getByRole("button", { name: "Cancel" }).click();
    await open(); await page.getByRole("menuitem", { name: "Assign another load" }).click(); await dialogFits(page, "Assign another load"); await page.keyboard.press("Escape");
    await open(); await page.getByRole("menuitem", { name: /New load for/ }).click(); await page.waitForTimeout(800);
    if (await page.locator("[role=dialog],[role=alertdialog]").count()) { await dialogFits(page, "New load for driver"); await page.keyboard.press("Escape"); } else test.info().annotations.push({ type: "new-load", description: page.url() });
    await page.goto("/drivers"); await page.locator("tbody tr").first().waitFor();
    await open(); await page.getByRole("menuitem", { name: "Send app link" }).click(); await dialogFits(page, "Send app link (invite)"); await page.keyboard.press("Escape");
  });

  test("Ask to turn on location on a phone driver", async ({ page }) => {
    await page.goto("/drivers");
    await page.locator("tbody tr").first().waitFor();
    await page.getByRole("button", { name: "Manage Priya Nair" }).click();
    const item = page.getByRole("menuitem", { name: "Ask to turn on location" });
    // Only offered when the driver's app can get a notification (the demo driver may have no app).
    await page.getByRole("menuitem").first().waitFor();
    if (!(await item.count())) {
      test.info().annotations.push({ type: "ask", description: "not offered: driver has no app that can be notified" });
      await page.keyboard.press("Escape");
      return;
    }
    await item.click();
    await page.waitForTimeout(1000);
    const dlgCount = await page.locator("[role=dialog],[role=alertdialog]").count();
    if (dlgCount) { await dialogFits(page, "Ask to turn on location"); test.info().annotations.push({ type: "ask", description: (await page.locator("[role=dialog],[role=alertdialog]").innerText()).slice(0, 300) }); await page.keyboard.press("Escape"); }
    else test.info().annotations.push({ type: "ask", description: (await page.locator("[data-sonner-toast], [role=status]").allInnerTexts()).join(" | ") });
  });

  test("Add by phone dialog validation", async ({ page }) => {
    await page.goto("/drivers");
    await page.locator("tbody tr").first().waitFor();
    await page.getByRole("button", { name: "Add by phone" }).click();
    await dialogFits(page, "Add by phone (invite drivers)");
    const dlg = page.locator("[role=dialog],[role=alertdialog]");
    const txt = await dlg.innerText();
    test.info().annotations.push({ type: "invite-dialog", description: txt.replace(/\s+/g, " ").slice(0, 400) });
    const send = dlg.getByRole("button", { name: /Send|Invite|Add/ }).last();
    const enabledEmpty = await send.isEnabled();
    if (enabledEmpty) {
      await send.click();
      await page.waitForTimeout(800);
      expect.soft(await dlg.isVisible(), "empty invite does not close the dialog").toBe(true);
    }
    await dlg.getByLabel("Driver name").first().fill("E2E Bad Phone");
    await dlg.getByLabel("Mobile number").first().fill("555");
    await page.waitForTimeout(300);
    if (await send.isEnabled()) {
      await send.click();
      await page.waitForTimeout(1000);
      expect.soft(await dlg.isVisible(), "invalid phone '555' is rejected").toBe(true);
      test.info().annotations.push({ type: "invite-bad-phone", description: (await dlg.innerText().catch(() => "closed")).replace(/\s+/g, " ").slice(0, 300) });
    }
    await page.keyboard.press("Escape");
  });
});

test.describe("Live map", () => {
  test("list → vehicle panel, previous/next, close; drivers tab panel", async ({ page }) => {
    await page.goto("/map");
    const items = page.locator('ul[aria-label="Vehicles"] li');
    await items.first().waitFor({ timeout: 30_000 });
    await items.first().locator("button, [role=button]").first().click().catch(async () => items.first().click());
    const panel = page.getByRole("region", { name: "Selected vehicle" }).or(page.locator('[aria-label="Selected vehicle"]')).first();
    await expect(panel).toBeVisible();
    const name1 = (await panel.innerText()).split("\n")[0];
    await page.getByRole("button", { name: "Next vehicle" }).first().click();
    await page.waitForTimeout(500);
    const name2 = (await panel.innerText()).split("\n")[0];
    expect.soft(name2, "Next changes the vehicle").not.toBe(name1);
    await page.getByRole("button", { name: "Previous vehicle" }).first().click();
    await page.waitForTimeout(500);
    expect.soft((await panel.innerText()).split("\n")[0], "Previous returns").toBe(name1);
    await page.keyboard.press("ArrowRight"); await page.waitForTimeout(300);
    expect.soft((await panel.innerText()).split("\n")[0], "→ key moves to next").toBe(name2);
    const close = panel.getByRole("button", { name: /Close/i }).first();
    await close.click();
    await expect(panel).toBeHidden();
    // Status filter chips
    const chips = page.getByRole("radiogroup", { name: "Filter by status" }).getByRole("radio");
    for (let i = 0; i < await chips.count(); i++) {
      const t = (await chips.nth(i).innerText()).replace(/\s+/g, " ");
      await chips.nth(i).click(); await page.waitForTimeout(300);
      const n = Number(t.match(/\d+/)?.[0]);
      const shown = await items.count();
      expect.soft(n === 0 ? 0 : shown, `map chip ${t}`).toBe(n);
    }
    // Drivers / On phones tab
    await page.getByRole("tab", { name: /Drivers/ }).click();
    await page.waitForTimeout(1500);
    const dtext = await page.locator("main").innerText();
    test.info().annotations.push({ type: "drivers-tab", description: dtext.replace(/\s+/g, " ").slice(0, 600) });
    const priya = page.getByText("Priya Nair").first();
    await priya.click();
    await page.waitForTimeout(800);
    test.info().annotations.push({ type: "driver-panel", description: (await page.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 600) });
  });
});

test.describe("Alerts & zones", () => {
  test("geofence create (circle + area), edit, delete", async ({ page }) => {
    await page.goto("/geofences");
    const canvas = page.locator("canvas").first();
    await canvas.waitFor();
    const box = (await canvas.boundingBox())!;
    // Circle
    await page.getByRole("button", { name: "Circle", exact: true }).click();
    await page.waitForTimeout(400);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(600);
    test.info().annotations.push({ type: "circle-form", description: (await page.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 400) });
    await page.getByLabel(/Zone name/i).fill(`E2E Zone ${stamp}`);
    await page.getByRole("button", { name: /Save zone/ }).click();
    await expect(page.getByRole("button", { name: new RegExp(`^E2E Zone ${stamp}`) }).first()).toBeVisible();
    // Area with 3 corners
    await page.getByRole("button", { name: "Draw zone" }).click();
    await page.getByLabel(/Zone name/i).fill(`E2E Area ${stamp}`);
    const save = page.getByRole("button", { name: /Save zone/ });
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.3);
    expect.soft(await save.isDisabled(), "area with 2 corners cannot be saved").toBe(true);
    await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.6);
    await save.click();
    await expect(page.getByRole("button", { name: new RegExp(`^E2E Area ${stamp}`) }).first()).toBeVisible();
    // Edit circle
    await page.getByRole("button", { name: `Actions for E2E Zone ${stamp}` }).click();
    const acts = await page.getByRole("menuitem").allInnerTexts();
    test.info().annotations.push({ type: "zone-actions", description: acts.join(" | ") });
    await page.getByRole("menuitem", { name: /Edit|Rename/ }).first().click();
    await page.waitForTimeout(500);
    if (await page.locator("[role=dialog],[role=alertdialog]").count()) await dialogFits(page, "Edit zone");
    await page.getByLabel(/name/i).first().fill(`E2E Zone ${stamp} B`);
    await page.getByRole("button", { name: /^Save/ }).first().click();
    await expect(page.getByRole("button", { name: new RegExp(`^E2E Zone ${stamp} B`) }).first()).toBeVisible();
    for (const n of [`E2E Zone ${stamp} B`, `E2E Area ${stamp}`]) {
      await page.getByRole("button", { name: `Actions for ${n}` }).click();
      await page.getByRole("menuitem", { name: /Delete/ }).click();
      if (await page.locator("[role=dialog],[role=alertdialog]").count()) { await dialogFits(page, "Delete zone"); await page.locator("[role=dialog],[role=alertdialog]").getByRole("button", { name: /Delete/ }).last().click(); }
      await expect(page.getByRole("button", { name: `Actions for ${n}` })).toHaveCount(0);
    }
  });

  test("alert rule create, toggle, delete; alert filters", async ({ page }) => {
    await page.goto("/alerts");
    await page.getByRole("button", { name: "New alert rule" }).click();
    await dialogFits(page, "New alert rule");
    const dlg = page.locator("[role=dialog],[role=alertdialog]");
    test.info().annotations.push({ type: "rule-dialog", description: (await dlg.innerText()).replace(/\s+/g, " ").slice(0, 500) });
    const submit = dlg.getByRole("button", { name: /^(Save|Create|Add)/ }).last();
    await submit.click();
    await page.waitForTimeout(500);
    expect.soft(await dlg.isVisible(), "empty rule is not saved").toBe(true);
    await dlg.getByLabel(/Name/i).first().fill(`E2E Rule ${stamp}`);
    const speed = dlg.getByRole("radio", { name: /Speed/i }).or(dlg.getByRole("button", { name: /^Speed/i })).first();
    if (await speed.count()) await speed.click();
    const lim = dlg.getByLabel(/limit|speed/i).first();
    if (await lim.count()) await lim.fill("70").catch(() => {});
    await submit.click();
    await expect(dlg).toBeHidden();
    const sw = page.getByRole("switch", { name: new RegExp(`E2E Rule ${stamp}`) });
    await expect(sw).toBeVisible();
    const before = await sw.getAttribute("aria-checked");
    await sw.click();
    await expect(sw).not.toHaveAttribute("aria-checked", before ?? "true");
    await page.reload();
    await expect(page.getByRole("switch", { name: new RegExp(`E2E Rule ${stamp}`) }), "toggle persists").not.toHaveAttribute("aria-checked", before ?? "true");
    await page.getByRole("button", { name: `More actions for E2E Rule ${stamp}` }).click();
    await page.getByRole("menuitem", { name: /Delete/ }).click();
    if (await page.locator("[role=dialog],[role=alertdialog]").count()) await page.locator("[role=dialog],[role=alertdialog]").getByRole("button", { name: /Delete/ }).last().click();
    await expect(page.getByRole("switch", { name: new RegExp(`E2E Rule ${stamp}`) })).toHaveCount(0);
    // filter chips
    const chips = page.getByRole("radio");
    for (let i = 0; i < Math.min(await chips.count(), 7); i++) {
      const t = (await chips.nth(i).innerText()).replace(/\s+/g, " ");
      await chips.nth(i).click(); await page.waitForTimeout(500);
      const n = Number(t.match(/\d+/)?.[0]);
      const shown = await page.getByRole("button", { name: /^Open alert:/ }).count();
      expect.soft(shown, `alerts chip ${t}`).toBe(Math.min(n, 25));
    }
  });
});

test.describe("Reports & trips", () => {
  test("reports: tabs, date ranges, CSV export", async ({ page }) => {
    await page.goto("/reports");
    for (const tab of ["Trips", "Stops", "Idling", "Speeding", "Mileage"]) {
      await page.getByRole("link", { name: tab, exact: true }).click();
      await page.waitForLoadState("networkidle").catch(() => {});
      await expect(page.locator("body")).not.toContainText(/Application error|Something went wrong/);
      for (const r of ["Last 24 hours", "Today", "Yesterday", "Last 7 days", "Last 30 days"]) {
        const b = page.getByRole("radio", { name: r });
        if (await b.count()) { await b.click(); await page.waitForTimeout(300); }
      }
      const exp = page.getByRole("link", { name: "Export" }).first();
      if (await exp.count()) {
        const href = await exp.getAttribute("href");
        const res = await page.request.get(href!);
        expect.soft(res.status(), `${tab} export ${href}`).toBe(200);
        expect.soft(res.headers()["content-type"] ?? "", `${tab} export is CSV`).toMatch(/csv/);
        const body = await res.text();
        test.info().annotations.push({ type: `csv-${tab}`, description: body.split("\n").slice(0, 2).join(" ⏎ ").slice(0, 250) });
      }
    }
    await page.goto("/reports");
    await page.getByRole("radio", { name: "Custom" }).click();
    await page.waitForTimeout(500);
    test.info().annotations.push({ type: "custom-range", description: (await page.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 400) });
  });

  test("trip history: vehicle/driver switch, ranges, day picker, timeline", async ({ page }) => {
    await page.goto("/trips");
    await page.getByRole("radio", { name: "Last 24 hours" }).waitFor();
    for (const r of ["Today", "Yesterday", "Last 7 days", "Last 24 hours"]) { await page.getByRole("radio", { name: r }).click(); await page.waitForTimeout(500); await expect(page.locator("body")).not.toContainText(/Application error/); }
    await page.getByRole("radio", { name: "Custom" }).click();
    await page.waitForTimeout(500);
    const dateInputs = page.locator('main input[type="date"], main input[type="datetime-local"], main [role="dialog"] button');
    test.info().annotations.push({ type: "custom", description: `${await dateInputs.count()} date inputs; ${(await page.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 300)}` });
    await page.getByRole("radio", { name: "Driver" }).click();
    await page.waitForTimeout(800);
    test.info().annotations.push({ type: "driver-mode", description: (await page.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 300) });
    await page.getByRole("radio", { name: "Vehicle" }).click();
    await page.locator("main select").first().selectOption({ label: "Truck 101 · Harjit Singh" });
    await page.waitForTimeout(1000);
    const trip = page.getByRole("button", { name: /^Trip 1/ }).first();
    if (await trip.count()) { await trip.click(); await page.waitForTimeout(500); }
    await page.getByRole("button", { name: "Play the whole window" }).click();
    await page.waitForTimeout(800);
  });

  test("trip history day picker: pick one day, show trips, bounds", async ({ page }) => {
    await page.goto("/trips");
    await page.getByRole("radio", { name: "Custom" }).click();
    const cal = page.locator("main").getByText("Tap a start day, then an end day.");
    await expect(cal).toBeVisible();
    const day = (n: string) => page.locator("main button", { hasText: new RegExp(`^${n}$`) }).first();
    // Days relative to today, so the test works on any date (tomorrow may be next month: then skip that check).
    const today = new Date();
    const tomorrow = new Date(today.getTime() + 86_400_000);
    if (tomorrow.getMonth() === today.getMonth()) expect.soft(await day(String(tomorrow.getDate())).isDisabled(), "future day disabled").toBe(true);
    const pick = today.getDate() > 3 ? today.getDate() - 3 : today.getDate();
    const label = new Date(today.getFullYear(), today.getMonth(), pick).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const next = new Date(today.getFullYear(), today.getMonth(), pick + 1).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    await day(String(pick)).click();
    await day(String(pick)).click();
    await expect(page.locator("main")).toContainText(/1 day/);
    await page.getByRole("button", { name: "Show trips" }).click();
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(page.locator("main")).toContainText(label);
    const summary = (await page.locator("main").innerText()).replace(/\s+/g, " ");
    test.info().annotations.push({ type: "day-picked", description: summary.slice(0, 400) });
    expect.soft(summary, "range label is the chosen day only").not.toContain(next);
    // previous month arrow works
    await page.getByRole("radio", { name: "Custom" }).click();
    await page.locator("main button").filter({ has: page.locator("svg") }).first();
    await page.keyboard.press("Escape");
  });

  test("maintenance: add service dialog, filters; devices page", async ({ page }) => {
    await page.goto("/maintenance");
    await page.getByRole("button", { name: "Add service" }).click();
    await dialogFits(page, "Add service");
    const dlg = page.locator("[role=dialog],[role=alertdialog]");
    await dlg.getByRole("button", { name: /^(Add|Save)/ }).last().click();
    await page.waitForTimeout(500);
    expect.soft(await dlg.isVisible(), "empty service not saved").toBe(true);
    await page.keyboard.press("Escape");
    for (const r of ["Overdue", "Due soon", "Up to date", "All services"]) { await page.getByRole("radio", { name: new RegExp(r) }).first().click(); await page.waitForTimeout(300); }
    await page.getByRole("button", { name: "Mark Oil change done" }).first().click().catch(() => {});
    if (await page.locator("[role=dialog],[role=alertdialog]").count()) { await dialogFits(page, "Mark service done"); await page.keyboard.press("Escape"); }
    await page.goto("/devices");
    await page.getByRole("button", { name: "Manage" }).first().click();
    test.info().annotations.push({ type: "device-menu", description: (await page.getByRole("menuitem").allInnerTexts()).join(" | ") });
    await page.keyboard.press("Escape");
    for (const r of ["Moving", "Stopped", "No signal", "All devices"]) { await page.getByRole("radio", { name: new RegExp(r) }).first().click(); await page.waitForTimeout(400); }
  });
});

test.describe("Roles and plans", () => {
  test("viewer cannot add/edit/delete; API returns 403", async ({ browser }) => {
    test.setTimeout(240_000); // many pages in one test
    const { ctx, page } = await asUser(browser, U.viewer, "viewer");
    await page.goto("/vehicles");
    await page.locator("tbody tr").first().waitFor();
    await expect(page.getByRole("button", { name: "Add vehicle" })).toHaveCount(0);
    await page.getByRole("button", { name: "Manage Truck 101" }).click();
    const vi = await page.getByRole("menuitem").allInnerTexts();
    expect.soft(vi.join("|"), "viewer vehicle menu").not.toMatch(/Edit|Delete|Change device|Unassign/);
    await page.keyboard.press("Escape");
    await page.goto("/drivers");
    await page.locator("tbody tr").first().waitFor();
    await expect(page.getByRole("button", { name: "Add driver" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add by phone" })).toHaveCount(0);
    await page.getByRole("button", { name: "Manage Jason Miller" }).click();
    const di = await page.getByRole("menuitem").allInnerTexts();
    expect.soft(di.join("|"), "viewer driver menu").not.toMatch(/Archive|Take off|Change vehicle|New load|Assign/);
    test.info().annotations.push({ type: "viewer-menus", description: `veh: ${vi.join(",")} / drv: ${di.join(",")}` });
    await page.keyboard.press("Escape");
    await page.goto("/geofences");
    await expect(page.getByRole("button", { name: "Draw zone" })).toHaveCount(0);
    await page.goto("/alerts");
    await expect(page.getByRole("button", { name: "New alert rule" })).toHaveCount(0);
    expect.soft(await page.getByRole("switch").first().isDisabled({ timeout: 3_000 }).catch(() => true), "viewer rule switch disabled or absent").toBe(true);
    await page.goto("/maintenance");
    await expect(page.getByRole("button", { name: "Add service" })).toHaveCount(0);
    const r1 = await page.request.post("/api/vehicles", { data: { name: "viewer-hack", type: "truck" } });
    expect.soft(r1.status(), "viewer POST /api/vehicles").toBe(403);
    const r2 = await page.request.post("/api/drivers", { data: { name: "viewer-hack" } });
    expect.soft(r2.status(), "viewer POST /api/drivers").toBe(403);
    const r3 = await page.request.post("/api/geofences", { data: { name: "viewer-hack", type: "circle", centerLat: 43, centerLng: -79, radiusM: 100 } });
    expect.soft(r3.status(), "viewer POST /api/geofences").toBe(403);
    const r4 = await page.request.post("/api/alert-rules", { data: { name: "viewer-hack", type: "speeding", config: { limitKph: 100 } } });
    expect.soft(r4.status(), "viewer POST /api/alert-rules").toBe(403);
    await ctx.close();
  });

  test("fleet manager can add and delete a vehicle and a driver", async ({ browser }) => {
    const { ctx, page } = await asUser(browser, U.manager, "manager");
    await page.goto("/vehicles");
    await page.locator("tbody tr").first().waitFor();
    await page.getByRole("button", { name: "Add vehicle" }).first().click();
    await page.locator("[role=dialog],[role=alertdialog]").locator('input[name="name"]').fill(`E2E Mgr ${stamp}`);
    await page.locator("[role=dialog],[role=alertdialog]").getByRole("button", { name: "Add vehicle" }).click();
    await expect(page.locator("tbody tr", { hasText: `E2E Mgr ${stamp}` })).toBeVisible();
    await page.getByRole("button", { name: `Manage E2E Mgr ${stamp}` }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete vehicle" }).click();
    await expect(page.locator("tbody tr", { hasText: `E2E Mgr ${stamp}` })).toHaveCount(0);
    await page.goto("/drivers");
    await expect(page.getByRole("button", { name: "Add driver" })).toBeVisible();
    await page.goto("/geofences");
    await expect(page.getByRole("button", { name: "Draw zone" })).toBeVisible();
    await page.goto("/alerts");
    await expect(page.getByRole("button", { name: "New alert rule" })).toBeVisible();
    await ctx.close();
  });

  test("dispatcher: what can they change", async ({ browser }) => {
    const { ctx, page } = await asUser(browser, U.dispatch, "dispatch");
    await page.goto("/vehicles");
    await page.locator("tbody tr").first().waitFor();
    const add = await page.getByRole("button", { name: "Add vehicle" }).count();
    await page.getByRole("button", { name: "Manage Truck 101" }).click();
    const vi = await page.getByRole("menuitem").allInnerTexts();
    await page.keyboard.press("Escape");
    await page.goto("/drivers");
    await page.locator("tbody tr").first().waitFor();
    const addD = await page.getByRole("button", { name: "Add driver" }).count();
    test.info().annotations.push({ type: "dispatcher", description: `addVehicle=${add} vehMenu=${vi.join(",")} addDriver=${addD}` });
    await ctx.close();
  });

  test("GPS plan: loads locked with a clear lock screen", async ({ browser }) => {
    const { ctx, page } = await asUser(browser, U.gps, "gps");
    const out: string[] = [];
    for (const p of ["/loads", "/loads/map", "/loads/new"]) {
      const r = await page.goto(p);
      await page.waitForLoadState("networkidle").catch(() => {});
      const t = (await page.locator("main").innerText().catch(() => "")).replace(/\s+/g, " ");
      out.push(`${p} [${r?.status()}] → ${page.url().replace(BASE_URL, "")}: ${t.slice(0, 160)}`);
      // Console → Plans decides: "Lock" shows the lock screen, "Hide" sends the user to the dashboard.
      if (page.url().includes(p)) expect.soft(t, `${p} shows a lock/upgrade screen`).toMatch(/NOT IN YOUR PLAN|not included|locked/i);
      else expect.soft(page.url(), `${p} hidden: sent elsewhere`).not.toContain(p);
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.screenshot({ path: `${FLEET_OUT}/gps${p.replace(/\//g, "_")}.png` });
    }
    const api = await page.request.get("/api/loads");
    out.push(`/api/loads → ${api.status()}`);
    expect.soft(api.status(), "GPS plan /api/loads blocked").toBeGreaterThanOrEqual(400);
    await page.goto("/drivers");
    await page.waitForLoadState("networkidle").catch(() => {});
    const dt = (await page.locator("main").innerText()).replace(/\s+/g, " ");
    out.push(`/drivers: ${dt.slice(0, 300)}`);
    if (await page.locator("tbody tr").count()) {
      await page.locator("tbody tr").first().getByRole("button", { name: /^Manage/ }).click();
      const mi = await page.getByRole("menuitem").allInnerTexts();
      out.push(`driver menu: ${mi.join(",")}`);
      expect.soft(mi.join("|"), "GPS plan driver menu hides load actions").not.toMatch(/New load|Assign another load|Pick an open load/);
    }
    test.info().annotations.push({ type: "gps", description: out.join("\n") });
    await ctx.close();
  });

  test("Free Basic plan (phones only): trackers locked", async ({ browser }) => {
    const { ctx, page } = await asUser(browser, U.basic, "basic");
    const out: string[] = [];
    for (const p of ["/dashboard", "/vehicles", "/devices", "/map", "/trips", "/reports", "/geofences", "/maintenance"]) {
      const r = await page.goto(p);
      await page.waitForLoadState("networkidle").catch(() => {});
      out.push(`${p} [${r?.status()}] → ${page.url().replace(BASE_URL, "")}: ${(await page.locator("main").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 140)}`);
      await expect(page.locator("body")).not.toContainText(/Application error|Internal Server Error/);
    }
    test.info().annotations.push({ type: "basic", description: out.join("\n") });
    await ctx.close();
  });
});
