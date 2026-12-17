import { loadDistance, type LoadStatus } from "./loads.js";

/**
 * Driver miles (owner, 2026-12-17). Map distance only, never GPS:
 * - Loaded miles: each load's own length, pickup → stops → delivery (the road route when a
 *   routing service gave one, else the straight line × ROAD_FACTOR, marked "about").
 * - Empty miles: from the delivery of one load to the pickup of the same driver's next load.
 * - Team loads count full miles for each driver.
 * - Loads that never ran (sent and not accepted, cancelled, declined) count nothing, and the
 *   empty leg goes from the last load that did run.
 * Pure, so web and the phone app show the same numbers.
 */

export interface MilesPoint {
  latitude: number;
  longitude: number;
}

export interface MilesLoad {
  id: string;
  reference: string;
  status: LoadStatus;
  pickup: MilesPoint;
  delivery: MilesPoint;
  /** Stops between pickup and delivery, in order. */
  middle?: readonly MilesPoint[];
  routeDistanceM?: number | null;
  /** When the load starts: pickup appointment, else accepted, else made (ISO). Orders the loads. */
  startAt: string;
}

export interface MilesLeg {
  kind: "loaded" | "empty";
  /** The load this leg belongs to (an empty leg belongs to the load it drives to). */
  loadId: string;
  reference: string;
  /** Empty leg only: the load it starts from. */
  fromReference?: string;
  meters: number;
  /** True when it's straight line × ROAD_FACTOR, not a road route. */
  estimated: boolean;
  at: string;
}

export interface DriverMiles {
  loadedM: number;
  emptyM: number;
  totalM: number;
  loads: number;
  /** Empty share of all miles, 0–100 (0 with no miles). */
  emptyPct: number;
  /** True when any leg is an estimate ("about"). */
  estimated: boolean;
  legs: MilesLeg[];
}

/** Loads that ran (or are running): they count miles. */
export const MILES_STATUSES: readonly LoadStatus[] = ["tracking", "at_pickup", "in_transit", "at_delivery", "delivered"];

export function countsMiles(status: LoadStatus): boolean {
  return MILES_STATUSES.includes(status);
}

/**
 * One driver's miles for loads starting in [from, to). Pass the driver's loads from before `from`
 * too: the first empty leg in the range starts at the delivery of the last load before it.
 */
export function driverMiles(loads: readonly MilesLoad[], range: { from: string; to: string }): DriverMiles {
  const from = Date.parse(range.from);
  const to = Date.parse(range.to);
  const ran = loads
    .filter((l) => countsMiles(l.status))
    .slice()
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt) || a.id.localeCompare(b.id));
  const legs: MilesLeg[] = [];
  let loadedM = 0;
  let emptyM = 0;
  let count = 0;
  let estimated = false;
  for (let i = 0; i < ran.length; i++) {
    const l = ran[i]!;
    const at = Date.parse(l.startAt);
    if (!(at >= from && at < to)) continue;
    const prev = ran[i - 1];
    if (prev) {
      const e = loadDistance(null, prev.delivery, l.pickup);
      legs.push({ kind: "empty", loadId: l.id, reference: l.reference, fromReference: prev.reference, meters: e.meters, estimated: e.estimated, at: l.startAt });
      emptyM += e.meters;
      estimated ||= e.estimated;
    }
    const d = loadDistance(l.routeDistanceM, l.pickup, l.delivery, l.middle ?? []);
    legs.push({ kind: "loaded", loadId: l.id, reference: l.reference, meters: d.meters, estimated: d.estimated, at: l.startAt });
    loadedM += d.meters;
    estimated ||= d.estimated;
    count++;
  }
  const totalM = loadedM + emptyM;
  return { loadedM, emptyM, totalM, loads: count, emptyPct: totalM > 0 ? Math.round((emptyM / totalM) * 100) : 0, estimated, legs };
}

/** Whole miles or km for a distance in metres. */
export function milesValue(meters: number, system: "imperial" | "metric"): number {
  return Math.round(system === "imperial" ? meters / 1609.344 : meters / 1000);
}
