import type { Permission } from "./rbac.js";

/**
 * What a plan can include, feature by feature, and the limits it sets. The platform console's
 * Plans matrix edits these per plan; each customer's terms are copied from the plan and can be
 * changed for that customer only.
 *
 * Plans store the features they do NOT include ("locked"), so a plan or customer from before
 * features existed (empty list) keeps everything, and limits left out mean "no limit".
 */
export const FEATURES = [
  "live_map",
  "cameras",
  "gps_trackers",
  "trip_history",
  "vehicles",
  "drivers",
  "maintenance",
  "loads",
  "load_paperwork",
  "invoicing",
  "carrier_requests",
  "broker_dashboard",
  "send_any_driver",
  "shipper_links",
  "loads_map",
  "alerts",
  "zones",
  "reports",
  "emailed_reports",
  "team",
  "mobile_app",
  "csv_export"
] as const;
export type Feature = (typeof FEATURES)[number];

export const FEATURE_GROUPS: readonly { title: string; features: readonly Feature[] }[] = [
  { title: "Tracking", features: ["live_map", "gps_trackers", "trip_history"] },
  { title: "Fleet", features: ["vehicles", "drivers", "maintenance"] },
  { title: "Loads · own drivers (carrier)", features: ["loads", "load_paperwork", "carrier_requests"] },
  { title: "Loads · any carrier (broker)", features: ["broker_dashboard", "loads_map", "send_any_driver", "shipper_links"] },
  { title: "Monitoring", features: ["alerts", "zones", "reports", "emailed_reports"] },
  { title: "Office", features: ["invoicing"] },
  { title: "Account", features: ["team", "mobile_app", "csv_export"] }
];

export const FEATURE_LABEL: Readonly<Record<Feature, string>> = {
  live_map: "Live map (driver's phone)",
  cameras: "Cameras (dash cams)",
  gps_trackers: "GPS hardware trackers",
  trip_history: "Trip history and replay",
  vehicles: "Vehicles",
  drivers: "Drivers",
  maintenance: "Maintenance and renewals",
  loads: "Loads to your drivers",
  load_paperwork: "Load paperwork (BOL, POD, photos)",
  invoicing: "Invoices to your customers",
  carrier_requests: "Accept loads from brokers",
  broker_dashboard: "Broker dashboard",
  send_any_driver: "Send loads to any driver's phone",
  shipper_links: "Shipper tracking links",
  loads_map: "Live loads map",
  alerts: "Alerts and notifications",
  zones: "Zones",
  reports: "Reports",
  emailed_reports: "Emailed reports",
  team: "Team members",
  mobile_app: "Mobile app",
  csv_export: "Export to CSV"
};

/** One line under the feature name on lock screens. */
/** Features that belong to one kind of company only (Plans v2): shown, listed and offered only there. */
const BROKER_ONLY: readonly Feature[] = ["loads_map", "broker_dashboard", "send_any_driver"];
const CARRIER_ONLY: readonly Feature[] = ["live_map", "cameras", "gps_trackers", "vehicles", "maintenance", "carrier_requests", "trip_history"];

/** Whether a feature means anything for a company with this side menu (full = both kinds). */
export function featureFitsMenu(feature: Feature, menu: PlanMenu): boolean {
  if (menu === "carrier") return !BROKER_ONLY.includes(feature);
  if (menu === "broker") return !CARRIER_ONLY.includes(feature);
  return true;
}

