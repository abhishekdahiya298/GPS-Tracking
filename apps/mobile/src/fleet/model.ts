import { stopTime } from "@rio-gps/core/stop-time";
import { isFixStale, maxFixAgeFor } from "@rio-gps/core/freshness";
import { countFleet, trackerLiveState } from "@rio-gps/core/vehicle-status";
import { NO_PLACE_TEXT } from "@rio-gps/core/place-text";

/**
 * Fleet data as the server sends it (GET /api/v1/locations/current) and the pure logic the
 * screens share: status, search, filters, sorting and wording. No React Native imports.
 *
 * fleetState and its colours are a copy of the web app's src/lib/fleet-status.ts so both
 * apps always agree on what "Moving", "Idling", "Stopped" and "Offline" mean.
 */
export interface LocationPoint {
  latitude: number;
  longitude: number;
  speedKph: number | null;
  headingDeg: number | null;
  altitudeM: number | null;
  ignition: boolean | null;
  motion: boolean | null;
  recordedAt: string;
  receivedAt: string;
}

export interface FleetDevice {
  deviceId: string;
  model: string | null;
  name: string | null;
  deviceStatus: string;
  /** driverName: who drives it now (older servers leave it out). */
  vehicle: { id: string; name: string; licensePlate: string | null; type: string; driverName?: string | null } | null;
  connectivity: "online" | "offline" | "never_seen";
  lastSeenAt: string | null;
  location: LocationPoint | null;
  /** The truck's voltage at the tracker (older servers leave it out). */
  powerV?: number | null;
  /** "tracker" or "phone" (a driver's phone in the driver app). Older servers leave it out: a tracker. */
  kind?: string | null;
}

/** A GPS tracker, not a driver's phone: only these count as vehicles (the website's rule, core countFleet). */
export const isTracker = (d: Pick<FleetDevice, "kind">): boolean => d.kind !== "phone";

export interface CurrentLocationsResponse {
  generatedAt: string;
  offlineThresholdSeconds: number;
  devices: FleetDevice[];
}

/**
 * parked: a trailer whose tracker went silent. It is powered by the tractor, so silence means unhooked.
 * power_cut: the truck's power to the tracker is gone (battery flat or switched off, loose wire);
 * kept after the tracker falls silent, because that silence is explained. Rule: packages/core vehicle-status.
 */
export type FleetState = "moving" | "idle" | "stopped" | "power_cut" | "parked" | "offline" | "never_seen";
export const MOVING_KPH = 5;

/**
 * The website's rule (packages/core vehicleLiveState, as in apps/web/src/lib/fleet-status.ts):
 * a truck that was driving and has been silent 15 min is No signal; a parked tracker may stay
 * quiet for hours (4 h 30 min); a parked fix stays true while the tracker reports.
 */
export function fleetState(d: Pick<FleetDevice, "connectivity" | "location"> & { vehicle?: FleetDevice["vehicle"]; powerV?: number | null; lastSeenAt?: string | null }, now: number = Date.now()): FleetState {
  if (d.connectivity === "never_seen") return "never_seen";
  // Without lastSeenAt the server's connectivity flag decides: online counts as seen just now,
  // offline as silent long ago.
  const lastSeenAt = d.lastSeenAt ?? (d.connectivity === "online" ? new Date(now).toISOString() : d.connectivity === "offline" ? new Date(0).toISOString() : null);
  if (!lastSeenAt) return "never_seen";
  // Core trackerLiveState: one rule with the website. A tracker that reports without a GPS
  // position yet is Stopped, not No signal (2026-12-10: tiles and map chips disagreed on this).
  const towed = d.vehicle?.type === "trailer";
  return trackerLiveState(
    {
      towed,
      lastSeenAt,
      fix: d.location ? { recordedAt: d.location.recordedAt, speedKph: d.location.speedKph, ignition: d.location.ignition } : null,
      powerV: d.powerV,
      // The server already counted it as not reporting (its threshold can be longer than the default).
      serverSilent: d.connectivity === "offline"
    },
    now
  );
}

/** Reporting, but the newest GPS position is too old to say what the vehicle is doing now (only a driving fix ages out). */
export function hasStaleFix(d: Pick<FleetDevice, "connectivity" | "location">, now: number = Date.now()): boolean {
  return d.connectivity === "online" && !!d.location && isFixStale(d.location.recordedAt, now, maxFixAgeFor(d.location));
}

