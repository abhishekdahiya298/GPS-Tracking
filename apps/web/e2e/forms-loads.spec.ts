import { test, type Page, type TestInfo } from "@playwright/test";
import { apiFor, assertPaintsAfter, BUG, contextFor, expect, matrix, matrixSeed, RUN, watch } from "./matrix/helpers";

/**
 * FORM MATRIX · loads: New load (page + popup), Edit load (popup + page), the stop rows they add.
 * Data: e2e/matrix/seed-matrix-tz.mjs (Matrix Pacific Freight, company zone Pacific, stops in Eastern).
 *
 * The add-row buttons are checked by PIXELS, not only the DOM: on 2026-12-10 the page painted blank
 * after "Add delivery" in Edit load while every element was still in the DOM, so DOM-only tests passed.
 */
test.setTimeout(240_000);
const seed = matrixSeed();
test.skip(!seed, "Run e2e/matrix/seed-matrix-tz.mjs first");

async function openEdit(page: Page, loadId: string) {
  await page.goto(`/loads/${loadId}`);
  await page.getByRole("button", { name: "Edit load" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Save load" })).toBeVisible();
  return dlg;
}

async function clickAndCheckPaint(page: Page, container: ReturnType<Page["getByRole"]>, button: string, info: TestInfo) {
  const b = container.getByRole("button", { name: button, exact: true });
  await b.scrollIntoViewIfNeeded();
  await b.click();
  await assertPaintsAfter(page, container, button, info);
}

test.describe("Edit load popup · add-row buttons paint", () => {
  for (const button of ["Add delivery", "Add pickup"]) {
    test(`${button} keeps the page painted (pixels + hit test, 5 s)`, async ({ browser }, info) => {
      // W-1: Edit load popup paints blank after "Add delivery" (DOM intact). Fix in progress on fix/edit-load-blank.
      test.fail(button === "Add delivery", BUG("W-1"));
      const ctx = await contextFor(browser, matrix("admin"));
      const page = await ctx.newPage();
      const w = watch(page, info);
      const dlg = await openEdit(page, seed!.loads.L1.id);
      await clickAndCheckPaint(page, dlg, button, info);
      // The new row is there and usable.
      await expect(dlg.getByLabel(/address/i).last()).toBeVisible();
      // Twice more (several rows) still paints.
      await clickAndCheckPaint(page, dlg, button, info);
      w.flush();
      expect(w.errors.filter((e) => e.startsWith("pageerror")), "no uncaught errors").toEqual([]);
      await ctx.close();
    });
  }

  test("Add delivery on a multi-stop load under way (stop 2 of 5) paints", async ({ browser }, info) => {
    test.fail(true, BUG("W-1"));
    const ctx = await contextFor(browser, matrix("admin"));
    const page = await ctx.newPage();
    const dlg = await openEdit(page, seed!.loads.L5.id);
    await clickAndCheckPaint(page, dlg, "Add delivery", info);
    await ctx.close();
  });

  test("Add delivery at 390x844 (phone browser) paints", async ({ browser }, info) => {
    test.fail(true, BUG("W-1"));
    const ctx = await contextFor(browser, matrix("admin"), { viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const dlg = await openEdit(page, seed!.loads.L1.id);
    await clickAndCheckPaint(page, dlg, "Add delivery", info);
    await ctx.close();
  });

  test("Add delivery in dark mode paints", async ({ browser }, info) => {
    test.fail(true, BUG("W-1"));
    const ctx = await contextFor(browser, matrix("admin"), { dark: true });
    const page = await ctx.newPage();
    const dlg = await openEdit(page, seed!.loads.L1.id);
    await clickAndCheckPaint(page, dlg, "Add delivery", info);
    await ctx.close();
  });
});

test.describe("Edit load page (/loads/:id/edit) · add-row buttons paint", () => {
  for (const button of ["Add delivery", "Add pickup"]) {
    test(`${button} on the page`, async ({ browser }, info) => {
      const ctx = await contextFor(browser, matrix("admin"));
      const page = await ctx.newPage();
      await page.goto(`/loads/${seed!.loads.L1.id}/edit`);
      const main = page.locator("main");
      await expect(main.getByRole("button", { name: button, exact: true })).toBeVisible();
      await clickAndCheckPaint(page, main as never, button, info);
      await ctx.close();
    });
  }
});

test.describe("New load · add-row buttons paint", () => {
  test("New load page: Add pickup / Add delivery", async ({ browser }, info) => {
    const ctx = await contextFor(browser, matrix("admin"));
    const page = await ctx.newPage();
    await page.goto("/loads/new");
    const main = page.locator("main");
    await main.getByText("Ben Park").first().click();
    await expect(main.getByRole("button", { name: "Add delivery", exact: true })).toBeVisible({ timeout: 20_000 });
    await clickAndCheckPaint(page, main as never, "Add delivery", info);
    await clickAndCheckPaint(page, main as never, "Add pickup", info);
    await ctx.close();
  });
});

test.describe("Edit load · fields", () => {
  test("Load # required: plain message, clears on typing, cancel discards", async ({ browser }, info) => {
    const ctx = await contextFor(browser, matrix("dispatch"));
    const page = await ctx.newPage();
    const w = watch(page, info);
    const dlg = await openEdit(page, seed!.loads.L2.id);
    const ref = dlg.getByPlaceholder(/^L-\d+$/);
    await expect(ref).toHaveValue(seed!.loads.L2.ref);
    await ref.fill("");
    await dlg.getByRole("button", { name: "Save load" }).click();
    await expect(dlg.getByText("Enter the load number.")).toBeVisible();
    await ref.fill("X");
    // W-2: the popup's error stays until the next Save (it should clear when the field changes).
    test.fail(true, BUG("W-2"));
    await expect(dlg.getByText("Enter the load number."), "error clears when the field changes").toBeHidden({ timeout: 3_000 });
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await expect(dlg).toBeHidden();
    await page.reload();
    await expect(page.getByRole("heading", { name: new RegExp(seed!.loads.L2.ref) }).first()).toBeVisible();
    w.flush();
    await ctx.close();
  });

  test("Load # too long is cut at 40; an existing number is refused in plain words", async ({ browser }) => {
    const ctx = await contextFor(browser, matrix("admin"));
    const page = await ctx.newPage();
    const dlg = await openEdit(page, seed!.loads.L2.id);
    const ref = dlg.getByPlaceholder(/^L-\d+$/);
    await ref.fill("A".repeat(60));
    const v = await ref.inputValue();
    expect(v.length, "maxLength or a message").toBeLessThanOrEqual(40);
    await ref.fill(seed!.loads.L1.ref); // already used by another load
    await dlg.getByRole("button", { name: "Save load" }).click();
    const alert = dlg.getByText(/already|in use|exists/i).first();
    await expect(alert).toBeVisible();
    await expect(alert).not.toContainText(/duplicate key|constraint|23505|undefined|\[object/i);
    await ctx.close();
  });

  test("Edit and save persists (UI after reload + API), double-click sends one PATCH", async ({ browser }) => {
    const ctx = await contextFor(browser, matrix("admin"));
    const page = await ctx.newPage();
    const dlg = await openEdit(page, seed!.loads.L4.id);
    const cust = dlg.getByPlaceholder("Metro Foods");
    const name = `Matrix Cust ${RUN}`;
    await cust.fill(name);
    let patches = 0;
    page.on("request", (r) => {
      if (r.method() === "PATCH" && r.url().includes(`/api/loads/${seed!.loads.L4.id}`)) patches++;
    });
    await dlg.getByRole("button", { name: "Save load" }).dblclick();
    await expect(dlg).toBeHidden({ timeout: 15_000 });
    await page.waitForTimeout(800);
    expect(patches, "one request per save").toBe(1);
    await page.reload();
    await expect(page.locator("main")).toContainText(name);
    const api = await apiFor(matrix("admin"));
    const body = await (await api.get(`/api/loads/${seed!.loads.L4.id}`)).json();
    expect(body.customerName ?? body.load?.customerName).toBe(name);
    // Appointment untouched by an unrelated edit (same instant).
    expect(body.delivery?.appointmentAt ?? body.load?.delivery?.appointmentAt).toBe(seed!.appts.L4.delivery);
    await api.dispose();
    await ctx.close();
  });

  test("Enter in Load # submits (one PATCH) and Escape closes without saving", async ({ browser }) => {
    const ctx = await contextFor(browser, matrix("admin"));
    const page = await ctx.newPage();
    let dlg = await openEdit(page, seed!.loads.L4.id);
    let patches = 0;
    page.on("request", (r) => {
      if (r.method() === "PATCH" && r.url().includes(`/api/loads/`)) patches++;
    });
    await dlg.getByPlaceholder(/^L-\d+$/).press("Escape");
    await expect(dlg).toBeHidden();
    expect(patches).toBe(0);
    dlg = await openEdit(page, seed!.loads.L4.id);
    await dlg.getByPlaceholder(/^L-\d+$/).press("Enter");
    await expect(dlg).toBeHidden({ timeout: 15_000 });
    expect(patches).toBe(1);
    await ctx.close();
  });

  test("A new stop without an address: plain message, nothing saved", async ({ browser }) => {
    test.fail(true, BUG("W-1"));
    const ctx = await contextFor(browser, matrix("admin"));
    const page = await ctx.newPage();
    const dlg = await openEdit(page, seed!.loads.L4.id);
    await dlg.getByRole("button", { name: "Add delivery", exact: true }).click();
    let patches = 0;
    page.on("request", (r) => {
      if (r.method() === "PATCH") patches++;
    });
    await dlg.getByRole("button", { name: "Save load" }).click({ timeout: 10_000 });
    await expect(dlg.getByText("Choose an address for every stop.")).toBeVisible();
    expect(patches).toBe(0);
    await ctx.close();
  });

  test("Appointment field shows the stop's zone (EST) with the company in Pacific", async ({ browser }) => {
    const ctx = await contextFor(browser, matrix("admin"), { timezoneId: "America/Los_Angeles" });
    const page = await ctx.newPage();
    const dlg = await openEdit(page, seed!.loads.L1.id);
    await expect(dlg.getByText(/Delivery appointment \(EST\)/)).toBeVisible();
    await expect(dlg.getByText(/10:30 AM/).first()).toBeVisible();
    await expect(dlg.getByText(/7:30 AM/)).toHaveCount(0);
    await ctx.close();
  });
});

test.describe("API · load field validation (what the forms send)", () => {
  const base = () => ({
    reference: `MX-${RUN}-${Math.random().toString(36).slice(2, 6)}`,
    trackingMode: "phone",
    driverName: "Ben Park",
    driverPhone: "+13105550183",
    pickup: { name: "A", address: "1 A St, Fontana, CA", latitude: 34.09, longitude: -117.43, radiusM: 500, appointmentAt: null },
    delivery: { name: "B", address: "1 Port St, Newark, NJ", latitude: 40.69, longitude: -74.17, radiusM: 500, appointmentAt: null }
  });
  const cases: [string, (b: ReturnType<typeof base>) => unknown, number[]][] = [
    ["empty reference", (b) => ({ ...b, reference: "" }), [400, 422]],
    ["reference 41 chars", (b) => ({ ...b, reference: "R".repeat(41) }), [400, 422]],
    ["phone mode without phone", (b) => ({ ...b, driverPhone: null }), [400, 422]],
    ["bad phone", (b) => ({ ...b, driverPhone: "12" }), [400, 422]],
    ["latitude 91", (b) => ({ ...b, pickup: { ...b.pickup, latitude: 91 } }), [400, 422]],
    ["radius negative", (b) => ({ ...b, pickup: { ...b.pickup, radiusM: -5 } }), [400, 422]],
    ["radius huge", (b) => ({ ...b, pickup: { ...b.pickup, radiusM: 10_000_000 } }), [400, 422]],
    ["appointment Feb 30", (b) => ({ ...b, delivery: { ...b.delivery, appointmentAt: "2027-02-30T10:30:00Z" } }), [400, 422]],
    ["appointment not a date", (b) => ({ ...b, delivery: { ...b.delivery, appointmentAt: "tomorrow" } }), [400, 422]],
    ["unknown time zone", (b) => ({ ...b, delivery: { ...b.delivery, timeZone: "Mars/Olympus" } }), [400, 422]],
    ["vehicle mode, other company's vehicle id", (b) => ({ ...b, trackingMode: "vehicle", vehicleId: "00000000-0000-4000-8000-000000000000" }), [400, 404, 422]]
  ];
  for (const [name, make, okStatuses] of cases) {
    test(`POST /api/loads refuses ${name} with a plain message`, async () => {
      const api = await apiFor(matrix("admin"));
      const r = await api.post("/api/loads", { data: make(base()) });
      const text = await r.text();
      expect(okStatuses, `${r.status()} ${text.slice(0, 200)}`).toContain(r.status());
      expect(text).not.toMatch(/ZodError|stack|at Object\.|invalid_type|\[object Object\]/);
      await api.dispose();
    });
  }

  test("valid load in the DST gap (2:30 AM on 2027-03-14 Eastern) is refused or moved, never silently shifted", async () => {
    const api = await apiFor(matrix("admin"));
    const b = base();
    // 2027-03-14 02:30 EST does not exist; as UTC it is 07:30Z = 3:30 AM EDT. Server stores the instant.
    const r = await api.post("/api/loads", { data: { ...b, delivery: { ...b.delivery, appointmentAt: "2027-03-14T07:30:00.000Z" } } });
    expect(r.status()).toBeLessThan(300);
    const { id } = await r.json();
    const got = await (await api.get(`/api/loads/${id}`)).json();
    expect(got.delivery.appointmentAt).toBe("2027-03-14T07:30:00.000Z");
    await api.post(`/api/loads/${id}/status`, { data: { action: "cancel", reason: "matrix test" } });
    await api.dispose();
  });
});
