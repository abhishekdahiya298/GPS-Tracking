import { contextHasPermission, DEFAULT_FEATURE_RULES, type Feature, type FeatureRule, type Permission, type PlanMenu, type TenantContext } from "@rio-gps/core";

/**
 * Single source of truth for the application menu. Items are filtered on the
 * server with the same permission checks the pages and APIs enforce: hiding a
 * link is a convenience, never the security boundary.
 */
export type NavIcon = "dashboard" | "map" | "truck" | "package" | "cpu" | "zones" | "bell" | "reports" | "wrench" | "users" | "building" | "settings" | "inbox" | "activity" | "shield" | "user" | "sim" | "receipt" | "home" | "target" | "layers" | "smartphone" | "driver" | "history";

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
}
export interface NavSection {
  title?: string;
  items: NavItem[];
}

type Rule = NavItem & { permission?: Permission; superAdminOnly?: boolean; feature?: Feature };

// The pieces every menu is built from (C18 / A33B).
const DASHBOARD: Rule = { href: "/dashboard", label: "Dashboard", icon: "home" };
const LIVE_MAP: Rule = { href: "/map", label: "Live map", icon: "map", permission: "locations.read", feature: "live_map" };
const LOADS_MAP: Rule = { href: "/loads/map", label: "Live loads map", icon: "target", permission: "loads.read", feature: "loads_map" };
/** Carrier and full plans: drivers and their loads are one page (Drivers | Loads). */
const DRIVERS_LOADS: Rule = { href: "/drivers", label: "Drivers & loads", icon: "driver", permission: "vehicles.read", match: ["/loads"], not: ["/loads/map"] };
/** Broker plans: loads are the main list. */
const LOADS: Rule = { href: "/loads", label: "Loads", icon: "package", permission: "loads.read", feature: "loads", not: ["/loads/map"] };
const FLEET = {
  title: "Fleet",
  items: [
    { href: "/vehicles", label: "Vehicles", icon: "truck", permission: "vehicles.read" },
    { href: "/devices", label: "GPS devices", icon: "cpu", permission: "devices.read", feature: "gps_trackers" },
    { href: "/maintenance", label: "Maintenance", icon: "wrench", permission: "maintenance.read", feature: "maintenance" }
  ] as Rule[]
};
const ALERTS: Rule = { href: "/alerts", label: "Alerts & zones", icon: "bell", permission: "alerts.read", match: ["/geofences", "/zones"], feature: "alerts" };
const REPORTS: Rule = { href: "/reports", label: "Reports", icon: "reports", permission: "history.read", feature: "reports" };
/** A12: every trip and stop of one vehicle, with replay. */
const TRIPS: Rule = { href: "/trips", label: "Trip history", icon: "history", permission: "history.read", feature: "trip_history" };

const MENUS: Record<PlanMenu, { title?: string; items: Rule[] }[]> = {
  full: [{ items: [DASHBOARD, LIVE_MAP, LOADS_MAP, DRIVERS_LOADS] }, FLEET, { title: "Alerts & reports", items: [ALERTS, TRIPS, REPORTS] }],
  carrier: [{ items: [DASHBOARD, LIVE_MAP, DRIVERS_LOADS] }, FLEET, { title: "Alerts & reports", items: [ALERTS, TRIPS, REPORTS] }],
  broker: [{ items: [DASHBOARD, LOADS_MAP, LOADS] }, { title: "Alerts & reports", items: [ALERTS, REPORTS] }]
};

/** Team, Plan & billing and My account are tabs inside Settings: one menu item, first page the person may open. */
const SETTINGS_TABS: { href: string; label: string; permission?: Permission }[] = [
  { href: "/settings/organization", label: "Company", permission: "organization.manage" },
  { href: "/settings/team", label: "Team", permission: "users.read" },
  { href: "/settings/plan", label: "Plan & billing", permission: "billing.read" },
  { href: "/settings/account", label: "My account" }
];

export function settingsTabs(ctx: TenantContext): { href: string; label: string }[] {
  return SETTINGS_TABS.filter((t) => !t.permission || contextHasPermission(ctx, t.permission)).map(({ href, label }) => ({ href, label }));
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
      { href: "/admin/plans", label: "Plans", icon: "layers" },
      { href: "/admin/signup", label: "Sign-up & upgrades", icon: "user" }
    ]
  },
  {
    title: "Platform",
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
 * The menu for this person. The plan picks the menu (full / carrier / broker); an item whose
 * feature isn't in the plan is shown with a lock (it opens the lock page) or left out, as the
 * platform chose for that feature; the role still has to allow it either way.
 */
export function buildNav(ctx: TenantContext, rules: Readonly<Record<Feature, FeatureRule>> = DEFAULT_FEATURE_RULES, opts: { menu?: PlanMenu } = {}): NavSection[] {
  const menu = MENUS[opts.menu ?? "full"];
  const settingsHref = settingsTabs(ctx)[0]!.href;
  const settings: Rule = { href: settingsHref, label: "Settings", icon: "settings", match: ["/settings"] };
  const sections = [...menu, { items: [settings] }, ...(ctx.isSuperAdmin ? [{ title: "Platform", items: [PLATFORM_LINK] }] : [])];
  const unlocked: TenantContext = { ...ctx, lockedFeatures: [] };
  return sections
    .map((s) => ({
      title: s.title,
      items: s.items.flatMap(({ href, label, icon, match, exact, not, permission, superAdminOnly, feature }) => {
        if (superAdminOnly && !ctx.isSuperAdmin) return [];
        const isLocked = !!feature && !!ctx.lockedFeatures?.includes(feature);
        if (isLocked && rules[feature!] === "hide") return [];
        if (permission && !contextHasPermission(isLocked ? unlocked : ctx, permission)) return [];
        return [{ href, label, icon, ...(match ? { match } : {}), ...(exact ? { exact } : {}), ...(not ? { not } : {}), ...(isLocked ? { locked: true } : {}) }];
      })
    }))
    .filter((s) => s.items.length > 0);
}

export function isActive(pathname: string, item: NavItem): boolean {
  if (item.exact) return pathname === item.href;
  if (item.not?.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return false;
  return [item.href, ...(item.match ?? [])].some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
