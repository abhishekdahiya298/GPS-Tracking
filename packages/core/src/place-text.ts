import type { UnitSystem } from "./units.js";

/**
 * How a position reads on screen, the same on the website and in the app (bugs 16 and 21, 2026-12-10):
 * - distances to a town always in the company's units ("6 mi NE of …" for an imperial company,
 *   "10 km NE of …" for a metric one), never mixed by the country the truck is in;
 * - never raw coordinates for a customer: the street address, else the nearest town, else
 *   "Location received" (the screen shows how long ago next to it).
 */
export interface NearTown {
  name: string;
  /** State / province code: "ON", "MI". */
  region: string;
  country: string;
  /** Straight-line distance from the town's centre, km. */
  km: number;
  /** Compass direction from the town to the position: "N", "NE"… */
  dir: string;
  /** The position is inside the town. */
  inside: boolean;
}

export type DistanceUnit = "km" | "mi";

/** The company's distance unit for a unit system. */
export const distanceUnit = (system: UnitSystem): DistanceUnit => (system === "metric" ? "km" : "mi");

/** "London, ON" inside the town, "Near London, ON" within 2 units, else "8 km W of Woodstock, ON". */
export function townText(t: NearTown, unit: DistanceUnit): string {
  const place = `${t.name}, ${t.region}`;
  if (t.inside) return place;
  const n = Math.round(unit === "mi" ? t.km / 1.609344 : t.km);
  if (n < 2) return `Near ${place}`;
  return `${n} ${unit} ${t.dir} of ${place}`;
}

/** What a screen shows when a position has no street address and no town near it. */
export const NO_PLACE_TEXT = "Location received";

/** The place for a position: street address, else the nearest town, else "Location received". */
export function placeText(p: { address?: { label: string } | null; town?: NearTown | null; unit: DistanceUnit }): string {
  if (p.address?.label) return p.address.label;
  if (p.town) return townText(p.town, p.unit);
  return NO_PLACE_TEXT;
}
