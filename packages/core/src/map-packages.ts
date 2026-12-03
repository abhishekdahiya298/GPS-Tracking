/**
 * Map packages and add-ons per company (Console → Customers → Maps). Pure, no I/O.
 *
 * - Standard (everyone, free): OpenFreeMap on the web, Apple Maps / Google Maps SDK on phones,
 *   open-data address search (OpenStreetMap, Geoapify) and the company's saved places.
 * - Google: Google map tiles on the web, Google Maps on both phones and Google place search.
 *   Google's terms keep Google results on Google maps, so it is all or nothing.
 * - Truck routing (add-on): truck-safe routes from HERE. "inherit" follows the platform switch
 *   (on for everyone while it's free; "selected" = only companies switched on).
 */
import type { MapItem, MapProvider } from "./map-usage";

export const MAP_PACKAGES = ["standard", "google"] as const;
export type MapPackage = (typeof MAP_PACKAGES)[number];
export const ADDON_CHOICES = ["inherit", "on", "off"] as const;
export type AddonChoice = (typeof ADDON_CHOICES)[number];
export const TRUCK_ROUTING_PLATFORM = ["all", "selected", "off"] as const;
export type TruckRoutingPlatform = (typeof TRUCK_ROUTING_PLATFORM)[number];

export type CapKey = `${MapProvider}.${MapItem}`;

export interface OrgMapSettings {
  mapPackage: MapPackage;
  truckRouting: AddonChoice;
  /** YYYY-MM-DD: add-ons are free until this day (inclusive). */
  freeUntil: string | null;
  monthlyCaps: Partial<Record<CapKey, number>>;
  /** Cents RIO charges: a flat monthly fee per add-on and/or a price per 1,000 uses. */
  prices: { truckRoutingMonthly?: number; googleMonthly?: number } & Partial<Record<CapKey, number>>;
}

export const DEFAULT_ORG_MAP_SETTINGS: OrgMapSettings = { mapPackage: "standard", truckRouting: "inherit", freeUntil: null, monthlyCaps: {}, prices: {} };

export interface PlatformMapSwitches {
  truckRouting: TruckRoutingPlatform;
  /** Server keys present. */
  hereKey: boolean;
  googleKey: boolean;
}

export interface MapAccess {
  mapPackage: MapPackage;
  /** Google package and the server has a Google key. */
  google: boolean;
  truckRouting: boolean;
  /** Why truck routing is off, for the screen ("not set up", "not in your plan"). */
  truckRoutingReason: "ok" | "no_key" | "off";
}

/** What a company can use right now. */
export function mapAccess(platform: PlatformMapSwitches, org: OrgMapSettings | null | undefined): MapAccess {
  const o = org ?? DEFAULT_ORG_MAP_SETTINGS;
  const wanted = o.truckRouting === "on" || (o.truckRouting === "inherit" && platform.truckRouting === "all");
  const truckRoutingReason = !wanted || platform.truckRouting === "off" ? "off" : platform.hereKey ? "ok" : "no_key";
  return { mapPackage: o.mapPackage, google: o.mapPackage === "google" && platform.googleKey, truckRouting: truckRoutingReason === "ok", truckRoutingReason };
}

const CAP_RE = /^(google|here|geoapify|osm|maptiler)\.[a-z_]+$/;

/** A stored row (JSON from the database or a form) as safe settings. */
export function orgMapSettingsOf(raw: unknown): OrgMapSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
  const record = (v: unknown, keyOk: (k: string) => boolean) => {
    const out: Record<string, number> = {};
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (keyOk(k) && num(x) !== undefined) out[k] = num(x)!;
    return out;
  };
  const freeUntil = typeof r.freeUntil === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.freeUntil) ? r.freeUntil : null;
  return {
    mapPackage: (MAP_PACKAGES as readonly unknown[]).includes(r.mapPackage) ? (r.mapPackage as MapPackage) : "standard",
    truckRouting: (ADDON_CHOICES as readonly unknown[]).includes(r.truckRouting) ? (r.truckRouting as AddonChoice) : "inherit",
    freeUntil,
    monthlyCaps: record(r.monthlyCaps, (k) => CAP_RE.test(k)),
    prices: record(r.prices, (k) => k === "truckRoutingMonthly" || k === "googleMonthly" || CAP_RE.test(k))
  };
}

/** Over the company's monthly cap for this item? (No cap = never.) */
export function overCap(settings: OrgMapSettings, provider: MapProvider, item: MapItem, usedThisMonth: number): boolean {
  const cap = settings.monthlyCaps[`${provider}.${item}`];
  return cap !== undefined && usedThisMonth >= cap;
}

/** Whether add-ons are still free on `day` (YYYY-MM-DD). No date = free (nothing to charge yet). */
export function addonsFree(settings: OrgMapSettings, day: string): boolean {
  return !settings.freeUntil || day <= settings.freeUntil;
}

export interface AddonCharge {
  label: string;
  cents: number;
}

/**
 * What RIO charges a company for a month of map add-ons: flat monthly fees for the add-ons it has,
 * plus per-1,000 prices on its usage. Nothing while the add-ons are free (freeUntil covers the
 * month's last day).
 */
export function addonCharges(settings: OrgMapSettings, access: MapAccess, usage: { provider: MapProvider; item: MapItem; count: number }[], monthLastDay: string): AddonCharge[] {
  if (addonsFree(settings, monthLastDay) && settings.freeUntil) return [];
  if (!settings.freeUntil && !Object.keys(settings.prices).length) return [];
  const out: AddonCharge[] = [];
  if (access.truckRouting && settings.prices.truckRoutingMonthly) out.push({ label: "Truck routing (monthly)", cents: settings.prices.truckRoutingMonthly });
  if (access.google && settings.prices.googleMonthly) out.push({ label: "Google maps package (monthly)", cents: settings.prices.googleMonthly });
  for (const u of usage) {
    const per1000 = settings.prices[`${u.provider}.${u.item}`];
    if (!per1000 || !u.count) continue;
    out.push({ label: `${u.provider}.${u.item} × ${u.count.toLocaleString("en-US")}`, cents: Math.round((u.count * per1000) / 1000) });
  }
  return out;
}
