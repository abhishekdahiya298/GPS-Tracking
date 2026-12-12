import type { OrgMapPrefs } from "@/lib/org-map-prefs";

export const iconSizes = ["Small", "Auto", "Large"] as const;
export type IconSize = (typeof iconSizes)[number];
export type MapDisplay = Pick<OrgMapPrefs, "cluster" | "labels" | "nearby" | "zones"> & {
  size: IconSize;
  follow: boolean;
};

export const displayKey = "rio.liveMap.display.v1";

/** Save explicit overrides only so an administrator can still update the other defaults. */
export function displayOverrides(value: unknown): Partial<MapDisplay> {
  const result: Partial<MapDisplay> = {};
  if (!value || typeof value !== "object") return result;
  for (const key of ["cluster", "labels", "nearby", "zones", "follow"] as const) {
    const v = (value as Record<string, unknown>)[key];
    if (typeof v === "boolean") result[key] = v;
  }
  const size = iconSizes.find(s => s === (value as Record<string, unknown>).size);
  if (size) result.size = size;
  return result;
}

/** Keep dense groups together through neighbourhood zoom. Street selections open above this range. */
export function fleetZoom(small: boolean) {
  return small
    ? { clusterMaxZoom: 8, clusterRadius: 48, icons: 0, names: 3 }
    : { clusterMaxZoom: 14, clusterRadius: 54, icons: 12, names: 14 };
}

export function sizeFactor(size: IconSize) {
  return size === "Small" ? 0.78 : size === "Large" ? 1.23 : 1;
}

/** Scale the selected model independently. A long trailer should not obscure the next intersection. */
export function vehiclePixels(size: IconSize, zoom: number, selected: boolean, length: number) {
  const street = Math.max(0, Math.min(1, (zoom - 10) / 6));
  const pixels = (selected ? 68 + 45 * street : 44 + 22 * street) * sizeFactor(size);
  return pixels / (5 + length * 0.48);
}
