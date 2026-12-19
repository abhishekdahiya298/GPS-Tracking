import { contextHasModule, contextHasPermission, DEFAULT_FEATURE_RULES, DEFAULT_MENU_LAYOUT, MENU_ITEM_FEATURE, type Feature, type FeatureRule, type MenuItemKey, type MenuLayout, type Module, type Permission, type PlanMenu, type TenantContext } from "@rio-gps/core";

/**
 * Single source of truth for the application menu. Items are filtered on the
 * server with the same permission checks the pages and APIs enforce: hiding a
 * link is a convenience, never the security boundary.
 */
export type NavIcon = "dashboard" | "map" | "truck" | "package" | "cpu" | "zones" | "bell" | "reports" | "wrench" | "users" | "building" | "settings" | "inbox" | "activity" | "shield" | "user" | "sim" | "receipt" | "home" | "target" | "layers" | "smartphone" | "driver" | "history" | "camera";

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
  /** Extra path prefixes that should highlight this item. */
  match?: string[];
  /** Highlight on this exact path only (an overview whose sub-pages have their own items). */
  exact?: boolean;
  /** Path prefixes that must NOT highlight this item (another item owns them). */
  not?: string[];
  /** Not in the customer's plan: shown with a lock, opens the lock page. */
  locked?: boolean;
  /** A new page: a small "New" tag next to the label. */
  isNew?: boolean;
}
export interface NavSection {
  title?: string;
  /** "more": the items in the More pop-out at the end of the menu (C18e), not a list. */
  kind?: "more";
  items: NavItem[];
}

type Rule = NavItem & { permission?: Permission; superAdminOnly?: boolean; feature?: Feature };

// The pieces every customer menu is built from (C18 / C23). GPS devices and Maintenance are tabs
// inside Vehicles, Zones inside Alerts & zones, Emailed reports inside Reports.
const DASHBOARD: Rule = { href: "/dashboard", label: "Dashboard", icon: "home" };
const ITEMS: Record<Exclude<MenuItemKey, "settings">, Rule> = {
  live_map: { href: "/map", label: "Live map", icon: "map", permission: "locations.read" },
  /** Dash cams (A49): right after Live map for carriers. */
  cameras: { href: "/cameras", label: "Cameras", icon: "camera", permission: "vehicles.read" },
  loads_map: { href: "/loads/map", label: "Live loads map", icon: "target", permission: "loads.read" },
  /** Carrier and full plans: drivers and their loads are one page (Drivers | Loads). */
  drivers_loads: { href: "/drivers", label: "Drivers & loads", icon: "driver", permission: "vehicles.read", match: ["/loads"], not: ["/loads/map"] },
  /** Broker plans: loads are the main list. */
  loads: { href: "/loads", label: "Loads", icon: "package", permission: "loads.read", not: ["/loads/map"] },
  /** Invoices the company sends its customers (carriers and brokers alike). */
  invoices: { href: "/invoices", label: "Invoices", icon: "receipt", permission: "invoices.read" },
  vehicles: { href: "/vehicles", label: "Vehicles", icon: "truck", permission: "vehicles.read", match: ["/devices", "/maintenance"] },
  trip_history: { href: "/trips", label: "Trip history", icon: "history", permission: "history.read" },
  alerts: { href: "/alerts", label: "Alerts & zones", icon: "bell", permission: "alerts.read", match: ["/geofences", "/zones"] },
  reports: { href: "/reports", label: "Reports", icon: "reports", permission: "history.read" }
};
const TOP_ORDER: readonly Exclude<MenuItemKey, "settings">[] = ["live_map", "cameras", "loads_map", "drivers_loads", "loads", "invoices", "vehicles", "trip_history", "alerts", "reports"];

/** Team, Plan & billing and My account are tabs inside Settings: one menu item, first page the person may open. */
const SETTINGS_TABS: { href: string; label: string; permission?: Permission; module?: Module }[] = [
  { href: "/settings/organization", label: "Company", permission: "organization.manage" },
  { href: "/settings/team", label: "Team", permission: "users.read" },
  { href: "/settings/places", label: "Places", permission: "loads.read", module: "loads" },
  { href: "/settings/plan", label: "Plan & billing", permission: "billing.read" },
  { href: "/settings/account", label: "My account" }
];

/** A platform admin looking at a customer ("View as customer"): never a member, so no role. */
export function isViewingAsCustomer(ctx: Pick<TenantContext, "isSuperAdmin" | "role">): boolean {
  return ctx.isSuperAdmin === true && ctx.role === null;
}