export const STATE_META: Record<FleetState, { label: string; color: string; soft: string }> = {
  moving: { label: "Moving", color: "#0f5c2c", soft: "#b4e0c2" },
  idle: { label: "Idling", color: "#8f3d06", soft: "#fbcd9b" },
  stopped: { label: "Stopped", color: "#9c1818", soft: "#f4bcbc" },
  power_cut: { label: "Power cut", color: "#8a5a00", soft: "#f6dfa6" },
  parked: { label: "Parked (unhooked)", color: "#5a1fc0", soft: "#d0bbf9" },
  offline: { label: "No signal", color: "#414b59", soft: "#c6cdd8" },
  never_seen: { label: "No data yet", color: "#414b59", soft: "#c6cdd8" }
};

/** The four filters on the list. Trackers that never reported are counted with Offline; parked trailers with Stopped. */
export type FleetFilter = "all" | "moving" | "idle" | "stopped" | "offline";
export const FILTERS: Array<{ key: FleetFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "moving", label: "Moving" },
  { key: "idle", label: "Idling" },
  { key: "stopped", label: "Stopped" },
  { key: "offline", label: "No signal" }
];

const filterOf = (s: FleetState): Exclude<FleetFilter, "all"> => (s === "never_seen" ? "offline" : s === "parked" || s === "power_cut" ? "stopped" : s);

export function displayName(d: FleetDevice): string {
  return d.vehicle?.name || d.name || d.model || "Unnamed tracker";
}

/**
 * Chip and tile counts: vehicles with a GPS tracker only, counted with core countFleet like the
 * website's dashboard and live map chips. A driver's phone is a driver, not a vehicle: it can show
 * on the map (under All) but is never counted (2026-12-10: "10 vehicles" in the app, 8 on the web).
 */
export function countByFilter(devices: FleetDevice[], now: number = Date.now()): Record<FleetFilter, number> {
  const c = countFleet(devices.map((d) => ({ kind: d.kind ?? null, state: fleetState(d, now) })));
  // The app has four status chips: Power cut is counted with Stopped (as filterOf does).
  return { all: c.all, moving: c.moving, idle: c.idle, stopped: c.stopped + c.power_cut, offline: c.offline };
}

const ORDER: Record<FleetState, number> = { moving: 0, idle: 1, stopped: 2, power_cut: 3, parked: 4, offline: 5, never_seen: 6 };