export const FEATURE_PITCH: Readonly<Record<Feature, string>> = {
  live_map: "See every truck on one map",
  cameras: "Dash cam video next to the map",
  gps_trackers: "No phone needed, trailers too",
  trip_history: "Replay any day, stop by stop",
  vehicles: "Trucks and trailers",
  drivers: "Who drives what",
  maintenance: "Services and renewals",
  loads: "Create, assign and follow loads for your own drivers",
  load_paperwork: "Drivers scan BOL and POD; you get one packet",
  invoicing: "Make an invoice from a load and track what is paid",
  carrier_requests: "Brokers send you loads; you pick the driver",
  broker_dashboard: "Every load and carrier at a glance",
  send_any_driver: "Look up any driver by phone and send the load",
  shipper_links: "Your customer follows the load live",
  loads_map: "All loads on one map",
  alerts: "Speeding, idling, arrivals, no signal",
  zones: "Yards, customers, borders",
  reports: "Mileage, stops, idling, trips",
  emailed_reports: "Reports in your inbox every week",
  team: "Dispatchers and managers",
  mobile_app: "See your trucks from your phone",
  csv_export: "Take your data to Excel"
};

/**
 * Permissions that only work when the feature is in the plan. Features that aren't listed here
 * (reports, trip history, loads map, CSV export, mobile app, shipper links) are checked by the
 * pages and APIs that offer them.
 */
export const FEATURE_PERMISSIONS: Readonly<Partial<Record<Feature, readonly Permission[]>>> = {
  live_map: ["locations.read"],
  gps_trackers: ["devices.read", "devices.assign", "devices.unassign", "devices.manage"],
  vehicles: ["vehicles.create", "vehicles.update", "vehicles.delete"],
  maintenance: ["maintenance.read", "maintenance.write"],
  loads: ["loads.read", "loads.write", "miles.manage"],
  invoicing: ["invoices.read", "invoices.write"],
  alerts: ["alerts.read", "alerts.write"],
  zones: ["geofences.read", "geofences.write"],
  emailed_reports: ["reports.manage"],
  team: ["users.manage"]
};

const PERMISSION_FEATURE = new Map<Permission, Feature>(
  (Object.entries(FEATURE_PERMISSIONS) as [Feature, readonly Permission[]][]).flatMap(([f, ps]) => ps.map((p) => [p, f] as const))
);

/** The feature a permission needs, or null when no feature gates it. */
export function featureOf(permission: Permission): Feature | null {
  return PERMISSION_FEATURE.get(permission) ?? null;
}

export const LIMITS = ["vehicles", "drivers", "members", "trackers", "loadsPerMonth", "historyDays"] as const;
export type LimitKey = (typeof LIMITS)[number];
/** A missing key means no limit. */
export type PlanLimits = Partial<Record<LimitKey, number>>;

export const LIMIT_LABEL: Readonly<Record<LimitKey, string>> = {
  vehicles: "Trucks and trailers",
  drivers: "Drivers",
  members: "Team members",
  trackers: "GPS trackers",
  loadsPerMonth: "Loads per month",
  historyDays: "History (days)"
};

/** "trucks", "drivers"… as used in "You've added 2 of 2 trucks". */
export const LIMIT_NOUN: Readonly<Record<LimitKey, string>> = {
  vehicles: "trucks and trailers",
  drivers: "drivers",
  members: "team members",
  trackers: "GPS trackers",
  loadsPerMonth: "loads this month",
  historyDays: "days of history"
};

/** What a customer sees for a feature that isn't in their plan. */
export type FeatureRule = "lock" | "hide";
export const DEFAULT_FEATURE_RULES: Readonly<Record<Feature, FeatureRule>> = Object.fromEntries(
  FEATURES.map((f) => [f, f === "shipper_links" || f === "loads_map" || f === "broker_dashboard" || f === "send_any_driver" ? "hide" : "lock"])
) as Record<Feature, FeatureRule>;

export function isFeature(v: unknown): v is Feature {
  return typeof v === "string" && (FEATURES as readonly string[]).includes(v);
}

/** Keeps only known features, sorted and without repeats. */
export function cleanFeatures(list: readonly unknown[] | null | undefined): Feature[] {
  return [...new Set((list ?? []).filter(isFeature))].sort() as Feature[];
}

/** Keeps only known limit keys with whole numbers ≥ 0. */
export function cleanLimits(raw: unknown): PlanLimits {
  const out: PlanLimits = {};
  if (!raw || typeof raw !== "object") return out;
  for (const k of LIMITS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[k] = Math.floor(v);
  }
  return out;
}