export function settingsTabs(ctx: TenantContext): { href: string; label: string }[] {
  return SETTINGS_TABS.filter(
    (t) =>
      (!t.permission || contextHasPermission(ctx, t.permission)) &&
      (!t.module || contextHasModule(ctx, t.module)) &&
      // In customer view "My account" would be the admin's own sign-in: it opens from the console.
      !(t.href === "/settings/account" && isViewingAsCustomer(ctx))
  ).map(({ href, label }) => ({ href, label }));
}

/**
 * Platform admins see one more section while viewing a customer, leading back to the console.
 * Customer pages never list platform pages, so a customer's menu looks the same for them.
 */
const PLATFORM_LINK: Rule = { href: "/admin", label: "Platform console", icon: "shield", superAdminOnly: true };

/** The platform console (platform admins only; every page and API re-checks). */
export const PLATFORM_NAV: NavSection[] = [
  { items: [{ href: "/admin", label: "Overview", icon: "home", exact: true }] },
  {
    title: "Customers",
    items: [
      { href: "/admin/customers", label: "Customers", icon: "users" },
      { href: "/admin/leads", label: "Leads", icon: "target" },
      { href: "/admin/drivers", label: "All drivers", icon: "driver" }
    ]
  },
  {
    title: "Inventory",
    items: [
      { href: "/admin/trackers", label: "Trackers", icon: "cpu" },
      { href: "/admin/sims", label: "SIM cards", icon: "sim" }
    ]
  },
  {
    title: "Billing",
    items: [
      { href: "/admin/billing", label: "Usage & billing", icon: "receipt" },
      { href: "/admin/map-usage", label: "Map usage", icon: "map" },
      { href: "/admin/plans", label: "Plans", icon: "layers" },
      { href: "/admin/signup", label: "Sign-up & upgrades", icon: "user" }
    ]
  },
  {
    // In the More pop-out, so the console menu fits a laptop screen without scrolling.
    kind: "more",
    items: [
      { href: "/admin/app", label: "Mobile app", icon: "smartphone" },
      { href: "/admin/maps", label: "Maps & addresses", icon: "map" },
      { href: "/admin/settings", label: "Platform settings", icon: "settings" },
      { href: "/admin/activity", label: "Activity log", icon: "activity" },
      { href: "/settings/account", label: "My account", icon: "user" }
    ]
  }
];

/**
 * The menu for this person (A46): Dashboard and the plan's "top" items as one straight list, then
 * More (it opens below, in the same style). An item whose feature isn't in the plan keeps its place
 * with a lock (it opens the lock page with Upgrade) or is left out, as the platform chose for that
 * feature, so nothing moves when a trial ends. The role still has to allow every item either way.
 */
export function buildNav(ctx: TenantContext, rules: Readonly<Record<Feature, FeatureRule>> = DEFAULT_FEATURE_RULES, opts: { menu?: PlanMenu; layout?: MenuLayout } = {}): NavSection[] {
  const layout = opts.layout ?? DEFAULT_MENU_LAYOUT[opts.menu ?? "full"];
  const unlocked: TenantContext = { ...ctx, lockedFeatures: [] };
  const toItem = ({ href, label, icon, match, exact, not, isNew }: Rule, locked: boolean): NavItem => ({ href, label, icon, ...(match ? { match } : {}), ...(exact ? { exact } : {}), ...(not ? { not } : {}), ...(locked ? { locked: true } : {}), ...(isNew && !locked ? { isNew } : {}) });

  const main: NavItem[] = [toItem(DASHBOARD, false)];
  const more: NavItem[] = [];
  const moreLocked: NavItem[] = [];
  const lockedOf = (key: MenuItemKey) => {
    const f = MENU_ITEM_FEATURE[key];
    return !!f && !!ctx.lockedFeatures?.includes(f);
  };
  // A loads-only company can't open Drivers & loads: its Loads list takes that place.
  const effective = { ...layout };
  if (effective.drivers_loads !== "off" && effective.loads === "off" && !contextHasPermission(ctx, "vehicles.read")) effective.loads = effective.drivers_loads;
  const zonesLocked = !!ctx.lockedFeatures?.includes("zones");
  // The Zones tab shows (open or with a lock) unless the plan hides it or the role can't see zones (tabGroup).
  const hasZones = !(zonesLocked && rules.zones === "hide") && contextHasPermission(zonesLocked ? unlocked : ctx, "geofences.read");
  for (const key of TOP_ORDER) {
    const place = effective[key];
    if (place === "off") continue;
    const rule = ITEMS[key];
    const feature = MENU_ITEM_FEATURE[key];
    const isLocked = lockedOf(key);
    if (isLocked && rules[feature!] === "hide") continue;
    if (rule.permission && !contextHasPermission(isLocked ? unlocked : ctx, rule.permission)) continue;
    // A locked item keeps its place with a lock (the menu looks the same after a trial ends).
    // Cameras follows the plan like everything else (Console → Plans): open on plans that include it.
    // No Zones tab for this company (a broker plan, or a role without zones): the item is just "Alerts".
    // Loads on its own item: Drivers & loads is just "Drivers" (Drivers · Miles), and /loads lights up Loads.
    const own = key === "drivers_loads" && effective.loads !== "off" ? { ...rule, label: "Drivers", match: ["/drivers"] } : rule;
    const item = toItem(key === "alerts" && !hasZones ? { ...own, label: "Alerts" } : own, isLocked);
    if (place === "more") (isLocked ? moreLocked : more).push(item);
    else main.push(item);
  }
  const settingsHref = settingsTabs(ctx)[0]!.href;
  const settings = toItem({ href: settingsHref, label: "Settings", icon: "settings", match: ["/settings"] }, false);
  if (layout.settings === "top") main.push(settings);
  else more.push(settings);

  const sections: NavSection[] = [{ items: main }];
  if (more.length || moreLocked.length) sections.push({ kind: "more", items: [...more, ...moreLocked] });
  if (ctx.isSuperAdmin) sections.push({ title: "Platform", items: [toItem(PLATFORM_LINK, false)] });
  return sections;
}

