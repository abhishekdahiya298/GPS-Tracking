import { formatLoadDistance, loadDistance, type LoadDistance } from "@rio-gps/core/loads";
/**
 * Driver mode, plain TypeScript (unit-tested): what the phone sends and how it is shown.
 * Location is shared all the time while the driver is signed in. There is no duty switch.
 */

export type Permission = "always" | "while_using" | "off";

export interface ReportPoint {
  latitude: number;
  longitude: number;
  speedKph: number | null;
  headingDeg: number | null;
  altitudeM: number | null;
  accuracyM: number | null;
  recordedAt: string;
}

/** What the phone allows: background ("Always") is what keeps the map up to date. */
export function permissionFrom(foreground: boolean, background: boolean): Permission {
  if (background) return "always";
  return foreground ? "while_using" : "off";
}

interface PhoneLocation {
  timestamp: number;
  coords: { latitude: number; longitude: number; speed: number | null; heading: number | null; altitude: number | null; accuracy: number | null };
}

const clamp = (v: number | null | undefined, lo: number, hi: number): number | null => (v == null || !Number.isFinite(v) || v < lo ? null : Math.min(v, hi));

/** Phone fixes → report points (speed from m/s to km/h; phones say -1 for "unknown"). */
export function toPoints(locations: PhoneLocation[]): ReportPoint[] {
  return locations
    .filter((l) => Number.isFinite(l.coords.latitude) && Number.isFinite(l.coords.longitude) && Math.abs(l.coords.latitude) <= 90 && Math.abs(l.coords.longitude) <= 180)
    .map((l) => ({
      latitude: l.coords.latitude,
      longitude: l.coords.longitude,
      speedKph: l.coords.speed != null && l.coords.speed >= 0 ? Math.min(Math.round(l.coords.speed * 3.6 * 10) / 10, 400) : null,
      headingDeg: clamp(l.coords.heading, 0, 360),
      altitudeM: l.coords.altitude == null || !Number.isFinite(l.coords.altitude) ? null : Math.max(-1000, Math.min(l.coords.altitude, 10000)),
      accuracyM: clamp(l.coords.accuracy, 0, 100000),
      recordedAt: new Date(l.timestamp).toISOString()
    }));
}