/** "2 of 2" style check: true when one more would go over the limit. */
export function atLimit(limits: PlanLimits, key: LimitKey, used: number): boolean {
  const max = limits[key];
  return max !== undefined && used >= max;
}

/**
 * The side menu a plan uses. carrier: Drivers & loads is one item, fleet pages grouped, no broker
 * pages. broker: load pages only (no vehicles, trackers or maintenance). full: both.
 */
export const PLAN_MENUS = ["full", "carrier", "broker"] as const;
export type PlanMenu = (typeof PLAN_MENUS)[number];
export const PLAN_MENU_LABEL: Readonly<Record<PlanMenu, string>> = { full: "Full (carrier + broker)", carrier: "Carrier", broker: "Broker" };

export function isPlanMenu(v: unknown): v is PlanMenu {
  return typeof v === "string" && (PLAN_MENUS as readonly string[]).includes(v);
}

/**
 * Loads has its own menu item (owner 2026-12-19, like brokers): the Drivers item then holds Drivers
 * and Miles only, and the old Drivers → Loads tab opens /loads. Off = loads stay a tab of Drivers.
 */
export function loadsOwnMenu(layout: Pick<MenuLayout, "loads">): boolean {
  return layout.loads !== "off";
}

/** The menu stored on a plan; plans from before menus keep their old "Loads in the side menu" choice. */
export function planMenuOf(options: { menu?: unknown; loadsInMenu?: unknown } | null | undefined): PlanMenu {
  if (isPlanMenu(options?.menu)) return options.menu;
  return options?.loadsInMenu === false ? "carrier" : "full";
}

/**
 * The side menu, item by item (C18 / C23). Dashboard is always first; every other item is set
 * per plan in the Plans matrix: on the menu ("top"), in the More pop-out ("more") or not shown
 * ("off"). An item whose feature isn't in the plan sits in More with a lock (or is left out when
 * the platform hides that feature); it is never on top. GPS devices and Maintenance are tabs
 * inside Vehicles, Zones a tab inside Alerts & zones, so they are not menu items.
 */
export const MENU_ITEMS = ["live_map", "cameras", "loads_map", "drivers_loads", "loads", "invoices", "vehicles", "trip_history", "alerts", "reports", "settings"] as const;
export type MenuItemKey = (typeof MENU_ITEMS)[number];
export const MENU_PLACES = ["top", "more", "off"] as const;
export type MenuPlace = (typeof MENU_PLACES)[number];
export type MenuLayout = Record<MenuItemKey, MenuPlace>;

export const MENU_ITEM_LABEL: Readonly<Record<MenuItemKey, string>> = {
  live_map: "Live map",
  cameras: "Cameras",
  loads_map: "Live loads map",
  drivers_loads: "Drivers & loads",
  loads: "Loads",
  invoices: "Invoices",
  vehicles: "Vehicles",
  trip_history: "Trip history",
  alerts: "Alerts & zones",
  reports: "Reports",
  settings: "Settings"
};

/** What each item holds, shown under it in the matrix. */
export const MENU_ITEM_NOTE: Readonly<Record<MenuItemKey, string>> = {
  live_map: "Trucks and drivers",
  cameras: "Dash cams on your trucks",
  loads_map: "Every load moving",
  drivers_loads: "Drivers · Miles (and Loads when Loads is off)",
  loads: "Its own Loads page",
  invoices: "Invoices to your customers",
  vehicles: "Vehicles · GPS devices · Maintenance",
  trip_history: "Replay any day",
  alerts: "Alerts · Zones",
  reports: "Reports · Emailed",
  settings: "Company · Team · Plan · Account"
};