export function isActive(pathname: string, item: NavItem): boolean {
  if (item.exact) return pathname === item.href;
  if (item.not?.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return false;
  return [item.href, ...(item.match ?? [])].some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Pages inside one menu item, shown as tabs under the page header (see page-tabs.tsx). */
type TabRule = { href: string; label: string; permission?: Permission; feature?: Feature };
const TAB_GROUPS: Record<"fleet" | "drivers" | "alerts" | "reports", { title: string; icon: "truck" | "users" | "bell" | "reports"; tabs: TabRule[] }> = {
  fleet: {
    title: "Vehicles",
    icon: "truck",
    tabs: [
      { href: "/vehicles", label: "Vehicles", permission: "vehicles.read" },
      { href: "/devices", label: "GPS devices", permission: "devices.read", feature: "gps_trackers" },
      { href: "/maintenance", label: "Maintenance", permission: "maintenance.read", feature: "maintenance" },
      { href: "/maintenance/renewals", label: "Renewals", permission: "maintenance.read", feature: "maintenance" }
    ]
  },
  // Drivers and the loads of those drivers (RIO Fleet has no Loads item in the side menu).
  drivers: {
    title: "Drivers & loads",
    icon: "users",
    tabs: [
      { href: "/drivers", label: "Drivers", permission: "vehicles.read" },
      { href: "/drivers/loads", label: "Loads", permission: "loads.read", feature: "loads" },
      { href: "/drivers/miles", label: "Miles", permission: "loads.read", feature: "loads" }
    ]
  },
  alerts: {
    title: "Alerts & zones",
    icon: "bell",
    tabs: [
      { href: "/alerts", label: "Alerts", permission: "alerts.read", feature: "alerts" },
      { href: "/geofences", label: "Zones", permission: "geofences.read", feature: "zones" }
    ]
  },
  reports: {
    title: "Reports",
    icon: "reports",
    tabs: [
      { href: "/reports", label: "Reports", permission: "history.read", feature: "reports" },
      { href: "/reports/schedules", label: "Emailed reports", permission: "reports.manage", feature: "emailed_reports" }
    ]
  }
};

/** A tab group for this person: tabs their role allows; plan-locked ones with a lock, or left out when hidden. */
export function tabGroup(name: keyof typeof TAB_GROUPS | "settings", ctx: TenantContext, rules: Readonly<Record<Feature, FeatureRule>> = DEFAULT_FEATURE_RULES) {
  if (name === "settings") return { title: "Settings", icon: "settings" as const, tabs: settingsTabs(ctx) };
  const g = TAB_GROUPS[name];
  const unlocked: TenantContext = { ...ctx, lockedFeatures: [] };
  const tabs = g.tabs.flatMap(({ href, label, permission, feature }) => {
    const isLocked = !!feature && !!ctx.lockedFeatures?.includes(feature);
    if (isLocked && rules[feature!] === "hide") return [];
    if (permission && !contextHasPermission(isLocked ? unlocked : ctx, permission)) return [];
    return [{ href, label, ...(isLocked ? { locked: true } : {}) }];
  });
  return { title: g.title, icon: g.icon, tabs };
}