/** Points waiting for signal: oldest first, no repeats, at most `max` (the newest are kept). */
export function mergeQueue(queue: ReportPoint[], add: ReportPoint[], max = 500): ReportPoint[] {
  const seen = new Set<string>();
  const all = [...queue, ...add]
    .filter((p) => {
      const k = `${p.recordedAt}|${p.latitude}|${p.longitude}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));
  return all.slice(Math.max(0, all.length - max));
}

/** "Good morning" by the phone's clock. */
export function greeting(d = new Date()): string {
  const h = d.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export interface DriverLoad {
  canAddFuelReceipt?: boolean;
  id: string;
  reference: string;
  status: string;
  notes: string | null;
  intermediateStops?: import("@rio-gps/core/loads").IntermediateStop[];
  stopIndex?: number;
  pickup: { name: string | null; address: string; lat: number; lon: number; appointmentAt: string | null };
  delivery: { name: string | null; address: string; lat: number; lon: number; appointmentAt: string | null };
  deliveredAt: string | null;
  /** The company the load came from (older servers leave it out). */
  from?: { id: string; name: string; phone?: string | null };
  /** own: from a company the driver works for; outside: accepted from someone else (they see this load only). */
  kind?: "own" | "outside";
  /** The phone tracks this load (not a truck's tracker). */
  byPhone?: boolean;
  /** The driver stopped sharing for this load. */
  paused?: boolean;
  /** The number to give at the shipper (older servers leave it out). */
  pickupNumber?: string | null;
  deliveryNumber?: string | null;
  /** Pickup → delivery (older servers leave it out). */
  distance?: LoadDistance;
  /** The sending company's units. */
  units?: "imperial" | "metric";
}

/** "412 mi" / "about 663 km" for a load, in its company's units; null when unknown. */
export function loadMiles(l: { distance?: LoadDistance; units?: "imperial" | "metric" }): string | null {
  return formatLoadDistance(l.distance, l.units ?? "imperial");
}

/** Miles (or km) still to go from the phone's last fix to the delivery: straight line × road factor, "about". */
export function milesLeft(l: Pick<DriverLoad, "intermediateStops" | "stopIndex"> & { delivery: { lat: number; lon: number }; units?: "imperial" | "metric" }, at: { latitude: number; longitude: number } | null): string | null {
  if (!at) return null;
  const d = loadDistance(null, at, { latitude: l.delivery.lat, longitude: l.delivery.lon }, l.intermediateStops?.slice(Math.max(0, (l.stopIndex ?? 0) - 1)));
  return formatLoadDistance(d, l.units ?? "imperial");
}

/** The load the driver is working on now: on the road first, then the next pickup. */
export function currentLoad(loads: DriverLoad[]): DriverLoad | null {
  const order = ["at_delivery", "in_transit", "at_pickup", "tracking", "invited"];
  for (const s of order) {
    const hit = loads.find((l) => l.status === s);
    if (hit) return hit;
  }
  return null;
}

/** How often the phone shares: "load" while the driver has a load, "idle" between loads (saves battery). */
export type TrackingPace = "load" | "idle";
export const trackingPace = (loads: DriverLoad[] | null): TrackingPace => (loads && !currentLoad(loads) ? "idle" : "load");

/**
 * Location settings for a pace. On a load: a fix every 50 m or every minute. Between loads: every
 * 500 m or 5 minutes at city-block accuracy. Android can also report on time alone, so between
 * loads a parked phone still checks in every 5 minutes; an iPhone only reports when it moves.
 */
export function paceSettings(pace: TrackingPace, android: boolean) {
  if (pace === "load") return { precise: true, distanceM: 50, everyMs: 60_000, batchMs: 60_000, batchM: 200 };
  return { precise: false, distanceM: android ? 0 : 500, everyMs: 300_000, batchMs: 300_000, batchM: 1_000 };
}

/** Plain words for a load's stage, and which stop comes next. */
export function loadStage(status: string): { label: string; tone: "brand" | "warning" | "success" | "neutral"; next: "pickup" | "delivery" | null } {
  // One colour rule for every list (U1): green = on the way, blue = at a stop, amber = waiting, grey = done.
  switch (status) {
    case "invited":
      return { label: "To pickup", tone: "warning", next: "pickup" };
    case "tracking":
      return { label: "To pickup", tone: "success", next: "pickup" };
    case "at_pickup":
      return { label: "At pickup", tone: "brand", next: "pickup" };
    case "in_transit":
      return { label: "In transit", tone: "success", next: "delivery" };
    case "at_delivery":
      return { label: "At delivery", tone: "brand", next: "delivery" };
    case "delivered":
      return { label: "Delivered", tone: "neutral", next: null };
    default:
      return { label: status, tone: "neutral", next: null };
  }
}

/** Short place name: the stop's name, or the start of its address. */
export const placeName = (s: { name: string | null; address: string }): string => s.name?.trim() || s.address.split(",")[0]!.trim();

/** "2 min ago", "1 h ago" for last update lines. */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "not yet";
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

/** The invite token from a link: riogps://driver?t=…, https://app.riogps.com/driver-app?t=…, or the bare token. */
export function inviteToken(input: string): string | null {
  const s = input.trim();
  const m = /[?&]t=([A-Za-z0-9_-]{16,128})/.exec(s);
  if (m) return m[1]!;
  return /^[A-Za-z0-9_-]{16,128}$/.test(s) ? s : null;
}

/** "3 h 20 min" from minutes. */
export function hoursMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** A rough strength for the bar under the password: length plus character mix. */
export function pwStrength(p: string): { score: number; label: string; color: string } {
  let n = 0;
  if (p.length >= 8) n++;
  if (p.length >= 12) n++;
  if (/[a-z]/.test(p) && /[A-Z0-9]/.test(p)) n++;
  if (/[^A-Za-z0-9]/.test(p) || /\d.*\d/.test(p)) n++;
  const score = p.length < 8 ? 1 : Math.max(1, n);
  return score <= 1 ? { score, label: "Too short", color: "#9c1818" } : score === 2 ? { score, label: "OK", color: "#b45309" } : score === 3 ? { score, label: "Good", color: "#0f5c2c" } : { score, label: "Strong", color: "#0f5c2c" };
}


const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const endOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

/**
 * An expiry date as people write it: "2027-05-31", "05/2027", "5/27", "May 2027". A month alone
 * means its last day. Returns YYYY-MM-DD, or null when it can't be read.
 */
export function parseExpiry(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
    return d.getUTCMonth() === +m[2]! - 1 ? d.toISOString().slice(0, 10) : null;
  }
  m = /^(\d{1,2})\s*[/.-]\s*(\d{2}|\d{4})$/.exec(s);
  if (m && +m[1]! >= 1 && +m[1]! <= 12) return endOfMonth(m[2]!.length === 2 ? 2000 + +m[2]! : +m[2]!, +m[1]!);
  m = /^([a-z]{3})[a-z]*\.?\s+(\d{4})$/.exec(s);
  if (m && MONTHS.includes(m[1]!)) return endOfMonth(+m[2]!, MONTHS.indexOf(m[1]!) + 1);
  return null;
}

/** A document's expiry in plain words, with a tone for its colour. */
export function expiryLabel(expiresOn: string | null, now = new Date()): { label: string; tone: "good" | "warn" | "bad" | "neutral" } {
  if (!expiresOn) return { label: "No expiry date", tone: "neutral" };
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - today) / 86_400_000);
  if (days < 0) return { label: "Expired", tone: "bad" };
  if (days <= 30) return { label: `Expires in ${days} day${days === 1 ? "" : "s"}`, tone: "warn" };
  const d = new Date(`${expiresOn}T12:00:00Z`);
  return { label: `Valid · until ${d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })}`, tone: "good" };
}

/** Translate the dispatch route to the driver's lat/lon navigation format. */
export function driverStop(load: DriverLoad) {
  const stage = loadStage(load.status);
  const mid = load.intermediateStops?.[(load.stopIndex ?? 0) - 1];
  if (stage.next && mid) return { ...mid, lat: mid.latitude, lon: mid.longitude };
  return stage.next ? { ...load[stage.next], kind: stage.next } : null;
}

export function canFinish(load: DriverLoad) {
  const count = load.intermediateStops?.length ?? 0;
  return (!count || (load.stopIndex ?? 0) > count) && (load.status === "in_transit" || load.status === "at_delivery");
}

/** The reason after "1 upload didn't go through": ": <reason>." with a full stop, or just "." when unknown. */
export function failReason(reason: string | null | undefined): string {
  const r = (reason ?? "").trim().replace(/[.!?]+$/, "");
  if (!r || /didn.t go through/i.test(r)) return ".";
  return `: ${r}.`;
}

/**
 * The line under the truck's name on Today (D3B): its year/make/model (or type), and the company
 * that assigned it when that isn't the company this sign-in shows ("· Bravo Haul").
 */
export function vehicleLine(vehicle: { description?: string | null; company?: { id: string; name: string } } | null, typeName: string | null, homeCompanyId: string): string {
  if (!vehicle) return "Your company can assign a vehicle to you.";
  const what = vehicle.description || typeName || "Vehicle details pending";
  return vehicle.company && vehicle.company.id !== homeCompanyId ? `${what} · ${vehicle.company.name}` : what;
}

/** Notifications that change the driver's company or truck: ask for them again at once instead of within a minute. */
export function refreshesToday(type: unknown): boolean {
  return type === "vehicle_assigned";
}
