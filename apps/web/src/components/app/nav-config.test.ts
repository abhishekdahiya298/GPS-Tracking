import { describe, expect, it } from "vitest";
import { buildNav, isActive, PLATFORM_NAV, settingsTabs } from "./nav-config";

const labels = (ctx: Parameters<typeof buildNav>[0]) => buildNav(ctx).flatMap((s) => s.items.map((i) => i.label));
const base = { userId: "u", organizationId: "o", isSuperAdmin: false };

describe("navigation respects RBAC", () => {
  it("VIEWER sees read-only areas but not Customers", () => {
    const l = labels({ ...base, role: "VIEWER" });
    expect(l).toEqual(expect.arrayContaining(["Dashboard", "Live map", "Drivers & loads", "Vehicles", "Alerts & zones", "Trip history", "Reports", "Maintenance", "Settings"]));
    expect(l).not.toContain("Customers");
  });
  it("Team and Plan & billing are Settings tabs, not menu items", () => {
    const admin = { ...base, role: "ORG_ADMIN" as const };
    expect(labels(admin)).not.toContain("Team");
    expect(settingsTabs(admin).map((t) => t.label)).toEqual(["Company", "Team", "Plan & billing", "My account"]);
    expect(settingsTabs({ ...base, role: "VIEWER" }).map((t) => t.label)).not.toContain("Company");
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
  it("the plan picks the menu: carrier, broker or full", () => {
    const admin = { ...base, role: "ORG_ADMIN" as const };
    const menu = (m: "full" | "carrier" | "broker") => buildNav(admin, undefined, { menu: m }).flatMap((s) => s.items.map((i) => i.label));
    expect(menu("carrier")).toEqual(["Dashboard", "Live map", "Drivers & loads", "Vehicles", "GPS devices", "Maintenance", "Alerts & zones", "Trip history", "Reports", "Settings"]);
    expect(menu("broker")).toEqual(["Dashboard", "Live loads map", "Loads", "Alerts & zones", "Reports", "Settings"]);
    expect(menu("full")).toContain("Drivers & loads");
    expect(menu("full")).not.toContain("Loads");
  });
  it("hidden features leave the menu, locked ones stay with a lock", () => {
    const admin = { ...base, role: "ORG_ADMIN" as const, lockedFeatures: ["loads_map", "maintenance"] as never };
    const items = buildNav(admin, undefined, { menu: "full" }).flatMap((s) => s.items);
    expect(items.find((i) => i.label === "Live loads map")).toBeUndefined();
    expect(items.find((i) => i.label === "Maintenance")?.locked).toBe(true);
  });
  it("Drivers & loads highlights on /loads pages but not on the loads map", () => {
    const item = { href: "/drivers", label: "D", icon: "driver" as const, match: ["/loads"], not: ["/loads/map"] };
    expect(isActive("/loads/123", item)).toBe(true);
    expect(isActive("/loads/map", item)).toBe(false);
  });
});
