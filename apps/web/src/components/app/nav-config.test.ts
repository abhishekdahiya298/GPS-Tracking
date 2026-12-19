import { describe, expect, it } from "vitest";
import { DEFAULT_FEATURE_RULES, DEFAULT_MENU_LAYOUT } from "@rio-gps/core";
import { buildNav, isActive, isViewingAsCustomer, PLATFORM_NAV, settingsTabs, tabGroup } from "./nav-config";

const labels = (ctx: Parameters<typeof buildNav>[0]) => buildNav(ctx).flatMap((s) => s.items.map((i) => i.label));
const base = { userId: "u", organizationId: "o", isSuperAdmin: false };

describe("navigation respects RBAC", () => {
  it("VIEWER sees read-only areas but not Customers", () => {
    const l = labels({ ...base, role: "VIEWER" });
    expect(l).toEqual(expect.arrayContaining(["Dashboard", "Live map", "Drivers", "Loads", "Vehicles", "Alerts & zones", "Trip history", "Reports", "Settings"]));
    // GPS devices and Maintenance are tabs inside Vehicles now.
    expect(l).not.toContain("Maintenance");
    expect(l).not.toContain("Customers");
  });
  it("Team and Plan & billing are Settings tabs, not menu items", () => {
    const admin = { ...base, role: "ORG_ADMIN" as const };
    expect(labels(admin)).not.toContain("Team");
    expect(settingsTabs(admin).map((t) => t.label)).toEqual(["Company", "Team", "Places", "Plan & billing", "My account"]);
    // Places (the address book for load stops) only with the Loads module.
    expect(settingsTabs({ ...admin, modules: ["gps"] }).map((t) => t.label)).not.toContain("Places");
    expect(settingsTabs({ ...base, role: "VIEWER" }).map((t) => t.label)).not.toContain("Company");
  });
  it("customer view (a platform admin, no role): no My account tab (it would be the admin's own sign-in)", () => {
    expect(settingsTabs({ ...base, role: null, isSuperAdmin: true }).map((t) => t.label)).not.toContain("My account");
    expect(isViewingAsCustomer({ role: null, isSuperAdmin: true })).toBe(true);
    expect(isViewingAsCustomer({ role: "ORG_ADMIN", isSuperAdmin: false })).toBe(false);
  });
  it("only platform admins (viewing a customer) get the way back to the platform console", () => {
    expect(labels({ ...base, role: null, isSuperAdmin: true })).toContain("Platform console");
    expect(labels({ ...base, role: "ORG_ADMIN" })).not.toContain("Platform console");
  });
  it("the platform overview is active only on its own page", () => {
    const overview = PLATFORM_NAV[0]!.items[0]!;
    expect(isActive("/admin", overview)).toBe(true);
    expect(isActive("/admin/customers", overview)).toBe(false);
  });
  it("active matching covers sub-pages and aliases", () => {
    expect(isActive("/reports/schedules", { href: "/reports", label: "R", icon: "reports" })).toBe(true);
    expect(isActive("/zones", { href: "/geofences", label: "Z", icon: "zones", match: ["/zones"] })).toBe(true);
    expect(isActive("/reportsx", { href: "/reports", label: "R", icon: "reports" })).toBe(false);
  });
  it("the plan picks the menu: carrier, broker or full (top items, then More)", () => {
    const admin = { ...base, role: "ORG_ADMIN" as const };
    const menu = (m: "full" | "carrier" | "broker") => buildNav(admin, undefined, { menu: m });
    const top = (m: "full" | "carrier" | "broker") => menu(m).filter((s) => s.kind !== "more").flatMap((s) => s.items.map((i) => i.label));
    const more = (m: "full" | "carrier" | "broker") => menu(m).find((s) => s.kind === "more")?.items.map((i) => i.label) ?? [];
    // Loads has its own item for carriers too (owner 2026-12-19); Drivers holds Drivers · Miles.
    expect(top("carrier")).toEqual(["Dashboard", "Live map", "Cameras", "Drivers", "Loads", "Vehicles", "Trip history", "Alerts & zones"]);
    // No Live loads map for carriers.
    expect(more("carrier")).toEqual(["Invoices", "Reports", "Settings"]);
    expect(top("broker")).toEqual(["Dashboard", "Live loads map", "Loads", "Alerts & zones"]);
    expect(more("broker")).toEqual(["Invoices", "Vehicles", "Reports", "Settings"]);
    expect(top("full")).toEqual(["Dashboard", "Live map", "Cameras", "Live loads map", "Drivers", "Loads", "Vehicles", "Trip history", "Alerts & zones"]);
    // A plan that keeps Loads off the menu keeps the old "Drivers & loads" item (Loads is its tab).
    const keep = buildNav(admin, undefined, { menu: "carrier", layout: { ...DEFAULT_MENU_LAYOUT.carrier, loads: "off" } });
    expect(keep[0]!.items.map((i) => i.label)).toContain("Drivers & loads");
    expect(keep[0]!.items.map((i) => i.label)).not.toContain("Loads");
    // One straight list (A46): no "Fleet" heading any more.
    expect(menu("full").find((s) => s.title === "Fleet")).toBeUndefined();
    // Cameras follows the plan: open when the plan includes it (top plan), locked when the plan locks it.
    expect(menu("carrier")[0]!.items.find((i) => i.label === "Cameras")?.locked).toBeUndefined();
    const camerasLocked = buildNav({ ...base, role: "ORG_ADMIN" as const, lockedFeatures: ["cameras"] as never }, undefined, { menu: "carrier" });
    expect(camerasLocked[0]!.items.find((i) => i.label === "Cameras")?.locked).toBe(true);
  });
  it("a plan's own layout moves items between the menu, More and off", () => {
    const admin = { ...base, role: "ORG_ADMIN" as const };
    const layout = { live_map: "top", cameras: "off", loads_map: "off", drivers_loads: "top", loads: "off", invoices: "off", vehicles: "more", trip_history: "top", alerts: "top", reports: "top", settings: "top" } as const;
    const nav = buildNav(admin, undefined, { menu: "carrier", layout });
    expect(nav[0]!.items.map((i) => i.label)).toEqual(["Dashboard", "Live map", "Drivers & loads", "Trip history", "Alerts & zones", "Reports", "Settings"]);
    expect(nav.find((s) => s.kind === "more")?.items.map((i) => i.label)).toEqual(["Vehicles"]);
    expect(nav.find((s) => s.title === "Fleet")).toBeUndefined();
  });
  it("a loads-only company on a full menu gets Loads in place of Drivers & loads, and no Fleet heading", () => {
    const broker = { ...base, role: "ORG_ADMIN" as const, modules: ["loads"] as never, lockedFeatures: ["vehicles", "live_map"] as never };
    const nav = buildNav(broker, undefined, { menu: "full" });
    const labels = nav.flatMap((s) => s.items.map((i) => i.label));
    expect(labels).toContain("Loads");
    expect(nav.find((s) => s.title === "Fleet")).toBeUndefined();
  });
  it("hidden features leave the menu, locked ones keep their place with a lock", () => {
    const admin = { ...base, role: "ORG_ADMIN" as const, lockedFeatures: ["loads_map", "alerts"] as never };
    const nav = buildNav(admin, undefined, { menu: "full" });
    const items = nav.flatMap((s) => s.items);
    expect(items.find((i) => i.label === "Live loads map")).toBeUndefined();
    expect(nav[0]!.items.find((i) => i.label === "Alerts & zones")?.locked).toBe(true);
  });
  it("Drivers & loads highlights on /loads pages but not on the loads map", () => {
    const item = { href: "/drivers", label: "D", icon: "driver" as const, match: ["/loads"], not: ["/loads/map"] };
    expect(isActive("/loads/123", item)).toBe(true);
    expect(isActive("/loads/map", item)).toBe(false);
  });
});

