import { test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { apiFor, assertPaintsAfter, contextFor, expect, finding, matrix, matrixSeed, RUN, watch } from "./matrix/helpers";

/**
 * FORM MATRIX · fleet, team, maintenance, renewals, places, report emails.
 *
 * For every "add" dialog: the add button paints (pixels + hit test), empty submit shows a plain
 * message and sends nothing that succeeds, over-long text is cut or refused, numbers (negative,
 * zero, huge) and dates (Feb 30, far past) are refused or kept sane, error clears when the field
 * changes, Escape / Cancel discard, a double-click on Save sends one request, a valid save
 * persists after reload (UI and API). Runs as the matrix company's admin (RIO Complete plan).
 */
test.setTimeout(240_000);
const seed = matrixSeed();
test.skip(!seed, "Run e2e/matrix/seed-matrix-tz.mjs first");

const TECH = /ZodError|invalid_type|Expected string|Required$|\[object Object\]|undefined|NaN|stack|TypeError/;

interface FormCase {
  name: string;
  page: string;
  open: string | RegExp;
  save: RegExp;
  api: string;
  /** Fill the minimum valid values. Returns a unique marker to find the saved row. */
  fillValid: (d: Locator) => Promise<string>;
  /** Fields to stress: label, kind. */
  fields: { label: RegExp; kind: "text" | "number" | "email" | "phone" | "date"; max?: number }[];
}

const CASES: FormCase[] = [
  {
    name: "Add vehicle", page: "/vehicles", open: "Add vehicle", save: /^(Add vehicle|Save)$/, api: "/api/vehicles",
    fillValid: async (d) => { const n = `MX Truck ${RUN}${Math.floor(Math.random() * 99)}`; await d.getByLabel(/^Name/).fill(n); return n; },
    fields: [{ label: /^Name/, kind: "text" }, { label: /^VIN/, kind: "text", max: 17 }, { label: /^Year/, kind: "number" }, { label: /^Odometer now/, kind: "number" }, { label: /^License plate/, kind: "text", max: 20 }]
  },
  {
    name: "Add driver", page: "/drivers", open: "Add driver", save: /^(Add driver|Save)$/, api: "/api/drivers",
    fillValid: async (d) => { const n = `MX Driver ${RUN}${Math.floor(Math.random() * 99)}`; await d.getByLabel(/^Full name/).fill(n); return n; },
    fields: [{ label: /^Full name/, kind: "text", max: 120 }, { label: /^Mobile/, kind: "phone" }, { label: /^Email/, kind: "email" }, { label: /^Licence expires/, kind: "date" }, { label: /^Licence number/, kind: "text", max: 60 }]
  },
  {
    name: "Add team member", page: "/settings/team", open: "Add member", save: /^(Add member|Add|Invite|Send invite)$/, api: "/api/team",
    fillValid: async (d) => { const e = `mx-${RUN.toLowerCase()}-${Math.floor(Math.random() * 999)}@example.com`; await d.getByLabel(/^Full name/).fill("MX Member"); await d.getByLabel(/^Email/).fill(e); return e; },
    fields: [{ label: /^Full name/, kind: "text", max: 200 }, { label: /^Email/, kind: "email" }]
  },
  {
    name: "Add maintenance reminder", page: "/maintenance", open: /^(Add reminder|Add service)$/, save: /^(Add reminder|Save)$/, api: "/api/maintenance",
    fillValid: async (d) => { const n = `MX Service ${RUN}`; await d.getByLabel(/^Service\b(?! date)/).fill(n); await d.getByLabel(/every … days/).fill("90"); return n; },
    fields: [{ label: /^Service\b(?! date)/, kind: "text", max: 120 }, { label: /^Every …/, kind: "number" }, { label: /every … days/, kind: "number" }, { label: /^Last service date/, kind: "date" }]
  },
  {
    name: "Add renewal", page: "/maintenance/renewals", open: "Add renewal", save: /^(Add renewal|Save)$/, api: "/api/renewals",
    // "Expires on" is a date picker (button + calendar), so no typed Feb 30; it starts at a valid date.
    fillValid: async (d) => { const n = `MX Permit ${RUN}`; await d.locator('input[name="title"]').fill(n); return n; },
    fields: [{ label: /^Name/, kind: "text", max: 120 }, { label: /^Note/, kind: "text", max: 500 }]
  }
];

async function openDialog(page: Page, c: FormCase, info: TestInfo) {
  await page.goto(c.page);
  const btn = (typeof c.open === "string" ? page.getByRole("button", { name: c.open, exact: true }) : page.getByRole("button", { name: c.open })).first();
  await expect(btn).toBeVisible({ timeout: 15_000 });
  await btn.click();
  const dlg = page.getByRole("dialog").last();
  await expect(dlg).toBeVisible();
  await assertPaintsAfter(page, dlg, `${c.name} opened`, info);
  return dlg;
}

const saveButton = (d: Locator, c: FormCase) => d.getByRole("button", { name: c.save }).last();
const errorsIn = (d: Locator) => d.locator('[role="alert"], .text-danger, [aria-invalid="true"] ~ p').allInnerTexts();

for (const c of CASES) {
  test.describe(c.name, () => {
    test("empty submit: plain message, nothing created", async ({ browser }, info) => {
      const ctx = await contextFor(browser, matrix("admin"));
      const page = await ctx.newPage();
      const w = watch(page, info);
      const dlg = await openDialog(page, c, info);
      const posts: number[] = [];
      page.on("response", (r) => r.request().method() === "POST" && r.url().includes(c.api) && posts.push(r.status()));
      // Clear what the dialog pre-fills (e.g. "Oil change") so this really is an empty submit.
      for (const i of await dlg.locator('input[type="text"], input:not([type]), input[type="email"], input[type="tel"], input[type="number"], textarea').all()) await i.fill("").catch(() => undefined);
      await saveButton(dlg, c).click();
      await page.waitForTimeout(800);
      expect(posts.filter((s) => s < 300), "nothing saved").toEqual([]);
      expect(posts.filter((s) => s >= 500), "no server error").toEqual([]);
      // Either the browser's required-field check (focus on the field) or our message.
      const invalid = await dlg.locator(":invalid").count();
      const msgs = await errorsIn(dlg);
      expect(invalid + msgs.length, "the user is told what is missing").toBeGreaterThan(0);
      for (const m of msgs) expect(m).not.toMatch(TECH);
      w.flush();
      await ctx.close();
    });

    test("field stress: too long, bad formats, boundaries; Escape discards", async ({ browser }, info) => {
      const ctx = await contextFor(browser, matrix("admin"));
      const page = await ctx.newPage();
      const dlg = await openDialog(page, c, info);
      const results: string[] = [];
      const statuses: number[] = [];
      page.on("response", (r) => ["POST", "PATCH"].includes(r.request().method()) && r.url().includes(c.api) && statuses.push(r.status()));
      for (const f of c.fields) {
        const input = dlg.getByLabel(f.label).first();
        if (!(await input.isVisible().catch(() => false)) || !(await input.isEditable().catch(() => false))) {
          results.push(`${f.label.source}: not editable here`);
          continue;
        }
        const tries: string[] =
          f.kind === "text" ? ["x".repeat(600)] :
          f.kind === "number" ? ["-1", "0", "999999999999"] :
          f.kind === "email" ? ["not-an-email", "a@b"] :
          f.kind === "phone" ? ["12", "+1 (310) 555-0199 ext 9", "abcdefg"] :
          ["2027-02-30", "1900-01-01"];
        for (const v of tries) {
          await input.fill(v).catch(async () => input.pressSequentially(v));
          const val = await input.inputValue().catch(() => "");
          if (f.kind === "text" && f.max && val.length > f.max) results.push(`${f.label.source}: kept ${val.length} chars (max ${f.max})`);
          if (f.kind === "text" && val.length >= 600) finding(info, { area: c.name, severity: "S4", title: `${f.label.source} has no length limit in the form`, detail: `${val.length} characters typed and kept` });
          await saveButton(dlg, c).click().catch(() => undefined);
          await page.waitForTimeout(500);
          const msgs = (await errorsIn(dlg)).join(" | ");
          if (TECH.test(msgs)) finding(info, { area: c.name, severity: "S3", title: `${f.label.source}=${v.slice(0, 20)}: technical error text`, detail: msgs.slice(0, 200) });
          if (!(await dlg.isVisible())) {
            results.push(`${f.label.source}=${v.slice(0, 20)}: SAVED`);
            if (["not-an-email", "a@b", "12", "abcdefg", "2027-02-30", "-1", "999999999999"].includes(v)) finding(info, { area: c.name, severity: "S2", title: `${f.label.source} accepted "${v.slice(0, 20)}"`, detail: "invalid value saved" });
            await ctx.close();
            return;
          }
        }
        await input.fill("");
      }
      expect(statuses.filter((s) => s >= 500), "no server error for bad input").toEqual([]);
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
      info.annotations.push({ type: "fields", description: results.join(" · ") || "all refused or cut" });
      await ctx.close();
    });

    test("valid save: double-click sends one request; persists after reload (UI + API)", async ({ browser }) => {
      const ctx = await contextFor(browser, matrix("admin"));
      const page = await ctx.newPage();
      const dlg = await openDialog(page, c, test.info());
      const marker = await c.fillValid(dlg);
      let posts = 0;
      page.on("request", (r) => r.method() === "POST" && new URL(r.url()).pathname === c.api && posts++);
      await saveButton(dlg, c).dblclick();
      await expect(dlg).toBeHidden({ timeout: 15_000 });
      await page.waitForTimeout(1000);
      expect(posts, "one POST for a double-click").toBe(1);
      await page.reload();
      await expect(page.locator("main")).toContainText(marker, { timeout: 15_000 });
      const api = await apiFor(matrix("admin"));
      expect(await (await api.get(c.api)).text()).toContain(marker);
      await api.dispose();
      await ctx.close();
    });

    test("error clears when the field changes", async ({ browser }, info) => {
      const ctx = await contextFor(browser, matrix("admin"));
      const page = await ctx.newPage();
      const dlg = await openDialog(page, c, info);
      // Server-side message: a value the browser accepts but the app refuses (space-only name).
      const first = dlg.getByLabel(c.fields[0]!.label).first();
      await first.fill("   ");
      await saveButton(dlg, c).click();
      await page.waitForTimeout(800);
      // Messages about this field or the whole form; another field's own inline message ("Email is
      // required." under Email) is about that field and rightly stays until it is filled.
      const firstId = await first.getAttribute("id");
      const messages = () => dlg.locator('[role="alert"]').evaluateAll((els, own) => els.filter((e) => !e.id.endsWith("-error") || e.id === `${own}-error`).map((e) => (e as HTMLElement).innerText).join(" "), firstId);
      const before = await messages();
      test.skip(!before, "no app message for a blank name (browser validation only)");
      await first.fill("Something");
      await page.waitForTimeout(500);
      const after = await messages();
      if (after && after === before) finding(info, { area: c.name, severity: "S4", title: "error stays after the field changes", detail: before.slice(0, 120) });
      await ctx.close();
    });
  });
}

test.describe("add-row and add-item buttons paint (pixels + hit test)", () => {
  const BUTTONS: { page: (s: NonNullable<typeof seed>) => string; button: string }[] = [
    { page: () => "/settings/organization", button: "Add your own item" },
    { page: (s) => `/drivers/${s.drivers.carlos!.id}`, button: "Add document" },
    { page: (s) => `/vehicles/${s.vehicles.t701!.id}`, button: "Add a document" },
    { page: () => "/settings/places", button: "Add place" },
    { page: () => "/drivers", button: "Add by phone" }
  ];
  for (const b of BUTTONS) {
    test(`${b.button}`, async ({ browser }, info) => {
      const ctx = await contextFor(browser, matrix("admin"));
      const page = await ctx.newPage();
      await page.goto(b.page(seed!));
      const btn = page.getByRole("button", { name: b.button, exact: true }).first();
      test.skip(!(await btn.isVisible({ timeout: 10_000 }).catch(() => false)), `${b.button} not on ${b.page(seed!)}`);
      await btn.click();
      const dlg = page.getByRole("dialog").last();
      const target = (await dlg.isVisible().catch(() => false)) ? dlg : page.locator("main");
      await assertPaintsAfter(page, target, b.button, info);
      await ctx.close();
    });
  }
});
