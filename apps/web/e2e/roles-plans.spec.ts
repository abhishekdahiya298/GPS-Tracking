import { createRequire } from "node:module";
import { test } from "@playwright/test";
import { contextHasPermission, type OrgRole, type Permission, type TenantContext } from "@rio-gps/core";
import { apiFor, contextFor, demo, expect, finding, stateFor } from "./matrix/helpers";

/**
 * ROLES & PLANS: every role on three plans (RIO Complete = everything, RIO Fleet Free = fleet with
 * locks, RIO Broker = loads only). For each write action the API must answer 403 with a plain
 * message when the role or the plan doesn't allow it, and otherwise get past authorization (an
 * empty body then fails validation: 400/422, nothing is created). Pages: allowed pages open,
 * buttons for actions the role can't do are hidden, plan-locked pages say what plan unlocks them.
 */
test.setTimeout(300_000);
const requireHere = createRequire(import.meta.url);

const PLANS = [
  { slug: "rio-complete", name: "RIO Complete" },
  { slug: "rio-fleet-free", name: "RIO Fleet Free" },
  { slug: "rio-broker", name: "RIO Broker" }
] as const;
const ROLES: { tag: "admin" | "manager" | "dispatch" | "viewer"; role: OrgRole }[] = [
  { tag: "admin", role: "ORG_ADMIN" },
  { tag: "manager", role: "FLEET_MANAGER" },
  { tag: "dispatch", role: "DISPATCHER" },
  { tag: "viewer", role: "VIEWER" }
];

/** Write actions probed with an empty body (never creates anything). */
const ACTIONS: { name: string; method: "POST" | "PATCH"; path: string; perm: Permission }[] = [
  { name: "add vehicle", method: "POST", path: "/api/vehicles", perm: "vehicles.create" },
  { name: "add driver", method: "POST", path: "/api/drivers", perm: "vehicles.create" },
  { name: "add team member", method: "POST", path: "/api/team", perm: "users.manage" },
  { name: "add zone", method: "POST", path: "/api/geofences", perm: "geofences.write" },
  { name: "add alert rule", method: "POST", path: "/api/alert-rules", perm: "alerts.write" },
  { name: "add maintenance reminder", method: "POST", path: "/api/maintenance", perm: "maintenance.write" },
  { name: "add renewal", method: "POST", path: "/api/renewals", perm: "maintenance.write" },
  { name: "company settings", method: "PATCH", path: "/api/organization", perm: "organization.manage" },
  { name: "report email", method: "POST", path: "/api/report-schedules", perm: "reports.manage" },
  { name: "add place", method: "POST", path: "/api/places", perm: "loads.write" },
  { name: "vehicle group", method: "POST", path: "/api/vehicle-groups", perm: "vehicles.update" },
  { name: "new load", method: "POST", path: "/api/loads", perm: "loads.write" }
];

const planCtx: Record<string, { modules: ("gps" | "loads")[]; locked: string[] }> = {};
test.beforeAll(async () => {
  const postgres = requireHere("postgres") as typeof import("postgres");
  const sql = postgres(process.env.RIO_DATABASE_URL!, { max: 1 });
  try {
    for (const p of PLANS) {
      const [row] = await sql`select modules::text[] as modules, locked_features from plans where name = ${p.name}`;
      planCtx[p.slug] = { modules: row!.modules, locked: row!.locked_features ?? [] };
    }
  } finally {
    await sql.end();
  }
});

const roleAllows = (role: OrgRole, perm: Permission) => contextHasPermission({ userId: "x", organizationId: "x", role, isSuperAdmin: false } as TenantContext, perm);
const allowed = (plan: string, role: OrgRole, perm: Permission) =>
  contextHasPermission({ userId: "x", organizationId: "x", role, isSuperAdmin: false, modules: planCtx[plan]!.modules, lockedFeatures: planCtx[plan]!.locked } as TenantContext, perm);

