import { existsSync, statSync } from "node:fs";
import { test, expect, type Browser, type BrowserContext, type Page, type TestInfo, type Locator } from "@playwright/test";
import { BASE_URL, e2eDir } from "./base-url";

/**
 * LOADS area: list, filters, New load popup (multi-stop), load page, edit, share links,
 * roles (viewer / dispatcher / broker) and the Free Basic monthly allowance.
 * Every test records browser console errors, uncaught exceptions and HTTP >= 400 responses
 * (printed as "[watch]" lines and attached as test annotations).
 *
 * Address search: the type-ahead needs outside services, so stops are entered as coordinates
 * ("43.6453, -79.3806"), which the place field offers as the first suggestion.
 * Each test creates its own data (through the UI or the API), so tests are independent.
 */
test.setTimeout(420_000); // sign-in is rate limited ("Wait a minute"); a login may wait

const PASSWORD = "Demo@2026";
const FREE = (r: string) => `demo-plan-free-internal-testing-${r}@example.com`;
const BROKER = (r: string) => `demo-plan-rio-broker-${r}@example.com`;
const BASIC = "demo-plan-free-basic-admin@example.com";
const RUN = Date.now().toString(36).toUpperCase().slice(-5);
const ref = (s: string) => `E2E-${RUN}-${s}`;

// Points (lat, lon) used for stops.
const P1 = "43.6453, -79.3806"; // Toronto
const P2 = "43.7000, -79.4000";
const D1 = "43.2557, -79.8711"; // Hamilton
const D2 = "42.9849, -81.2453"; // London
const D3 = "42.3149, -83.0364"; // Windsor

const created: { multi?: { id: string; ref: string } } = {};