/** The plan feature behind an item; the item is locked when the plan doesn't have it. */
export const MENU_ITEM_FEATURE: Readonly<Partial<Record<MenuItemKey, Feature>>> = {
  live_map: "live_map",
  cameras: "cameras",
  loads_map: "loads_map",
  loads: "loads",
  invoices: "invoicing",
  vehicles: "vehicles",
  trip_history: "trip_history",
  alerts: "alerts",
  reports: "reports"
};

/** Items that can't be turned off (customers always reach their settings). */
export const MENU_ITEM_ALWAYS: readonly MenuItemKey[] = ["settings"];

/** The starting layout for each menu style; the matrix changes it per plan. */
export const DEFAULT_MENU_LAYOUT: Readonly<Record<PlanMenu, MenuLayout>> = {
  carrier: { live_map: "top", cameras: "top", loads_map: "off", drivers_loads: "top", loads: "top", invoices: "more", vehicles: "top", trip_history: "top", alerts: "top", reports: "more", settings: "more" },
  broker: { live_map: "off", cameras: "off", loads_map: "top", drivers_loads: "off", loads: "top", invoices: "more", vehicles: "more", trip_history: "off", alerts: "top", reports: "more", settings: "more" },
  full: { live_map: "top", cameras: "top", loads_map: "top", drivers_loads: "top", loads: "top", invoices: "more", vehicles: "top", trip_history: "top", alerts: "top", reports: "more", settings: "more" }
};

function isMenuPlace(v: unknown): v is MenuPlace {
  return typeof v === "string" && (MENU_PLACES as readonly string[]).includes(v);
}

/** Keeps only known items and places (settings is never "off"). */
export function cleanMenuLayout(raw: unknown): Partial<MenuLayout> {
  const out: Partial<MenuLayout> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const k of MENU_ITEMS) {
    const v = (raw as Record<string, unknown>)[k];
    if (isMenuPlace(v)) out[k] = MENU_ITEM_ALWAYS.includes(k) && v === "off" ? "more" : v;
  }
  return out;
}

/** A plan's layout: its own choices over the defaults of its menu style. */
export function menuLayoutOf(options: { menu?: unknown; loadsInMenu?: unknown; menuLayout?: unknown } | null | undefined): MenuLayout {
  return { ...DEFAULT_MENU_LAYOUT[planMenuOf(options)], ...cleanMenuLayout(options?.menuLayout) };
}

/** The parts of a plan that decide whether another plan is "higher" (more open, bigger limits). */
export interface PlanReach {
  lockedFeatures: readonly Feature[];
  limits: PlanLimits;
  menu: PlanMenu;
}

/**
 * True when `candidate` gives this company more than `current` and takes nothing away: every
 * feature open today (that means anything for both plans' menus) stays open, no limit gets
 * smaller, and at least one locked feature opens or one limit grows. Used to hide "Upgrade" on
 * the top plan (RIO Complete), where there is nothing higher to move to.
 */
export function isHigherPlan(candidate: PlanReach, current: PlanReach): boolean {
  // Only features that mean something on both sides: a carrier plan offered to a company on the
  // full menu isn't "lower" just because it hides the broker pages that company never used.
  const relevant = (f: Feature) => featureFitsMenu(f, current.menu) && featureFitsMenu(f, candidate.menu);
  const curLocked = new Set(current.lockedFeatures.filter(relevant));
  const candLocked = new Set(candidate.lockedFeatures.filter(relevant));
  for (const f of candLocked) if (!curLocked.has(f)) return false;
  let better = [...curLocked].some((f) => !candLocked.has(f));
  // A plan for a narrower kind of company (a broker plan for a full-menu company) only counts as
  // higher when it opens something locked today, never just for a bigger limit.
  const covers = candidate.menu === "full" || candidate.menu === current.menu;
  for (const k of LIMITS) {
    const cur = current.limits[k];
    const cand = candidate.limits[k];
    if (cand !== undefined && (cur === undefined || cand < cur)) return false;
    if (covers && cur !== undefined && (cand === undefined || cand > cur)) better = true;
  }
  return better;
}
