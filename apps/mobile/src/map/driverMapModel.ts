/**
 * Drivers on the live map (canvas N12): the Map tab shows vehicles or drivers, never both mixed.
 * In Drivers the pins, the rail and the card are about people: where each driver is (their truck's
 * tracker while it reports, otherwise their phone), how they are doing, and their load.
 *
 * Pure: no React Native, unit-tested in driverMapModel.test.ts.
 */
import type { ChipTone } from "../components/chipMeaning";
import { driverState, type DriverItem } from "../loads/model";

export type MapMode = "vehicles" | "drivers";

export interface DriverPin {
  id: string;
  name: string;
  /** Under the pin and on the rail: the first name. */
  first: string;
  truck?: string;
  lat: number;
  lng: number;
  /** driving, stopped, no_signal, location_off, signed_out, no_app, pending. */
  key: string;
  tone: ChipTone;
  /** "Driving · 74 km/h", "Stopped · 20 min". */
  label: string;
  photoVersion: number | null;
}

/** "Harjit Singh" → "Harjit"; one word stays as it is. */
export function firstName(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return first || name.trim();
}

const usable = (lat: unknown, lng: unknown): boolean => typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

/** One pin per driver with a known position. Drivers who never reported have no pin (they are still in the list). */
export function driverPins(drivers: readonly DriverItem[], now: number, fmtSpeed?: (kph: number) => string): DriverPin[] {
  const out: DriverPin[] = [];
  for (const d of drivers) {
    if (!d.where || !usable(d.where.latitude, d.where.longitude)) continue;
    const st = driverState(d, now, fmtSpeed);
    out.push({ id: d.id, name: d.name, first: firstName(d.name), truck: d.vehicle?.name || undefined, lat: d.where.latitude, lng: d.where.longitude, key: st.key, tone: st.tone, label: st.label, photoVersion: d.photoVersion ?? null });
  }
  return out;
}

const RANK: Record<string, number> = { driving: 0, stopped: 1, location_off: 2, no_signal: 3, signed_out: 4, pending: 5, no_app: 6 };

/** The rail's order: who is driving first, then stopped, then the ones the company cannot see; A–Z inside each. */
export function railDrivers<T extends { name: string }>(drivers: readonly T[], keyOf: (d: T) => string): T[] {
  return [...drivers].sort((a, b) => (RANK[keyOf(a)] ?? 9) - (RANK[keyOf(b)] ?? 9) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** [west, south, east, north] around the pins, never thinner than `minSpanDeg` (one driver is not a zero-size box). */
export function pinBounds(pins: readonly Pick<DriverPin, "lat" | "lng">[], minSpanDeg = 0.02): [number, number, number, number] | null {
  if (pins.length === 0) return null;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of pins) {
    w = Math.min(w, p.lng);
    e = Math.max(e, p.lng);
    s = Math.min(s, p.lat);
    n = Math.max(n, p.lat);
  }
  const padLng = Math.max(0, (minSpanDeg - (e - w)) / 2);
  const padLat = Math.max(0, (minSpanDeg - (n - s)) / 2);
  return [w - padLng, s - padLat, e + padLng, n + padLat];
}

/** A point of the world in screen points at a zoom level (Web Mercator, 256-point tiles). */
function worldPoint(lat: number, lng: number, zoom: number): [number, number] {
  const scale = 256 * 2 ** zoom;
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return [((lng + 180) / 360) * scale, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale];
}

export interface PinGroup {
  key: string;
  lat: number;
  lng: number;
  count: number;
  /** [west, south, east, north] around its drivers: where the map goes when the circle is tapped. */
  bounds: [number, number, number, number];
}

/**
 * Pins that would sit on top of each other at this zoom become one numbered circle (tap it to
 * zoom in until they separate). The chosen driver always keeps their own pin.
 * `reachPt` is about the width of one pin with its name tag: closer than that, two pins overlap.
 */
export function clusterPins<T extends Pick<DriverPin, "id" | "lat" | "lng">>(pins: readonly T[], zoom: number | null, selectedId: string | null, reachPt = 48): { singles: T[]; groups: PinGroup[] } {
  if (zoom == null || !Number.isFinite(zoom) || pins.length < 2) return { singles: [...pins], groups: [] };
  const singles: T[] = [];
  const heaps: { x: number; y: number; items: T[] }[] = [];
  for (const p of pins) {
    if (p.id === selectedId) {
      singles.push(p);
      continue;
    }
    const [x, y] = worldPoint(p.lat, p.lng, zoom);
    // Join the first heap within reach (measured from its middle), else start one.
    const near = heaps.find((h) => Math.hypot(h.x - x, h.y - y) < reachPt);
    if (near) {
      near.items.push(p);
      near.x += (x - near.x) / near.items.length;
      near.y += (y - near.y) / near.items.length;
    } else heaps.push({ x, y, items: [p] });
  }
  const groups: PinGroup[] = [];
  for (const h of heaps) {
    if (h.items.length === 1) singles.push(h.items[0]!);
    else groups.push({ key: `g${h.items.map((p) => p.id).sort().join("+")}`, lat: h.items.reduce((t, p) => t + p.lat, 0) / h.items.length, lng: h.items.reduce((t, p) => t + p.lng, 0) / h.items.length, count: h.items.length, bounds: pinBounds(h.items, 0.01)! });
  }
  return { singles, groups };
}

/** "32 drivers" / "1 driver". */
export const driversTitle = (n: number): string => (n === 1 ? "1 driver" : `${n} drivers`);

/**
 * The driver who is in a vehicle (the vehicle card's Driver, Call and Load rows): matched by the
 * vehicle's tracker. Null when nobody is assigned or the drivers have not loaded.
 */
export function driverOfDevice<T extends Pick<DriverItem, "vehicle">>(drivers: readonly T[] | null | undefined, deviceId: string | null | undefined): T | null {
  if (!drivers || !deviceId) return null;
  return drivers.find((d) => d.vehicle?.deviceId === deviceId) ?? null;
}

/** "PO-4460 · Brampton → Buffalo" for the card's Load row. */
export function loadRowText(reference: string, route: string | null): string {
  return route ? `${reference} · ${route}` : reference;
}
