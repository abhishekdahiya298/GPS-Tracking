import path from "node:path";
import { test, type Page } from "@playwright/test";
import { e2eDir } from "./base-url";
import { BUG, contextFor, demo, expect, finding, freshenMatrixPositions, looksBlank, matrix, matrixSeed, paintStats } from "./matrix/helpers";

/**
 * VISUAL matrix: every page at 1366x768, 1920x1080 and 390x844, light and dark.
 * Per page: screenshot (kept in <tmp>/rio-e2e-<host>/matrix/visual), blank-paint check by pixels,
 * horizontal overflow, and names/addresses cut with an ellipsis although they are short (< 25
 * characters). Dialogs: open the common ones at 1366x768 and check they fit without scrolling.
 */
test.setTimeout(600_000);
const seed = matrixSeed();

const VIEWPORTS = [
  { name: "1366", width: 1366, height: 768 },
  { name: "1920", width: 1920, height: 1080 },
  { name: "390", width: 390, height: 844 }
];
const PAGES = (s: NonNullable<typeof seed>) => [
  "/dashboard", "/map", "/vehicles", `/vehicles/${s.vehicles.t701!.id}`, "/drivers", `/drivers/${s.drivers.carlos!.id}`, "/drivers/loads",
  "/loads", `/loads/${s.loads.L5!.id}`, `/loads/${s.loads.L1!.id}/edit`, "/loads/new", "/loads/map", "/alerts", "/geofences", "/maintenance",
  "/maintenance/renewals", "/reports", "/reports/schedules", "/trips", "/devices", "/cameras", "/settings/account", "/settings/organization",
  "/settings/team", "/settings/places", "/settings/plan"
];

async function pageChecks(page: Page) {
  return page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const cut: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("main *"))) {
      if (el.children.length > 0) continue;
      const cs = getComputedStyle(el);
      if (cs.textOverflow !== "ellipsis" || cs.display === "none" || cs.visibility === "hidden") continue;
      const text = (el.textContent ?? "").trim();
      if (!text || text.length >= 25) continue;
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) cut.push(`"${text}" (${el.clientWidth}px)`);
    }
    return { overflow, cut: cut.slice(0, 10) };
  });
}