/* ---------- watching the browser ---------- */
function watch(page: Page, info: TestInfo) {
  const consoleErrors: string[] = [];
  const bad: string[] = [];
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(`${m.text()} @ ${m.location().url}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) bad.push(`${r.status()} ${r.request().method()} ${r.url().replace(/^https?:\/\/[^/]+/, "")}`);
  });
  info.attach("watch", { body: "", contentType: "text/plain" }).catch(() => {});
  return {
    consoleErrors,
    bad,
    report() {
      const uniq = (a: string[]) => [...new Set(a)];
      for (const c of uniq(consoleErrors)) {
        console.log(`[watch] ${info.title} CONSOLE: ${c}`);
        info.annotations.push({ type: "console-error", description: c.slice(0, 300) });
      }
      for (const b of uniq(bad)) {
        console.log(`[watch] ${info.title} HTTP: ${b}`);
        info.annotations.push({ type: "http>=400", description: b });
      }
    }
  };
}

/* ---------- sessions ---------- */
// Sessions are cached on disk so a failed test (new worker) does not sign in again.
const LOADS_OUT = e2eDir("loads");
const authFile = (email: string) => `${LOADS_OUT}/auth-${email.replace(/[^a-z0-9]/gi, "_")}.json`;
async function signIn(browser: Browser, email: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const fresh = existsSync(authFile(email)) && Date.now() - statSync(authFile(email)).mtimeMs < 50 * 60_000;
  const saved = fresh ? authFile(email) : undefined;
  const ctx = await browser.newContext(saved ? { storageState: saved, viewport: { width: 1366, height: 768 } } : { storageState: { cookies: [], origins: [] }, viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  if (!saved) {
    // The login is rate limited ("Too many attempts. Wait a minute"): wait and retry.
    for (let attempt = 0; attempt < 4; attempt++) {
      await page.goto("/login", { waitUntil: "domcontentloaded" });
      await page.locator('input[name="email"]').fill(email);
      await page.locator('input[name="password"]').fill(PASSWORD);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      const ok = await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000, waitUntil: "commit" }).then(() => true, () => false);
      if (ok) break;
      const msg = await page.getByRole("alert").first().innerText().catch(() => "");
      console.log(`[info] sign-in of ${email} attempt ${attempt + 1} did not finish: ${msg}`);
      await page.waitForTimeout(62_000);
    }
    await expect(page).not.toHaveURL(/\/login/);
    await ctx.storageState({ path: authFile(email) });
  }
  return { ctx, page };
}

async function session(browser: Browser, email: string, info: TestInfo) {
  const s = await signIn(browser, email);
  const w = watch(s.page, info);
  return { ...s, w, done: async () => { w.report(); await s.ctx.close(); } };
}

/* ---------- helpers ---------- */
const listUrl = "/drivers/loads";
async function gotoList(page: Page, path = listUrl) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
}

/** Pick a stop by typing coordinates and clicking the first suggestion; optionally rename it. */
async function pickStop(scope: Locator, comboName: string | RegExp, coords: string) {
  const combo = scope.getByRole("combobox", { name: comboName, exact: typeof comboName === "string" });
  await combo.fill(coords);
  const list = scope.getByRole("listbox").first();
  await expect(list).toBeVisible({ timeout: 20_000 });
  // First real suggestion (not "Search addresses" / "Use as typed").
  const first = list.getByRole("option").first();
  await expect(first).toBeVisible();
  await first.click();
}

/** Rename the stop whose editable name input has the label `<label> name`. */
async function nameStop(scope: Locator, label: string, name: string) {
  const input = scope.getByLabel(`${label} name`, { exact: true });
  await input.fill(name);
}

const timeDialog = (page: Page, re: RegExp) => page.locator("[role=dialog][aria-label]").filter({ hasText: re });
async function pickTime(page: Page, button: Locator, titleRe: RegExp, slot: string) {
  await button.click();
  // the picker is a dialog with an aria-label (its Radix wrapper repeats the title, so match the label)
  const dlg = timeDialog(page, titleRe);
  await expect(dlg).toBeVisible();
  // slot like "10:00": shown as 10:00 AM (12h) or 10:00 (24h)
  const [hh, mm] = slot.split(":").map(Number);
  const twelve = `${hh! % 12 || 12}:${String(mm).padStart(2, "0")} ${hh! < 12 ? "AM" : "PM"}`;
  await dlg.getByRole("group", { name: "Times" }).getByRole("button", { name: new RegExp(`^(${slot}|${twelve})$`) }).first().click();
  await dlg.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dlg).toBeHidden();
}

async function openNewLoadForDriver(page: Page, driver: string | RegExp) {
  await page.getByRole("button", { name: "New load", exact: true }).click();
  const pick = page.getByRole("dialog", { name: /who drives it/ });
  await expect(pick).toBeVisible();
  await pick.getByRole("button", { name: driver }).click();
  const dlg = page.getByRole("dialog", { name: /New load for/ });
  await expect(dlg).toBeVisible();
  return dlg;
}

/** Fill a simple two-stop load in an open New load popup and submit. */
async function createSimple(page: Page, dlg: Locator, reference: string, submit: RegExp = /Create & (assign|send)/) {
  await dlg.getByLabel("Load #").fill(reference);
  await pickStop(dlg, "Pickup", P1);
  await pickStop(dlg, "Delivery", D1);
  await dlg.getByRole("button", { name: submit }).click();
}


/** Create a three-stop load through the API (tests that need an existing load make their own). */
async function apiLoad(page: Page, suffix: string) {
  const reference = ref(suffix);
  const stop = (name: string, lat: number, lon: number) => ({ name, address: `${name}, Ontario`, latitude: lat, longitude: lon, radiusM: 300 });
  const res = await page.request.post("/api/loads", {
    headers: { Origin: BASE_URL },
    data: {
      reference, driverName: "Priya Nair", driverPhone: "+14165550101", trackingMode: "phone", sendInvite: false,
      pickup: stop("ZZ Pickup One", 43.6453, -79.3806),
      intermediateStops: [{ ...stop("ZZ Pickup Two", 43.7, -79.4), kind: "pickup" }, { ...stop("ZZ Delivery One", 43.2557, -79.8711), kind: "delivery" }, { ...stop("ZZ Delivery Two", 42.9849, -81.2453), kind: "delivery" }],
      delivery: stop("ZZ Delivery Three", 42.3149, -83.0364)
    }
  });
  expect(res.status(), await res.text()).toBe(201);
  const body = await res.json();
  return { id: body.id as string, ref: reference };
}

/** Open a row's "..." menu (retries: the list refreshes right after a create/search and can close the menu). */
async function openRowMenu(page: Page, reference: string) {
  await expect(async () => {
    if (!(await page.getByRole("menu").isVisible())) await page.getByRole("button", { name: `More for ${reference}` }).click({ timeout: 5_000 });
    await expect(page.getByRole("menu")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
}

const rowOf = (page: Page, reference: string) => page.getByRole("row").filter({ hasText: reference });

/* =====================================================================
 * 1. LIST
 * ===================================================================== */
test.describe("list", () => {
  test("Drivers & loads > Loads: list renders, tiles, When tabs, search, sort, export link", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    const { page } = s;
    await gotoList(page);
    await expect(page.getByRole("heading", { name: "Drivers & loads", level: 1 })).toBeVisible();
    // The list opens on All time.
    await expect(page.getByText(/\d+ loads? in all/)).toBeVisible();
    await expect(page.getByRole("radio", { name: "All time", exact: true })).toBeChecked();
    await expect(page.getByRole("button", { name: "New load", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /Export/ })).toHaveAttribute("href", /\/api\/loads\/export\?/);
    await expect(page.getByRole("link", { name: /Email settings/ })).toBeVisible();
    // Table has rows and the seeded load numbers.
    await expect(page.getByRole("row").filter({ hasText: /PO-44\d\d/ }).first()).toBeVisible();

    // Tiles (filter chips)
    const tiles = ["On the road", "At pickup", "Needs a driver", "Starts later", "Delivered", "Paperwork missing", "All loads"];
    for (const name of tiles) {
      const tile = page.getByRole("radio", { name: new RegExp(`${name}$`) });
      if (!(await tile.isVisible().catch(() => false))) {
        console.log(`[note] tile "${name}" not directly visible (its count is 0, so the tile is hidden)`);
        continue;
      }
      await tile.click();
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await expect(page.locator("body")).not.toContainText(/Application error|Internal Server Error/);
    }
    // "On the road": only in-transit style rows
    await page.getByRole("radio", { name: /On the road$/ }).click();
    await expect.poll(() => page.url(), { timeout: 15_000 }).toMatch(/chip=road/);
    await page.getByRole("radio", { name: /All loads$/ }).click();
    await expect.poll(() => page.url(), { timeout: 15_000 }).not.toMatch(/chip=/);

    // When: This week / Today / All time
    for (const w of ["Today", "This week", "All time"]) {
      await page.getByRole("radio", { name: w, exact: true }).click();
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await expect(page.getByText(/load.* (this week|today|in all)/)).toBeVisible();
    }
    // All time is the default, so it leaves the address clean; This week is written to it.
    await expect.poll(() => page.url()).not.toMatch(/when=/);
    await page.getByRole("radio", { name: "This week", exact: true }).click();
    await expect.poll(() => page.url()).toMatch(/when=week/);
    await page.getByRole("radio", { name: "All time", exact: true }).click();
    await expect.poll(() => page.url()).not.toMatch(/when=/);

    // Search
    const search = page.getByRole("searchbox", { name: "Search loads" }).or(page.getByPlaceholder(/Search load, driver/)).first();
    await search.fill("PO-4460");
    await expect.poll(() => page.url(), { timeout: 15_000 }).toMatch(/q=PO-4460/);
    await expect(page.getByRole("row").filter({ hasText: "PO-4460" })).toHaveCount(1, { timeout: 15_000 });
    await expect(page.getByRole("row").filter({ hasText: "PO-4461" })).toHaveCount(0);
    await search.fill("zzz-no-such-load");
    await expect(page.getByText("No loads in this view")).toBeVisible({ timeout: 15_000 });
    await search.fill("");
    await expect.poll(() => page.url(), { timeout: 15_000 }).not.toMatch(/q=/);
    console.log("[info] url after clearing search:", page.url());
    // The full list is back (test runs add loads, so PO-4461 may be on a later page now).
    await expect.poll(() => page.getByRole("row").count(), { timeout: 15_000 }).toBeGreaterThan(2);

    // Sort
    const sort = page.getByLabel("Sort loads");
    for (const v of ["late", "ref", "soonest"]) {
      await sort.selectOption(v);
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    }
    // Select a row -> bulk toolbar, then Clear
    await page.getByRole("button", { name: "Select", exact: true }).click();
    // Any row will do: test runs add loads, so a fixed load may be on a later page.
    await page.getByRole("checkbox", { name: /^Select (?!all)/ }).first().check();
    await expect(page.getByRole("toolbar", { name: "Selected loads" })).toBeVisible();
    await expect(page.getByRole("toolbar").getByRole("button", { name: /Assign driver/ })).toBeVisible();
    await expect(page.getByRole("toolbar").getByRole("button", { name: /Shipper link/ })).toBeVisible();
    await expect(page.getByRole("toolbar").getByRole("button", { name: /Export/ })).toBeVisible();
    await page.getByRole("toolbar").getByRole("button", { name: "Clear" }).click();
    await expect(page.getByRole("toolbar", { name: "Selected loads" })).toBeHidden();
    expect(s.w.consoleErrors.filter((e) => !/geocode|favicon/.test(e))).toEqual([]);
    await s.done();
  });

  test("/loads works for this carrier (no redirect here); export CSV downloads", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    await s.page.goto("/loads");
    await expect(s.page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 60_000 });
    console.log("[info] /loads for the Free internal carrier ->", s.page.url(), "| h1:", await s.page.getByRole("heading", { level: 1 }).first().innerText());
    const res = await s.page.request.get("/api/loads/export?chip=all&when=any&sort=soonest&q=");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toMatch(/csv/);
    expect(await res.text()).toMatch(/PO-44/);
    await s.done();
  });

  test("row Open (quick view) and every item in the row menu", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    const { page } = s;
    await gotoList(page, `${listUrl}?when=any&q=PO-4461`);
    const row = rowOf(page, "PO-4461"); // at pickup, active
    await row.getByRole("button", { name: "Open", exact: true }).click();
    const quick = page.getByRole("dialog", { name: /PO-4461/ });
    await expect(quick).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(quick).toBeHidden();

    const menu = async () => {
      await openRowMenu(page, "PO-4461");
    };
    await menu();
    const items = page.getByRole("menuitem");
    const texts = (await items.allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
    console.log("[info] row menu:", JSON.stringify(texts));
    for (const label of ["Quick view", "Change driver", "Paperwork", "Shipper link", "Edit load", "Copy load number", "Cancel load"]) {
      expect(texts.some((t) => t.startsWith(label)), `menu item ${label}`).toBeTruthy();
    }
    await page.keyboard.press("Escape");

    // Quick view
    await menu();
    await page.getByRole("menuitem", { name: /^Quick view/ }).click();
    await expect(page.getByRole("dialog", { name: /PO-4461/ })).toBeVisible();
    await page.keyboard.press("Escape");
    // Change driver
    await menu();
    await page.getByRole("menuitem", { name: /Change driver/ }).click();
    const cd = page.getByRole("dialog").last();
    await expect(cd).toBeVisible();
    console.log("[info] change driver dialog:", (await cd.innerText()).replace(/\s+/g, " ").slice(0, 200));
    await cd.getByRole("button", { name: "Cancel" }).click();
    await expect(cd).toBeHidden();
    // Paperwork
    await menu();
    await page.getByRole("menuitem", { name: /^Paperwork/ }).click();
    await expect(page.getByRole("dialog", { name: /Paperwork · PO-4461/ })).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");
    // Shipper link
    await menu();
    await page.getByRole("menuitem", { name: /Shipper link/ }).click();
    const share = page.getByRole("dialog", { name: /Shipper tracking link/ });
    await expect(share).toBeVisible();
    await expect(share.getByLabel("Tracking link")).toHaveValue(/https?:\/\/.+\/track#?\/?/, { timeout: 20_000 });
    await share.getByLabel(/Send to/).fill("ops@example.com");
    await expect(share.getByRole("link", { name: /Send link/ })).toHaveAttribute("href", /^mailto:/);
    await share.getByRole("button", { name: "Close", exact: true }).first().click();
    await expect(share).toBeHidden();
    // Edit load (popup)
    await menu();
    await page.getByRole("menuitem", { name: /^Edit load/ }).click();
    const edit = page.getByRole("dialog", { name: /Edit load PO-4461/ });
    await expect(edit).toBeVisible();
    await expect(edit.getByLabel("Load #")).toHaveValue("PO-4461");
    await expect(edit.getByRole("link", { name: /Full page & documents/ })).toBeVisible();
    await edit.getByRole("button", { name: "Cancel" }).click();
    await expect(edit).toBeHidden();
    // Copy load number
    await menu();
    await page.getByRole("menuitem", { name: /Copy load number/ }).click();
    // Cancel load: only open the dialog and keep the load
    await menu();
    await page.getByRole("menuitem", { name: /Cancel load/ }).click();
    const cancel = page.getByRole("dialog", { name: /Cancel load PO-4461\?/ });
    await expect(cancel).toBeVisible();
    await cancel.getByRole("button", { name: "Keep load" }).click();
    await expect(cancel).toBeHidden();

    // A delivered load has no Edit/Cancel/Share items
    await gotoList(page, `${listUrl}?when=any&q=PO-4463`);
    await openRowMenu(page, "PO-4463");
    const endedItems = (await page.getByRole("menuitem").allInnerTexts()).join("|");
    expect(endedItems).not.toMatch(/Edit load|Cancel load|Share tracking/);
    await page.keyboard.press("Escape");
    await s.done();
  });
});

/* =====================================================================
 * 2. NEW LOAD POPUP
 * ===================================================================== */
test.describe("new load popup", () => {
  test("driver picker, search, 'No driver yet' link, validation messages", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    const { page } = s;
    await gotoList(page);
    await page.getByRole("button", { name: "New load", exact: true }).click();
    const pick = page.getByRole("dialog", { name: /who drives it/ });
    await expect(pick).toBeVisible();
    await expect(pick.getByRole("button", { name: /Priya Nair/ })).toBeVisible();
    await pick.getByLabel("Search drivers").fill("zzzz");
    await expect(pick.getByText("No drivers match.")).toBeVisible();
    await pick.getByLabel("Search drivers").fill("Priya");
    await expect(pick.getByRole("button", { name: /Maria Lopez/ })).toHaveCount(0);
    await expect(pick.getByRole("link", { name: /No driver yet · full form/ })).toHaveAttribute("href", "/loads/new");
    await pick.getByRole("button", { name: "Cancel" }).click();
    await expect(pick).toBeHidden();

    const dlg = await openNewLoadForDriver(page, /Priya Nair/);
    // Dialog fits 1366x768 without scrolling in its two-stop form
    const box = await dlg.boundingBox();
    expect(box!.height).toBeLessThanOrEqual(768);
    const scrolls = await dlg.evaluate((el) => [...el.querySelectorAll("*")].some((n) => (n as HTMLElement).scrollHeight > (n as HTMLElement).clientHeight + 2 && /auto|scroll/.test(getComputedStyle(n).overflowY)));
    if (scrolls) info.annotations.push({ type: "ux", description: "New load popup scrolls inside at 1366x768 (CLAUDE.md rule 9: dialogs fit without scrolling)" });
    console.log(`[info] new load popup height=${box!.height} innerScroll=${scrolls}`);

    await dlg.getByRole("button", { name: "Create & assign" }).click();
    await expect(dlg.getByRole("alert")).toContainText("Enter the load number.");
    await dlg.getByLabel("Load #").fill(ref("VAL"));
    await dlg.getByRole("button", { name: "Create & assign" }).click();
    await expect(dlg.getByRole("alert")).toContainText("Find the pickup and the delivery.");
    // Follow-mode radios: no tracker on Priya's phone-only setup
    await expect(dlg.getByRole("radio", { name: /Truck tracker/ })).toBeDisabled();
    await expect(dlg.getByRole("radio", { name: /Driver's phone/ })).toBeChecked();
    // Paperwork Change
    await dlg.getByRole("button", { name: /Paperwork/ }).click();
    await expect(dlg.getByText("Paperwork for this load")).toBeVisible();
    await dlg.getByRole("button", { name: /Bill of lading/ }).click(); // cycle mode
    // Note
    await dlg.getByLabel(/Note for Priya/).fill("Dock 4");
    // Time picker for pickup: open, Close with X
    await dlg.getByRole("button", { name: "Pickup time" }).click();
    await expect(timeDialog(page, /Pickup time/)).toBeVisible();
    await timeDialog(page, /Pickup time/).getByRole("button", { name: "Close" }).click();
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await expect(dlg).toBeHidden();
    await s.done();
  });

  test("multi-stop load: 2 pickups, 3 deliveries, reorder, remove, create, check order", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    const { page } = s;
    await gotoList(page);
    const dlg = await openNewLoadForDriver(page, /Priya Nair/);
    const reference = ref("MULTI");
    await dlg.getByLabel("Load #").fill(reference);
    await dlg.getByLabel("Customer (optional)").fill("E2E Customer");

    // Pickup 1 (main) + time
    await pickStop(dlg, "Pickup", P1);
    await nameStop(dlg, "Pickup", "ZZ Pickup One");
    await pickTime(page, dlg.getByRole("button", { name: "Pickup time" }), /Pickup time/, "10:00");
    await expect(dlg).toContainText(/10:00/);

    // Add pickup -> "Pickup 2 address"
    await dlg.getByRole("button", { name: "Add pickup" }).click();
    await pickStop(dlg, /Pickup 2 address/, P2);
    await nameStop(dlg, "Pickup 2 address", "ZZ Pickup Two");

    // First delivery, then Add delivery twice
    await pickStop(dlg, "Delivery", D1);
    await nameStop(dlg, "Delivery", "ZZ Delivery One");
    await pickTime(page, dlg.getByRole("button", { name: "Appointment" }).last(), /Delivery appointment/, "14:00");
    await dlg.getByRole("button", { name: "Add delivery" }).click();
    // The first delivery moved up to "Delivery 1"; the final one is now "Delivery 2".
    await expect(dlg.getByLabel("Delivery 1 address name")).toHaveValue("ZZ Delivery One");
    await pickStop(dlg, "Delivery 2", D2);
    await nameStop(dlg, "Delivery 2", "ZZ Delivery Two");
    await dlg.getByRole("button", { name: "Add delivery" }).click();
    await pickStop(dlg, "Delivery 3", D3);
    await nameStop(dlg, "Delivery 3", "ZZ Delivery Three");

    // Reorder: move "Delivery 1" later => ZZ Delivery Two is first among extra deliveries
    await dlg.getByRole("button", { name: "Move Delivery 1 later" }).click();
    await expect(dlg.getByLabel("Delivery 1 address name")).toHaveValue("ZZ Delivery Two");
    await expect(dlg.getByLabel("Delivery 2 address name")).toHaveValue("ZZ Delivery One");
    // Up arrow of the first extra delivery is disabled, down of the last is disabled
    await expect(dlg.getByRole("button", { name: "Move Delivery 1 earlier" })).toBeDisabled();
    await expect(dlg.getByRole("button", { name: "Move Delivery 2 later" })).toBeDisabled();
    await dlg.getByRole("button", { name: "Move Delivery 2 earlier" }).click();
    await expect(dlg.getByLabel("Delivery 1 address name")).toHaveValue("ZZ Delivery One");

    // Remove (x) the extra pickup, then add it back
    await dlg.getByRole("button", { name: "Remove Pickup 2" }).click();
    await expect(dlg.getByLabel("Pickup 2 address name")).toHaveCount(0);
    await dlg.getByRole("button", { name: "Add pickup" }).click();
    await pickStop(dlg, /Pickup 2 address/, P2);
    await nameStop(dlg, "Pickup 2 address", "ZZ Pickup Two");

    // Remove last delivery: Delivery 3 goes away, Delivery 2 becomes the final one
    await dlg.getByRole("button", { name: "Remove last delivery" }).click();
    await expect(dlg.getByLabel("Delivery 3 name")).toHaveCount(0);
    await expect(dlg.getByLabel("Delivery 2 name")).toHaveValue("ZZ Delivery Three".replace("Three", "Two"));
    // add a final delivery back
    await dlg.getByRole("button", { name: "Add delivery" }).click();
    await pickStop(dlg, "Delivery 3", D3);
    await nameStop(dlg, "Delivery 3", "ZZ Delivery Three");
    await expect(dlg.getByText(/About .* pickup to delivery/)).toBeVisible();

    // Dialog height with many stops (informational)
    const box = await dlg.boundingBox();
    console.log(`[info] multi-stop dialog height=${box!.height}`);

    await dlg.getByRole("button", { name: "Create & assign" }).click();
    await expect(dlg).toBeHidden({ timeout: 30_000 });
    await expect(page.getByText(new RegExp(`${reference} assigned to Priya Nair`))).toBeVisible({ timeout: 15_000 });

    // Appears in the list
    await page.getByPlaceholder(/Search load, driver/).fill(reference);
    const row = rowOf(page, reference);
    await expect(row).toHaveCount(1, { timeout: 20_000 });
    await expect(row).toContainText("+ 3 more stops");
    await expect(row).toContainText("ZZ Pickup One");
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    // The row link sometimes ignores the first click right after a create + search (router busy); retry once and say so.
    for (let attempt = 1; attempt <= 3; attempt++) {
      await row.getByRole("link", { name: reference }).click();
      const ok = await expect(page).toHaveURL(/\/loads\/[0-9a-f-]{36}$/, { timeout: 10_000 }).then(() => true, () => false);
      if (ok) break;
      console.log(`[info] row link click #${attempt} on ${reference} did not navigate within 10 s`);
      info.annotations.push({ type: "flaky-nav", description: `row link click ${attempt} ignored` });
    }
    await expect(page).toHaveURL(/\/loads\/[0-9a-f-]{36}$/, { timeout: 5_000 });
    created.multi = { id: page.url().split("/").pop()!, ref: reference };

    // Load page shows all stops in the right order
    await expect(page.getByRole("heading", { name: `Load ${reference}` })).toBeVisible();
    const overview = page.getByRole("tabpanel").or(page.locator("main")).first();
    const full = await page.locator("main").innerText();
    // only the stop cards (the page header repeats the first pickup and the final delivery)
    const text = full.slice(Math.max(0, full.search(/1 · pickup/i)));
    const order = ["ZZ Pickup One", "ZZ Pickup Two", "ZZ Delivery One", "ZZ Delivery Two", "ZZ Delivery Three"].map((n) => text.indexOf(n));
    console.log("[info] stop positions on load page:", order.join(","));
    expect(order.every((i) => i >= 0), "all five stops present on the load page").toBeTruthy();
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    await expect(page.getByText("1 · Pickup", { exact: true })).toBeVisible();
    await expect(page.getByText("2 · Pickup", { exact: true })).toBeVisible();
    await expect(page.getByText(/^3 · Delivery/)).toBeVisible();
    await expect(page.getByText(/^4 · Delivery/)).toBeVisible();
    await expect(page.getByText("Final delivery", { exact: true })).toBeVisible();
    void overview;
    await s.done();
  });

  test("popup keeps working when address search has no match (error text)", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    const { page } = s;
    await gotoList(page);
    const dlg = await openNewLoadForDriver(page, /Priya Nair/);
    const combo = dlg.getByRole("combobox", { name: "Pickup", exact: true });
    await combo.fill("100 Front St W, Toronto");
    await page.waitForTimeout(4000);
    const opts = await dlg.getByRole("option").allInnerTexts();
    console.log("[info] suggestions for a street address (external geocoder blocked?):", JSON.stringify(opts));
    await dlg.getByRole("option", { name: /Search addresses for/ }).click();
    await page.waitForTimeout(4000);
    const msg = await dlg.locator("p.text-danger, p.text-2xs").allInnerTexts();
    const picked = await dlg.getByLabel("Pickup name").count();
    console.log(`[info] after "Search addresses": picked=${picked} messages=${JSON.stringify(msg)}`);
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await s.done();
  });
});