describe("Alerts & zones without zones", () => {
  const admin = { ...base, role: "ORG_ADMIN" as const };
  const hideZones = { ...DEFAULT_FEATURE_RULES, zones: "hide" as const };
  const navLabels = (ctx: Parameters<typeof buildNav>[0], rules = DEFAULT_FEATURE_RULES) => buildNav(ctx, rules).flatMap((sec) => sec.items.map((i) => i.label));
  it("says only Alerts when the plan hides Zones (a broker plan), like the page's tabs", () => {
    const ctx = { ...admin, lockedFeatures: ["zones"] as never };
    expect(navLabels(ctx, hideZones)).toContain("Alerts");
    expect(navLabels(ctx, hideZones)).not.toContain("Alerts & zones");
    expect(tabGroup("alerts", ctx, hideZones).tabs.map((t) => t.label)).toEqual(["Alerts"]);
  });
  it("keeps Alerts & zones while the Zones tab shows, open or with a lock", () => {
    expect(navLabels(admin)).toContain("Alerts & zones");
    expect(navLabels({ ...admin, lockedFeatures: ["zones"] as never })).toContain("Alerts & zones");
    expect(navLabels(admin, hideZones)).toContain("Alerts & zones");
  });
});

describe("Invoices in the menu", () => {
  const ctx = { userId: "u", organizationId: "o", isSuperAdmin: false, modules: ["gps", "loads"] as never, lockedFeatures: [] as never };
  const more = (c: Parameters<typeof buildNav>[0], menu: "carrier" | "broker", rules?: Parameters<typeof buildNav>[1]) => buildNav(c, rules, { menu }).find((s) => s.kind === "more")?.items ?? [];
  it("sits in More for carriers and brokers, for every role that can read invoices", () => {
    for (const menu of ["carrier", "broker"] as const)
      for (const role of ["ORG_ADMIN", "FLEET_MANAGER", "DISPATCHER", "VIEWER"] as const) expect(more({ ...ctx, role }, menu).find((i) => i.href === "/invoices")).toMatchObject({ label: "Invoices" });
  });
  it("shows with a lock when the plan leaves invoicing out, or is left out when the platform hides it", () => {
    const locked = { ...ctx, role: "ORG_ADMIN" as const, lockedFeatures: ["invoicing"] as never };
    expect(more(locked, "carrier").find((i) => i.href === "/invoices")?.locked).toBe(true);
    expect(more(locked, "carrier", { ...DEFAULT_FEATURE_RULES, invoicing: "hide" }).find((i) => i.href === "/invoices")).toBeUndefined();
  });
});
