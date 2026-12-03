/**
 * Map and address services RIO pays for (or might): what each counted item is, the provider's
 * free monthly allowance and the price after it. Used to estimate RIO's bill and to charge
 * customers for add-ons later. Pure, no I/O.
 *
 * Prices are the provider's first paid tier in USD per 1,000, checked 3 Dec 2026:
 * - Google Maps Platform pricing page (global): Dynamic Maps $7.00 after 10,000; Map Tiles 2D
 *   $0.60 after 100,000; Geocoding $5.00 after 10,000; Place Details Essentials $5.00 after
 *   10,000; Autocomplete session usage free (a search that ends in a pick); Compute Routes $5.00.
 * - HERE Base plan: Routing Truck free up to 5,000 a month, then €2.20 (≈ $2.40) per 1,000.
 * - Geoapify free plan: 3,000 credits a day (1 credit per call here), then a monthly plan.
 * - OpenStreetMap (Nominatim, Photon), OpenFreeMap tiles, Apple Maps and the Google Maps SDK in
 *   the phone app: free.
 * Provider prices change: the console shows these as estimates; the provider's bill is the truth.
 */

export const MAP_PROVIDERS = ["google", "here", "geoapify", "osm", "maptiler"] as const;
export type MapProvider = (typeof MAP_PROVIDERS)[number];

export const MAP_ITEMS = [
  "web_map_load",
  "map_tiles",
  "place_search",
  "place_details",
  "address_search",
  "reverse_address",
  "road_distance",
  "truck_route"
] as const;
export type MapItem = (typeof MAP_ITEMS)[number];

export const MAP_ITEM_LABEL: Record<MapItem, string> = {
  web_map_load: "Web map opened",
  map_tiles: "Map tiles",
  place_search: "Place search (typing)",
  place_details: "Place picked",
  address_search: "Address search",
  reverse_address: "Vehicle address",
  road_distance: "Road distance",
  truck_route: "Truck route"
};

export const MAP_PROVIDER_LABEL: Record<MapProvider, string> = { google: "Google", here: "HERE", geoapify: "Geoapify", osm: "OpenStreetMap", maptiler: "MapTiler" };

export interface MapPrice {
  /** Free each calendar month across the whole platform (provider allowance). */
  freePerMonth: number;
  /** Or free each day (Geoapify). */
  freePerDay?: number;
  /** USD cents per 1,000 after the free allowance; 0 = free or a flat plan. */
  centsPer1000: number;
}

const FREE: MapPrice = { freePerMonth: Number.POSITIVE_INFINITY, centsPer1000: 0 };

/** Price of one provider + item. Unknown pairs are treated as free. */
export function mapPrice(provider: MapProvider, item: MapItem): MapPrice {
  switch (provider) {
    case "google":
      switch (item) {
        case "web_map_load":
          return { freePerMonth: 10_000, centsPer1000: 700 };
        case "map_tiles":
          return { freePerMonth: 100_000, centsPer1000: 60 };
        case "place_details":
        case "reverse_address":
        case "address_search":
        case "road_distance":
          return { freePerMonth: 10_000, centsPer1000: 500 };
        case "place_search":
          return FREE; // Autocomplete in a session that ends in a pick is free.
        default:
          return FREE;
      }
    case "here":
      return item === "truck_route" ? { freePerMonth: 5_000, centsPer1000: 240 } : FREE;
    case "geoapify":
      return { freePerMonth: Number.POSITIVE_INFINITY, freePerDay: 3_000, centsPer1000: 0 };
    default:
      return FREE;
  }
}

export interface UsageTotal {
  provider: MapProvider;
  item: MapItem;
  count: number;
}

export interface CostLine extends UsageTotal {
  free: number;
  billable: number;
  cents: number;
}

/**
 * RIO's estimated provider bill for one month of platform-wide totals: what's over each free
 * allowance, at the provider's price. Daily allowances (Geoapify) are shown as free here (the
 * plan is flat; going over shows as "busy" lookups, not a bill).
 */
export function estimateMonthCost(totals: UsageTotal[]): CostLine[] {
  return totals.map((t) => {
    const p = mapPrice(t.provider, t.item);
    const free = Math.min(t.count, p.freePerMonth);
    const billable = Math.max(0, t.count - p.freePerMonth);
    return { ...t, free, billable, cents: Math.round((billable * p.centsPer1000) / 1000) };
  });
}

/**
 * One company's share of a month's provider bill: each item's cost split by how much of that
 * item the company used. Zero when the platform stayed inside the free allowance.
 */
export function shareOfCost(orgTotals: UsageTotal[], platformLines: CostLine[]): number {
  let cents = 0;
  for (const t of orgTotals) {
    const line = platformLines.find((l) => l.provider === t.provider && l.item === t.item);
    if (!line || !line.count || !line.cents) continue;
    cents += (line.cents * t.count) / line.count;
  }
  return Math.round(cents);
}

export function isMapProvider(v: unknown): v is MapProvider {
  return typeof v === "string" && (MAP_PROVIDERS as readonly string[]).includes(v);
}
export function isMapItem(v: unknown): v is MapItem {
  return typeof v === "string" && (MAP_ITEMS as readonly string[]).includes(v);
}