/* =====================================================================
 * 3. LOAD PAGE
 * ===================================================================== */
test.describe("load page", () => {
  test("sections, Edit load popup, change a stop and save, Send to driver, Shipper link", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    const { page } = s;
    created.multi = await apiLoad(page, "EDIT");
    await page.goto(`/loads/${created.multi!.id}`);
    await expect(page.getByRole("heading", { name: `Load ${created.multi!.ref}` })).toBeVisible({ timeout: 60_000 });
    // Sections: one page, each part a card; the chips under the summary jump to them
    await expect(page.getByRole("group", { name: "Load summary" })).toContainText(/Progress/i);
    for (const [name, id, probe] of [["Stops", "stops", /Final delivery/], ["Driver & carrier", "driver", /Tracked by/i], ["Paperwork", "paperwork", /Paperwork|Documents|Bill of lading/i], ["Timeline", "timeline", /Load created|created|Invited|Sent/i], ["Details", "details", /Load number/i]] as const) {
      await page.getByRole("navigation", { name: "Sections of this load" }).getByRole("link", { name: new RegExp(`^${name}`) }).click();
      await expect(page.locator(`#${id}`)).toBeInViewport();
      await expect(page.locator(`#${id}`)).toContainText(probe);
    }
    // Edit load popup: change delivery name and the final stop's name, then save
    await page.getByRole("button", { name: "Edit load", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: /Edit load/ });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByLabel("Load #")).toHaveValue(created.multi!.ref);
    await expect(dlg.getByLabel("Delivery 3 name")).toHaveValue("ZZ Delivery Three");
    await dlg.getByLabel("Delivery 3 name").fill("ZZ Final Renamed");
    await dlg.getByLabel("Pickup 2 address name").fill("ZZ Pickup Two Renamed");
    await dlg.getByRole("button", { name: "Save load" }).click();
    await expect(dlg).toBeHidden({ timeout: 20_000 });
    await expect(page.getByText(new RegExp(`${created.multi!.ref} saved`))).toBeVisible();
    await expect(page.locator("main")).toContainText("ZZ Final Renamed", { timeout: 20_000 });
    await expect(page.locator("main")).toContainText("ZZ Pickup Two Renamed");
    // Empty reference is refused with a message
    await page.getByRole("button", { name: "Edit load", exact: true }).click();
    const d2 = page.getByRole("dialog", { name: /Edit load/ });
    await d2.getByLabel("Load #").fill("");
    await d2.getByRole("button", { name: "Save load" }).click();
    await expect(d2.getByRole("alert")).toContainText("Enter the load number.");
    await d2.getByRole("button", { name: "Cancel" }).click();

    // Send to driver
    await page.getByRole("button", { name: "Send to driver" }).click();
    const send = page.getByRole("dialog", { name: /Send to the driver/ });
    await expect(send).toBeVisible();
    await send.getByRole("button", { name: /Notify and get the app link/ }).click();
    const link = page.getByRole("dialog", { name: /App link for the driver/ });
    await expect(link).toBeVisible({ timeout: 20_000 });
    console.log("[info] driver link dialog:", (await link.innerText()).replace(/\s+/g, " ").slice(0, 300));
    await link.getByRole("button", { name: "Done" }).click();
    await expect(link).toBeHidden();

    // Shipper link, then turn it off from the menu
    await page.getByRole("button", { name: "Shipper link" }).click();
    const ship = page.getByRole("dialog", { name: /Shipper tracking link/ });
    await expect(ship).toBeVisible({ timeout: 20_000 });
    await expect(ship.locator("input").first()).toHaveValue(/\/track#/);
    await ship.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Turn off shipper link" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("menuitem", { name: "Turn off shipper link" }).click();
    await expect(page.getByText("Shipper link turned off.")).toBeVisible();
    await s.done();
  });

  // Regression (2026-12-10): "Add delivery" in the Edit load popup left the whole page blank for
  // 10–20 s in Chrome (DOM fine, nothing painted or hit-testable). Cause: CSS container queries on
  // the Stops box. Each click must keep the popup on screen and its new row visible at once.
  test("Edit load popup: Add delivery / Add pickup keep the page painted (blank page regression)", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    const { page } = s;
    const load = await apiLoad(page, "BLANK");

    /** The popup is drawn and hit-testable: the point over its title hits the popup, and the screen is not one flat colour. */
    const expectPainted = async (dlg: Locator) => {
      await expect
        .poll(() => dlg.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 30);
          return Boolean(hit && el.contains(hit));
        }), { timeout: 1_000, intervals: [100] })
        .toBe(true);
      // A blank frame (only the page background) is a ~5 KB PNG; the real popup is far bigger.
      expect((await page.screenshot()).length).toBeGreaterThan(20_000);
    };
    const addStops = async (dlg: Locator) => {
      await expect(dlg).toBeVisible();
      // The Stops box must not be a CSS size container (the cause of the blank page).
      expect(await dlg.locator("section[aria-label=Stops]").evaluate((el) => getComputedStyle(el).containerType)).toBe("normal");
      await expect(dlg.locator("section[aria-label=Stops]")).toHaveAttribute("data-stops", "wide");
      await dlg.getByRole("button", { name: "Add delivery" }).click();
      await expect(dlg.getByRole("combobox", { name: "Delivery 4", exact: true })).toBeVisible({ timeout: 1_000 });
      await expectPainted(dlg);
      await dlg.getByRole("button", { name: "Add pickup" }).click();
      await expect(dlg.getByRole("combobox", { name: "Pickup 3 address", exact: true })).toBeVisible({ timeout: 1_000 });
      await expectPainted(dlg);
      await dlg.getByRole("button", { name: "Cancel" }).click();
      await expect(dlg).toBeHidden();
    };

    // From the load page (MapLibre map behind the popup)
    await page.goto(`/loads/${load.id}`);
    await expect(page.getByRole("heading", { name: `Load ${load.ref}` })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Edit load", exact: true }).click();
    await addStops(page.getByRole("dialog", { name: new RegExp(`Edit load ${load.ref}`) }));

    // From the list's row menu
    await gotoList(page);
    await openRowMenu(page, load.ref);
    await page.getByRole("menuitem", { name: /^Edit load/ }).click();
    await addStops(page.getByRole("dialog", { name: new RegExp(`Edit load ${load.ref}`) }));
    await s.done();
  });

  test("Edit load page (compact) and ?full=1: forms, company documents card, save", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    const { page } = s;
    created.multi = await apiLoad(page, "PAGE");
    await page.goto(`/loads/${created.multi!.id}/edit`);
    await expect(page.getByRole("heading", { name: `Edit load ${created.multi!.ref}`, level: 1 })).toBeVisible({ timeout: 60_000 });
    const form = page.locator("section[aria-label^='New load'], section[aria-label^='Edit']").first();
    await expect(page.getByLabel("Load #")).toHaveValue(created.multi!.ref);
    await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel("Map of the stops").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "All fields" })).toBeVisible();
    await page.getByLabel("Pickup 2 address name").fill("ZZ Pickup Two Page");
    await page.getByRole("button", { name: "Save load" }).click();
    await page.waitForURL(new RegExp(`/loads/${created.multi!.id}$`), { timeout: 30_000 });
    await expect(page.locator("main")).toContainText("ZZ Pickup Two Page", { timeout: 20_000 });
    void form;

    // Cancel on the compact page goes back to the load
    await page.goto(`/loads/${created.multi!.id}/edit`);
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.waitForURL(new RegExp(`/loads/${created.multi!.id}$`));

    // Full form
    await page.goto(`/loads/${created.multi!.id}/edit?full=1`);
    await expect(page.getByRole("heading", { name: `Edit load ${created.multi!.ref}`, level: 1 })).toBeVisible({ timeout: 60_000 });
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible({ timeout: 20_000 });
    const btns = (await page.getByRole("button").allInnerTexts()).map((t) => t.trim()).filter(Boolean);
    console.log("[info] full edit form buttons:", JSON.stringify(btns));
    const save = page.getByRole("button", { name: /^Save/ }).first();
    await expect(save).toBeVisible();
    await save.click();
    await page.waitForTimeout(3000);
    console.log("[info] after Save on ?full=1 url:", page.url());
    const alerts = await page.getByRole("alert").allInnerTexts();
    if (alerts.length) console.log("[info] alerts on full form:", JSON.stringify(alerts));
    await s.done();
  });

  test("Mark delivered on one load; Cancel load on another (loads created in this test)", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    const { page } = s;
    // Cancel
    const b = await apiLoad(page, "CANCEL");
    await page.goto(`/loads/${b.id}`);
    await expect(page.getByRole("heading", { name: `Load ${b.ref}` })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Mark as delivered" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Cancel load" }).click();
    const cd = page.getByRole("dialog", { name: new RegExp(`Cancel load ${b.ref}`) });
    await expect(cd).toBeVisible();
    await cd.getByRole("button", { name: "Keep load" }).click();
    await expect(cd).toBeHidden();
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Cancel load" }).click();
    await cd.getByRole("radio", { name: "Rescheduled" }).click();
    await cd.getByRole("button", { name: "Cancel load", exact: true }).click();
    await expect(page.getByText(/cancelled\. Tracking has stopped/).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Edit load", exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.locator("main")).toContainText(/Cancelled/);
    await expect(page.locator("main")).toContainText("Rescheduled");

    // Mark delivered (confirmation first: "Cancel" keeps it open)
    const d = await apiLoad(page, "DELIV");
    await page.goto(`/loads/${d.id}`);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Mark as delivered" }).click();
    const cf = page.getByRole("alertdialog").or(page.getByRole("dialog", { name: /Mark this load delivered/ })).first();
    await expect(cf).toBeVisible();
    await cf.getByRole("button", { name: "Mark delivered" }).click();
    await expect(page.getByText("Marked delivered. Tracking has stopped.")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Edit load", exact: true })).toHaveCount(0);
    // an ended load: the edit page sends you back to the load
    await page.goto(`/loads/${d.id}/edit`);
    await expect(page).toHaveURL(new RegExp(`/loads/${d.id}$`));
    // Delete load (menu) on a third load
    const x = await apiLoad(page, "DEL");
    await page.goto(`/loads/${x.id}`);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete load" }).click();
    await page.getByRole("alertdialog").or(page.getByRole("dialog", { name: /Delete load/ })).first().getByRole("button", { name: "Delete load" }).click();
    await page.waitForURL(/\/loads$/, { timeout: 30_000 });
    await s.done();
  });

  // BUG (found by this test): once a driver is picked, the form on /loads/new re-renders forever
  // (new-load-page.tsx onStops sets a new object every time; edit-load-page.tsx guards against it).
  // The page then ignores every click on a link / router.push. Marked test.fail until fixed.
  test("/loads/new page: driver picker, someone else by mobile, full form link", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    const { page } = s;
    await page.goto("/loads/new");
    await expect(page.getByRole("heading", { name: "New load", level: 1 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("listbox", { name: "Drivers" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /Someone else/ }).click();
    await expect(page.getByText("Driver's mobile")).toBeVisible();
    await expect(page.getByLabel("Map of the stops")).toBeVisible();
    await page.getByRole("link", { name: "Use the full form" }).click();
    await expect(page).toHaveURL(/full=1/, { timeout: 10_000 });
    await s.done();
  });

  test("/loads/new?full=1 (long form) renders for a carrier", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    await s.page.goto("/loads/new?full=1");
    await expect(s.page.getByRole("heading", { name: "New load", level: 1 })).toBeVisible({ timeout: 60_000 });
    await expect(s.page.locator("main")).not.toContainText(/Application error/);
    console.log("[info] full new-load form buttons:", JSON.stringify((await s.page.getByRole("button").allInnerTexts()).map((t) => t.trim()).filter(Boolean).slice(4)));
    await s.done();
  });

  test("/loads/new page: Create & assign goes to the new load", async ({ browser }, info) => {
    const s = await session(browser, FREE("admin"), info);
    const { page } = s;
    await page.goto("/loads/new");
    await expect(page.getByRole("listbox", { name: "Drivers" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("listbox", { name: "Drivers" }).getByRole("button", { name: /Priya Nair/ }).click();
    const form = page.locator("section[aria-label^='New load']").first();
    const reference = ref("PAGE2");
    await form.getByLabel("Load #").fill(reference);
    await pickStop(form, "Pickup", P1);
    await pickStop(form, "Delivery", D1);
    const created = page.waitForResponse((r) => r.url().endsWith("/api/loads") && r.request().method() === "POST");
    await form.getByRole("button", { name: "Create & assign" }).click();
    expect((await created).status()).toBe(201);
    await page.waitForURL(/\/loads\/[0-9a-f-]{36}$/, { timeout: 15_000 });
    await s.done();
  });
});

/* =====================================================================
 * 4. ROLES
 * ===================================================================== */
test.describe("roles", () => {
  test("Viewer cannot create or edit", async ({ browser }, info) => {
    const s = await session(browser, FREE("viewer"), info);
    const { page } = s;
    await gotoList(page, `${listUrl}?when=any&q=PO-4461`);
    await expect(page.getByRole("button", { name: "New load", exact: true })).toHaveCount(0);
    await expect(page.getByRole("row").filter({ hasText: "PO-4461" }).first()).toBeVisible();
    // The status pill is plain text for a viewer (no "Change status" control).
    await expect(page.getByRole("button", { name: /^Change status of load/ })).toHaveCount(0);
    await openRowMenu(page, "PO-4461");
    const items = (await page.getByRole("menuitem").allInnerTexts()).join("|");
    expect(items).not.toMatch(/Edit load|Cancel load|Change driver/);
    await page.keyboard.press("Escape");
    // Server: create is refused
    const res = await page.request.post("/api/loads", { headers: { Origin: BASE_URL }, data: { reference: ref("VIEWER"), driverName: "X", driverPhone: "+14165550100", trackingMode: "phone", pickup: { address: "a", latitude: 43.6, longitude: -79.3 }, delivery: { address: "b", latitude: 43.7, longitude: -79.4 } } });
    console.log("[info] viewer POST /api/loads ->", res.status());
    expect([401, 403]).toContain(res.status());
    // Page redirects
    await page.goto("/loads/new");
    await expect(page).not.toHaveURL(/\/loads\/new/);
    // Load page: no Edit / Send / Shipper / menu
    await page.goto(`/loads/${(await firstLoadId(page))}`);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Edit load", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "More actions" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Shipper link" })).toHaveCount(0);
    // edit route redirects
    const id = page.url().split("/").pop();
    await page.goto(`/loads/${id}/edit`);
    await expect(page).toHaveURL(new RegExp(`/loads/${id}$`));
    // PATCH/DELETE refused
    const p = await page.request.patch(`/api/loads/${id}`, { headers: { Origin: BASE_URL }, data: { reference: "HACK" } });
    expect([401, 403]).toContain(p.status());
    const d = await page.request.delete(`/api/loads/${id}`, { headers: { Origin: BASE_URL } });
    expect([401, 403]).toContain(d.status());
    await s.done();
  });

  test("Dispatcher can create a load (popup) and edit it", async ({ browser }, info) => {
    const s = await session(browser, FREE("dispatch"), info);
    const { page } = s;
    await gotoList(page);
    const dlg = await openNewLoadForDriver(page, /Priya Nair/);
    const reference = ref("DISP");
    await createSimple(page, dlg, reference);
    await expect(dlg).toBeHidden({ timeout: 30_000 });
    await page.getByPlaceholder(/Search load, driver/).fill(reference);
    const row = rowOf(page, reference);
    await expect(row).toHaveCount(1, { timeout: 20_000 });
    await openRowMenu(page, reference);
    await page.getByRole("menuitem", { name: /^Edit load/ }).click();
    const ed = page.getByRole("dialog", { name: new RegExp(`Edit load ${reference}`) });
    await ed.getByLabel("Customer (optional)").fill("Dispatch Co");
    await ed.getByRole("button", { name: "Save load" }).click();
    await expect(ed).toBeHidden({ timeout: 20_000 });
    await expect(rowOf(page, reference)).toContainText("Dispatch Co", { timeout: 20_000 });
    // Cancel it so the demo list stays tidy
    await openRowMenu(page, reference);
    await page.getByRole("menuitem", { name: /Cancel load/ }).click();
    await page.getByRole("dialog", { name: /Cancel load/ }).getByRole("button", { name: "Cancel load", exact: true }).click();
    await expect(page.getByText(/cancelled\. Tracking has stopped/)).toBeVisible({ timeout: 20_000 });
    await s.done();
  });

  test("Broker admin: New load with the driver's mobile number; broker viewer cannot", async ({ browser }, info) => {
    const s = await session(browser, BROKER("admin"), info);
    const { page } = s;
    await gotoList(page, "/loads");
    await expect(page.getByRole("heading", { name: "Loads", level: 1 })).toBeVisible();
    await expect(page.locator("#main").getByRole("link", { name: "Live loads map" })).toBeVisible();
    await page.getByRole("button", { name: "New load", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: "New load" });
    await expect(dlg).toBeVisible();
    // validation: missing phone
    await dlg.getByLabel("Load #").fill(ref("BRK"));
    await pickStop(dlg, "Pickup", P1);
    await pickStop(dlg, "Delivery", D1);
    await dlg.getByRole("button", { name: "Create & send" }).click();
    await expect(dlg.getByRole("alert")).toContainText("Enter the driver's mobile number");
    // invalid phone
    await dlg.getByLabel("Driver's mobile").fill("123");
    await dlg.getByRole("button", { name: "Create & send" }).click();
    console.log("[info] broker bad phone message:", JSON.stringify(await dlg.getByRole("alert").allInnerTexts()));
    await dlg.getByLabel("Driver's mobile").fill("416 555 0188");
    await dlg.getByLabel(/Driver name/).fill("Test Driver");
    await dlg.getByLabel(/Carrier/).fill("E2E Freight");
    await dlg.getByRole("button", { name: "Create & send" }).click();
    await expect(dlg).toBeHidden({ timeout: 30_000 });
    await expect(page.getByText(/sent to the driver/)).toBeVisible({ timeout: 15_000 });
    await page.getByPlaceholder(/Search load, driver/).fill(ref("BRK"));
    await expect(rowOf(page, ref("BRK"))).toHaveCount(1, { timeout: 20_000 });
    await expect(rowOf(page, ref("BRK"))).toContainText("E2E Freight");
    await expect(rowOf(page, ref("BRK"))).toContainText("Waiting for driver");
    await s.done();

    const v = await session(browser, BROKER("viewer"), info);
    await gotoList(v.page, "/loads");
    await expect(v.page.getByRole("button", { name: "New load", exact: true })).toHaveCount(0);
    await v.done();

    const d = await session(browser, BROKER("dispatch"), info);
    await gotoList(d.page, "/loads");
    await expect(d.page.getByRole("button", { name: "New load", exact: true })).toBeVisible();
    await d.done();
  });
});