for (const vp of VIEWPORTS) {
  for (const dark of [false, true]) {
    test(`pages at ${vp.name} ${dark ? "dark" : "light"}: painted, no sideways scroll, short names not cut`, async ({ browser }, info) => {
      test.skip(!seed, "Run e2e/matrix/seed-matrix-tz.mjs first");
      await freshenMatrixPositions(1);
      const ctx = await contextFor(browser, matrix("admin"), { viewport: { width: vp.width, height: vp.height }, dark });
      const page = await ctx.newPage();
      const dir = e2eDir(path.join("matrix", "visual"));
      const problems: string[] = [];
      for (const p of PAGES(seed!)) {
        await page.goto(p, { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
        await page.waitForTimeout(800);
        const shot = await page.screenshot();
        const file = path.join(dir, `${vp.name}-${dark ? "dark" : "light"}-${p.replace(/[^\w]+/g, "_").slice(0, 60)}.png`);
        await page.screenshot({ path: file });
        const st = paintStats(shot);
        if (looksBlank(st)) problems.push(`${p}: BLANK (std ${st.stddev.toFixed(1)}, ${st.colors} colours)`);
        const { overflow, cut } = await pageChecks(page);
        if (overflow > 2) {
          problems.push(`${p}: sideways scroll ${overflow}px`);
          finding(info, { area: `visual ${vp.name}`, severity: "S3", title: `${p}: page scrolls sideways (${overflow}px)`, detail: dark ? "dark" : "light" });
        }
        if (cut.length) finding(info, { area: `visual ${vp.name}`, severity: "S4", title: `${p}: short text cut with an ellipsis`, detail: cut.join(", ") });
      }
      await ctx.close();
      expect(problems.filter((x) => x.includes("BLANK")), "no blank pages").toEqual([]);
      expect.soft(problems, "no sideways scroll").toEqual([]);
    });
  }
}

/** Common dialogs, opened from their page, must fit 1366x768 without inner scrolling. */
const DIALOGS: { page: (s: NonNullable<typeof seed>) => string; open: string; title: RegExp }[] = [
  { page: (s) => `/loads/${s.loads.L1!.id}`, open: "Edit load", title: /Edit load/ },
  { page: () => "/vehicles", open: "Add vehicle", title: /Add (a )?vehicle/i },
  { page: () => "/drivers", open: "Add driver", title: /Add (a )?driver/i },
  { page: () => "/settings/team", open: "Add member", title: /team member/i },
  { page: () => "/maintenance", open: "Add reminder", title: /maintenance reminder/i },
  { page: () => "/maintenance/renewals", open: "Add renewal", title: /renewal/i },
  { page: () => "/settings/places", open: "Add place", title: /place/i },
  { page: () => "/reports/schedules", open: "New report email", title: /report email/i }
];

for (const dark of [false, true]) {
  test(`dialogs fit 1366x768 without scrolling (${dark ? "dark" : "light"})`, async ({ browser }, info) => {
    test.skip(!seed, "Run e2e/matrix/seed-matrix-tz.mjs first");
    // V-1: "Add maintenance reminder" (16px) and "New report email" (52px) scroll inside at 1366x768.
    test.fail(true, BUG("V-1"));
    const ctx = await contextFor(browser, matrix("admin"), { dark });
    const page = await ctx.newPage();
    const bad: string[] = [];
    for (const d of DIALOGS) {
      await page.goto(d.page(seed!));
      const btn = page.getByRole("button", { name: d.open, exact: true }).first();
      if (!(await btn.isVisible({ timeout: 15_000 }).catch(() => false))) {
        info.annotations.push({ type: "skipped-dialog", description: `${d.open}: button not found on ${d.page(seed!)}` });
        continue;
      }
      await btn.click();
      const dlg = page.getByRole("dialog").last();
      await expect(dlg).toBeVisible();
      await page.waitForTimeout(600);
      const m = await dlg.evaluate((el) => {
        const r = el.getBoundingClientRect();
        let inner = 0;
        for (const c of Array.from(el.querySelectorAll<HTMLElement>("*"))) {
          const cs = getComputedStyle(c);
          if ((cs.overflowY === "auto" || cs.overflowY === "scroll") && c.scrollHeight > c.clientHeight + 2) inner = Math.max(inner, c.scrollHeight - c.clientHeight);
        }
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, inner, vw: innerWidth, vh: innerHeight };
      });
      const shot = await page.screenshot();
      if (looksBlank(paintStats(shot))) bad.push(`${d.open}: dialog paints blank`);
      if (m.top < 0 || m.bottom > m.vh || m.left < 0 || m.right > m.vw) bad.push(`${d.open}: off screen ${JSON.stringify(m)}`);
      if (m.inner > 0) {
        bad.push(`${d.open}: scrolls inside by ${m.inner}px`);
        finding(info, { area: "dialogs 1366x768", severity: "S3", title: `${d.open} dialog needs scrolling at 1366x768`, detail: `${m.inner}px hidden (${dark ? "dark" : "light"})` });
      }
      await page.keyboard.press("Escape");
    }
    await ctx.close();
    expect.soft(bad).toEqual([]);
  });
}

test("broker plan pages at 390 and 1366 (light): painted, no sideways scroll", async ({ browser }, info) => {
  const problems: string[] = [];
  for (const vp of [VIEWPORTS[0]!, VIEWPORTS[2]!]) {
    const ctx = await contextFor(browser, demo("rio-broker", "admin"), { viewport: { width: vp.width, height: vp.height } });
    const page = await ctx.newPage();
    for (const p of ["/dashboard", "/loads", "/loads/new", "/loads/map", "/alerts", "/settings/team", "/settings/places", "/settings/plan"]) {
      await page.goto(p);
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
      const st = paintStats(await page.screenshot());
      if (looksBlank(st)) problems.push(`${vp.name} ${p}: BLANK`);
      const { overflow } = await pageChecks(page);
      if (overflow > 2) {
        problems.push(`${vp.name} ${p}: sideways ${overflow}px`);
        finding(info, { area: `visual broker ${vp.name}`, severity: "S3", title: `${p}: page scrolls sideways (${overflow}px)`, detail: "" });
      }
    }
    await ctx.close();
  }
  expect.soft(problems).toEqual([]);
});