for (const p of PLANS) {
  for (const r of ROLES) {
    // eslint-disable-next-line no-empty-pattern -- Playwright needs the fixtures object
    test(`API · ${p.slug} · ${r.tag}: write actions allowed vs 403`, async ({}, info) => {
      const email = demo(p.slug, r.tag);
      const api = await apiFor(email);
      const rows: string[] = [];
      const wrong: string[] = [];
      for (const a of ACTIONS) {
        const res = await api.fetch(a.path, { method: a.method, data: {} });
        const body = await res.text();
        const ok = allowed(p.slug, r.role, a.perm);
        const s = res.status();
        rows.push(`${a.name}: ${s}${s === 403 ? ` "${(body.match(/"message":"([^"]*)"/)?.[1] ?? "").slice(0, 70)}"` : ""}`);
        // A plan lock should say so (which plan / upgrade), not the generic role message.
        if (s === 403 && roleAllows(r.role, a.perm) && !/plan|upgrade/i.test(body)) finding(info, { area: `roles ${p.slug}/${r.tag}`, severity: "S4", title: `${a.name}: plan lock answered with the generic 403`, detail: body.slice(0, 140) });
        if (ok && s === 403) wrong.push(`${a.name}: allowed by role+plan but 403 ${body.slice(0, 120)}`);
        if (!ok && s !== 403 && s !== 404) wrong.push(`${a.name}: NOT allowed but HTTP ${s} ${body.slice(0, 120)}`);
        if (s === 403 && !/"message":"[A-Z][^"]{8,}/.test(body)) wrong.push(`${a.name}: 403 without a plain message: ${body.slice(0, 120)}`);
        if (s >= 500) wrong.push(`${a.name}: server error ${s}`);
      }
      info.annotations.push({ type: "matrix", description: rows.join(" · ") });
      for (const w of wrong) finding(info, { area: `roles ${p.slug}/${r.tag}`, severity: w.includes("NOT allowed") || w.includes("server error") ? "S1" : "S3", title: w.split(":")[0]!, detail: w });
      expect(wrong).toEqual([]);
      await api.dispose();
    });
  }
}

/** Pages, the buttons that act, and the permission behind each. */
const PAGES: { path: string; module?: "gps" | "loads"; buttons: { name: RegExp; perm: Permission }[] }[] = [
  { path: "/dashboard", buttons: [] },
  { path: "/map", module: "gps", buttons: [] },
  { path: "/vehicles", module: "gps", buttons: [{ name: /^Add vehicle$/, perm: "vehicles.create" }] },
  { path: "/drivers", buttons: [{ name: /^Add driver$/, perm: "vehicles.create" }] },
  { path: "/loads", module: "loads", buttons: [{ name: /^New load$/, perm: "loads.write" }] },
  { path: "/alerts", buttons: [] },
  { path: "/geofences", module: "gps", buttons: [] },
  { path: "/maintenance", module: "gps", buttons: [{ name: /^Add reminder$/, perm: "maintenance.write" }] },
  { path: "/maintenance/renewals", module: "gps", buttons: [{ name: /^Add renewal$/, perm: "maintenance.write" }] },
  { path: "/reports", module: "gps", buttons: [] },
  { path: "/trips", module: "gps", buttons: [] },
  { path: "/devices", module: "gps", buttons: [] },
  { path: "/settings/account", buttons: [] },
  { path: "/settings/organization", buttons: [] },
  { path: "/settings/team", buttons: [{ name: /^Add member$/, perm: "users.manage" }] },
  { path: "/settings/places", module: "loads", buttons: [{ name: /^Add place$/, perm: "loads.write" }] },
  { path: "/settings/plan", buttons: [] }
];

for (const p of PLANS) {
  for (const r of ROLES) {
    test(`UI · ${p.slug} · ${r.tag}: pages open, actions hidden when not allowed`, async ({ browser }, info) => {
      const email = demo(p.slug, r.tag);
      await stateFor(email);
      const ctx = await contextFor(browser, email);
      const page = await ctx.newPage();
      const wrong: string[] = [];
      const seen: string[] = [];
      for (const pg of PAGES) {
        const res = await page.goto(pg.path, { waitUntil: "domcontentloaded" }).catch(() => null);
        await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
        await page.waitForTimeout(1_500); // client-side redirects (plan / role guards) settle
        const status = res?.status() ?? 0;
        const url = new URL(page.url()).pathname;
        const text = (await page.locator("main").innerText().catch(() => "")).replace(/\s+/g, " ");
        const locked = /upgrade|not in your plan|isn't in your plan|locked|Request an upgrade|available on/i.test(text);
        seen.push(`${pg.path}→${status}${url !== pg.path ? ` (${url})` : ""}${locked ? " lock" : ""}`);
        if (status >= 500) wrong.push(`${pg.path}: HTTP ${status}`);
        if (/Application error|Something went wrong|Unhandled Runtime Error/i.test(text)) wrong.push(`${pg.path}: error page`);
        if (pg.module && !planCtx[p.slug]!.modules.includes(pg.module) && url === pg.path && !locked && status < 400) wrong.push(`${pg.path}: ${pg.module} module not in ${p.slug} but the page opened without a lock message`);
        for (const b of pg.buttons) {
          const can = allowed(p.slug, r.role, b.perm);
          const n = await page.getByRole("button", { name: b.name }).or(page.getByRole("link", { name: b.name })).count();
          if (!can && n > 0 && url === pg.path) wrong.push(`${pg.path}: "${b.name.source}" shown to ${r.tag} without ${b.perm}`);
        }
      }
      info.annotations.push({ type: "matrix", description: seen.join(" · ") });
      for (const w of wrong) finding(info, { area: `roles UI ${p.slug}/${r.tag}`, severity: w.includes("HTTP 5") || w.includes("error page") ? "S1" : "S3", title: w.split(":")[0]!, detail: w });
      expect(wrong).toEqual([]);
      await ctx.close();
    });
  }
}