async function firstLoadId(page: Page): Promise<string> {
  await page.goto(`${listUrl}?when=any&q=PO-4460`);
  const href = await page.getByRole("link", { name: /^PO-44/ }).first().getAttribute("href");
  return href!.split("/").pop()!;
}

/* =====================================================================
 * 5. FREE BASIC: monthly allowance (5 loads/month; the server counts loads CREATED)
 * ===================================================================== */
test.describe("free basic limit", () => {
  async function newLoadAsFirstDriver(page: Page, reference: string) {
    await page.getByRole("button", { name: "New load", exact: true }).click();
    const pick = page.getByRole("dialog", { name: /who drives it/ });
    await pick.getByRole("list").getByRole("button").first().click();
    const dlg = page.getByRole("dialog", { name: /New load for/ });
    await createSimple(page, dlg, reference);
  }

  test("creating a load beyond the monthly allowance shows a clear upgrade message", async ({ browser }, info) => {
    const s = await session(browser, BASIC, info);
    const { page } = s;
    await gotoList(page);
    console.log("[info] allowance notice before:", JSON.stringify(await page.getByText(/included loads used this month/).allInnerTexts()));
    const limit = page.getByRole("dialog", { name: /You've added \d+ of \d+ loads this month/ });
    let hit = false;
    for (let i = 0; i < 3 && !hit; i++) {
      await newLoadAsFirstDriver(page, ref(`BAS${i}`));
      hit = await limit.waitFor({ state: "visible", timeout: 12_000 }).then(() => true, () => false);
      if (!hit) {
        console.log(`[info] load ${i + 1} was created (still under the limit)`);
        await expect(page.getByText(/assigned to/)).toBeVisible();
      }
    }
    expect(hit, "the limit message appears once 5 of 5 loads exist").toBeTruthy();
    console.log("[info] limit dialog:", (await limit.innerText()).replace(/\s+/g, " "));
    await expect(limit).toContainText("Free Basic includes 5");
    await expect(limit.getByRole("button", { name: "Request upgrade" })).toBeVisible();
    // the red message is also in the New load form behind it
    await limit.getByRole("button", { name: "Not now" }).click();
    await expect(limit).toBeHidden();
    await expect(page.getByRole("alert").filter({ hasText: /5 of 5 loads this month/ })).toBeVisible();
    await s.done();
  });

  test("the notice on the list agrees with the limit (it says '4 of 5 ... 1 left' when 5 of 5 are used)", async ({ browser }, info) => {
    const s = await session(browser, BASIC, info);
    const { page } = s;
    await gotoList(page);
    const notice = (await page.locator("main").innerText()).replace(/\s+/g, " ").match(/\d+ of \d+ included loads used this month.{0,120}/)?.[0] ?? "(no notice)";
    console.log("[info] list notice:", notice);
    // the server refuses load #6 at "5 of 5", so the notice must not say there is still room or that extras are allowed
    expect(notice).not.toMatch(/1 included load left|extra loads are/);
    await s.done();
  });
});