/** Search matches the vehicle name, plate, tracker name or model. Active vehicles come first, then A to Z. */
export function selectDevices(devices: FleetDevice[], filter: FleetFilter, search: string): FleetDevice[] {
  const q = search.trim().toLowerCase();
  return devices
    // A status chip shows the vehicles it counts (trackers); phones only show under All.
    .filter((d) => filter === "all" || (isTracker(d) && filterOf(fleetState(d)) === filter))
    .filter((d) => !q || [d.vehicle?.name, d.vehicle?.licensePlate, d.name, d.model].some((v) => v?.toLowerCase().includes(q)))
    .sort((a, b) => ORDER[fleetState(a)] - ORDER[fleetState(b)] || displayName(a).localeCompare(displayName(b), undefined, { numeric: true }));
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". Future times (clock drift) read as "just now". */
export function timeAgo(iso: string | null, now: number = Date.now()): string {
  if (!iso) return "never";
  const seconds = Math.floor((now - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(seconds)) return "unknown";
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
export function compassPoint(headingDeg: number | null): string | null {
  if (headingDeg === null || !Number.isFinite(headingDeg)) return null;
  return POINTS[Math.round((((headingDeg % 360) + 360) % 360) / 45) % 8] ?? null;
}

/** One line under the name: what the vehicle is doing and how fresh that is. */
export function statusLine(d: FleetDevice, fmtSpeed: (kph: number | null) => string, now: number = Date.now()): string {
  const state = fleetState(d, now);
  if (state === "never_seen") return "Waiting for the first report";
  if (hasStaleFix(d, now)) return `No current GPS · last fix ${timeAgo(d.location?.recordedAt ?? null, now)}`;
  if (state === "offline") return `Last seen ${timeAgo(d.lastSeenAt, now)}`;
  if (state === "parked") return `Unhooked · last seen ${timeAgo(d.lastSeenAt, now)}`;
  if (state === "power_cut") return `Truck battery flat or off · ${timeAgo(d.lastSeenAt, now)}`;
  const fresh = timeAgo(d.location?.recordedAt ?? d.lastSeenAt, now);
  if (state === "moving") {
    const point = compassPoint(d.location?.headingDeg ?? null);
    return `${fmtSpeed(d.location?.speedKph ?? null)}${point ? ` ${point}` : ""} · ${fresh}`;
  }
  return `${state === "idle" ? "Engine on" : "Parked"} · ${fresh}`;
}

/**
 * What to show for a vehicle's position when no street address or town is known: "Location received"
 * (never raw coordinates, never a guessed address), or null when there is no position at all.
 */
export function coordsText(d: FleetDevice): string | null {
  const l = d.location;
  if (!l || !Number.isFinite(l.latitude) || !Number.isFinite(l.longitude)) return null;
  return NO_PLACE_TEXT;
}

/** How long the vehicle has been in its state, or how fresh the last report is: "Updated 30 sec ago", "Last seen 6 h ago". */
export function freshnessLine(d: FleetDevice, now: number = Date.now()): string {
  const state = fleetState(d, now);
  if (state === "never_seen") return "Waiting for the first report";
  if (hasStaleFix(d, now)) return `No current GPS · last fix ${timeAgo(d.location?.recordedAt ?? null, now)}`;
  if (state === "offline" || state === "parked") return `Last seen ${timeAgo(d.lastSeenAt, now)}`;
  return `Updated ${timeAgo(d.location?.recordedAt ?? d.lastSeenAt, now)}`;
}

/**
 * The small facts under a vehicle card, only from data the tracker really sent:
 * ignition on/off, the way it is heading while moving, and Trailer for trailers.
 * Battery voltage and GPS signal appear here once the server stores them.
 */
export type VehicleFact = { key: "ignition" | "heading" | "trailer" | "plate"; label: string; tone: "good" | "bad" | "neutral"; headingDeg?: number };
export function vehicleFacts(d: FleetDevice): VehicleFact[] {
  const out: VehicleFact[] = [];
  const state = fleetState(d);
  if (d.vehicle?.type === "trailer") out.push({ key: "trailer", label: "Trailer", tone: "neutral" });
  else if (d.location?.ignition === true || d.location?.ignition === false) out.push({ key: "ignition", label: d.location.ignition ? "Ignition on" : "Ignition off", tone: d.location.ignition ? "good" : "bad" });
  const point = compassPoint(d.location?.headingDeg ?? null);
  if (state === "moving" && point && d.location?.headingDeg !== null && d.location?.headingDeg !== undefined) out.push({ key: "heading", label: `${point} ${Math.round(((d.location.headingDeg % 360) + 360) % 360)}°`, tone: "neutral", headingDeg: d.location.headingDeg });
  if (d.vehicle?.licensePlate) out.push({ key: "plate", label: d.vehicle.licensePlate, tone: "neutral" });
  return out;
}

/** "north-east" for 45°. Used in sentences such as "Driving north-east". */
const WORDS: Record<string, string> = { N: "north", NE: "north-east", E: "east", SE: "south-east", S: "south", SW: "south-west", W: "west", NW: "north-west" };

/**
 * The four tiles on a vehicle sheet, each from a real reading: ignition and motion as the tracker
 * reported them ("—" when it sent none), how old the GPS fix is, and whether the tracker is reporting.
 */
export function sheetFacts(d: FleetDevice, now: number = Date.now()): { ignition: string; motion: string; gps: { value: string; fresh: boolean }; tracker: { value: string; online: boolean } } {
  const l = d.location;
  const fixAge = l ? (now - new Date(l.recordedAt).getTime()) / 1000 : Infinity;
  const fresh = Number.isFinite(fixAge) && fixAge < 120;
  if (hasStaleFix(d, now)) {
    // The last position's ignition and motion are history: don't present them as current.
    return {
      ignition: "—",
      motion: "—",
      gps: { value: timeAgo(l!.recordedAt, now).replace(" ago", " old"), fresh: false },
      tracker: { value: "Online", online: true }
    };
  }
  return {
    ignition: l?.ignition === true ? "On" : l?.ignition === false ? "Off" : "—",
    motion: fleetState(d, now) === "moving" ? "Moving" : l?.motion === true ? "Moving" : l?.motion === false ? "Still" : "—",
    gps: { value: !l ? "No fix" : fresh ? "Live" : timeAgo(l.recordedAt, now).replace(" ago", " old"), fresh },
    tracker: { value: d.connectivity === "online" ? "Online" : d.connectivity === "offline" ? "Offline" : "Never seen", online: d.connectivity === "online" }
  };
}

/** The right side of the speed band: what the vehicle is doing, and the detail under it. */
export function sheetHeadline(d: FleetDevice, now: number = Date.now()): { title: string; detail: string } {
  const state = fleetState(d, now);
  const point = compassPoint(d.location?.headingDeg ?? null);
  if (hasStaleFix(d, now)) return { title: "No current GPS", detail: `Online · last fix ${timeAgo(d.location?.recordedAt ?? null, now)}` };
  if (state === "moving") return { title: point ? `Driving ${WORDS[point]}` : "Driving", detail: d.location?.headingDeg != null ? `Heading ${Math.round(((d.location.headingDeg % 360) + 360) % 360)}°` : freshnessLine(d, now) };
  if (state === "idle") return { title: "Engine on, standing", detail: freshnessLine(d, now) };
  if (state === "stopped") return { title: "Stopped", detail: freshnessLine(d, now) };
  if (state === "parked") return { title: "Parked, unhooked", detail: freshnessLine(d, now) };
  return { title: STATE_META[state].label, detail: freshnessLine(d, now) };
}

/** The vehicle type as people read it. The type is chosen per vehicle on the website. */
const TYPE_LABEL: Record<string, string> = {
  truck: "Truck + trailer", semi: "Truck", trailer: "Trailer", box_truck: "Box truck", tanker: "Tanker", dump_truck: "Dump truck",
  mixer: "Mixer", garbage_truck: "Garbage truck", van: "Van", pickup: "Pickup", car: "Car", motorcycle: "Motorcycle", bus: "Bus",
  school_bus: "School bus", excavator: "Excavator", tractor: "Farm tractor", equipment: "Equipment", other: "Other"
};
export function typeLabel(type: string | null | undefined): string | null {
  if (!type) return null;
  return TYPE_LABEL[type] ?? type.charAt(0).toUpperCase() + type.slice(1).replace(/_/g, " ");
}

/** A vehicle as the website's Vehicles list has it (GET /vehicles): every vehicle, with or without a tracker. */
export interface VehicleLite {
  id: string;
  name: string;
  licensePlate: string | null;
  type: string;
  status?: string;
  /** Assigned devices; `kind` "phone" (newer servers) is a driver's phone, not a tracker. */
  devices?: { id: string; kind?: string }[];
}

/** A vehicle in the "No tracker" list; `onPhone` when a driver's phone follows it instead. */
export type UntrackedVehicle = VehicleLite & { onPhone: boolean };

/**
 * The company's vehicles with no tracker on them: not on the map, but still the company's vehicles
 * (documents, service records, loads), so the Vehicles list shows them under "No tracker" and
 * counts them. One that a driver's phone follows is listed too, marked `onPhone` (owner
 * 2026-12-17: the count must match the website's "All vehicles"). A to Z; search by name or plate.
 */
export function untrackedVehicles(vehicles: readonly VehicleLite[], devices: readonly FleetDevice[], search = ""): UntrackedVehicle[] {
  const trackerOn = new Set(devices.filter(isTracker).map((d) => d.vehicle?.id).filter((id): id is string => !!id));
  const phoneOn = new Set(devices.filter((d) => !isTracker(d)).map((d) => d.vehicle?.id).filter((id): id is string => !!id));
  const q = search.trim().toLowerCase();
  return vehicles
    .filter((v) => !v.devices?.some((d) => d.kind !== "phone") && !trackerOn.has(v.id) && v.status !== "inactive")
    .filter((v) => !q || [v.name, v.licensePlate].some((x) => x?.toLowerCase().includes(q)))
    .map((v) => ({ ...v, onPhone: phoneOn.has(v.id) || !!v.devices?.some((d) => d.kind === "phone") }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/**
 * A time on an owner's screen that is not at a stop (a vehicle's last position, an alert), in the
 * company's time zone and always with the zone's letters, like the website: "3:40 PM EST" today,
 * "Fri, Dec 11 · 5:25 AM EST" on another day. Never the phone's own clock without a label.
 */
export function companyTime(at: string | number | Date, companyZone: string, timeFormat: "12h" | "24h" = "12h", now: number | Date = Date.now()): string {
  return stopTime({ timeZone: companyZone }, at instanceof Date ? at : new Date(at), timeFormat, true, now);
}
