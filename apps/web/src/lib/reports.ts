import { dateFormatter } from "@rio-gps/core/timezones";
import { CSV_BOM } from "@rio-gps/core/csv";
import { csvCell, detectTrips, summarizeByDay, units, type DaySummary, type TrackPoint, type Trip, type UnitSystem } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { ValidationError } from "./errors";
import { historyStartLimit } from "./entitlements";

/** Upper bound on points processed per report (≈ 31 days of dense driving). */
export const MAX_REPORT_POINTS = 200_000;

export interface TripDto {
  startAt: string;
  endAt: string;
  start: { lat: number; lon: number };
  end: { lat: number; lon: number };
  distanceKm: number;
  durationMin: number;
  drivingMin: number;
  idleMin: number;
  maxSpeedKph: number;
  avgMovingKph: number;
}

export interface TripReport {
  deviceId: string;
  from: string;
  to: string;
  timeZone: string;
  /** Set when the plan's history limit cut the start of the range: trips are read from here. */
  limitedFrom?: string;
  trips: TripDto[];
  days: (Omit<DaySummary, "distanceM" | "drivingS"> & { distanceKm: number; drivingMin: number })[];
  totals: { trips: number; distanceKm: number; drivingMin: number; maxSpeedKph: number };
}

const km = (m: number) => Math.round(m / 100) / 10;
const minutes = (s: number) => Math.round(s / 60);

function toDto(t: Trip): TripDto {
  return {
    startAt: new Date(t.start.t).toISOString(),
    endAt: new Date(t.end.t).toISOString(),
    start: { lat: t.start.lat, lon: t.start.lon },
    end: { lat: t.end.lat, lon: t.end.lon },
    distanceKm: km(t.distanceM),
    durationMin: minutes(t.durationS),
    drivingMin: minutes(t.movingS),
    idleMin: minutes(t.idleS),
    maxSpeedKph: t.maxSpeedKph,
    avgMovingKph: t.avgMovingKph
  };
}

export { isValidTimeZone } from "@rio-gps/core/timezones";

/**
 * One device's time-ordered track for [from, to), tenant-scoped. Throws when the range holds
 * more than `maxPoints` (never silently truncates: a cut-off track would give wrong totals).
 */
export async function loadTrack(organizationId: string, deviceId: string, from: Date, to: Date, maxPoints = MAX_REPORT_POINTS): Promise<TrackPoint[]> {
  const h = schema.locationHistory;
  const rows = await getDb()
    .select({ t: h.recordedAt, lat: h.latitude, lon: h.longitude, speedKph: h.speedKph, ignition: h.ignition })
    .from(h)
    .where(and(eq(h.organizationId, organizationId), eq(h.deviceId, deviceId), gte(h.recordedAt, from), lt(h.recordedAt, to)))
    .orderBy(asc(h.recordedAt))
    .limit(maxPoints + 1);
  if (rows.length > maxPoints) throw new ValidationError("Too much data in this range; choose a shorter period or fewer vehicles");
  return rows.map((r) => ({ t: r.t.getTime(), lat: r.lat, lon: r.lon, speedKph: r.speedKph, ignition: r.ignition }));
}

/** The caller has already verified the device belongs to organizationId. */
export async function buildTripReport(organizationId: string, deviceId: string, from: Date, to: Date, timeZone: string): Promise<TripReport> {
  // The plan's history limit, as on the map's history (bugs-edge E-13): nothing older than it.
  const earliest = await historyStartLimit(organizationId);
  const readFrom = earliest && from < earliest ? earliest : from;
  const trips = readFrom < to ? detectTrips(await loadTrack(organizationId, deviceId, readFrom, to)) : [];
  const days = summarizeByDay(trips, timeZone).map((d) => ({ day: d.day, trips: d.trips, maxSpeedKph: d.maxSpeedKph, distanceKm: km(d.distanceM), drivingMin: minutes(d.drivingS) }));
  return {
    deviceId,
    from: from.toISOString(),
    to: to.toISOString(),
    timeZone,
    ...(readFrom > from ? { limitedFrom: readFrom.toISOString() } : {}),
    trips: trips.map(toDto),
    days,
    totals: {
      trips: trips.length,
      distanceKm: km(trips.reduce((a, t) => a + t.distanceM, 0)),
      drivingMin: minutes(trips.reduce((a, t) => a + t.movingS, 0)),
      maxSpeedKph: trips.reduce((a, t) => Math.max(a, t.maxSpeedKph), 0)
    }
  };
}

/** CSV in the organization's display units (column names carry the unit). */
export function tripReportCsv(r: TripReport, vehicleLabel: string, system: UnitSystem = "metric"): string {
  const u = units(system);
  const d1 = (km: number) => Math.round(u.dist(km) * 10) / 10;
  const s0 = (kph: number) => Math.round(u.speed_(kph));
  const du = system === "imperial" ? "mi" : "km";
  const su = system === "imperial" ? "mph" : "kph";
  // Local wall time ("YYYY-MM-DD HH:mm", 24 h: sortable in spreadsheets) plus the zone
  // abbreviation in effect at the trip start, so rows around a DST change stay unambiguous.
  const f = dateFormatter(r.timeZone, "24h");
  const head = ["vehicle", "start_local", "end_local", "duration_min", "driving_min", "idle_min", `distance_${du}`, `max_speed_${su}`, `avg_moving_${su}`, "start_lat", "start_lon", "end_lat", "end_lon", "time_zone"];
  const lines = r.trips.map((t) =>
    [vehicleLabel, f.iso(t.startAt), f.iso(t.endAt), t.durationMin, t.drivingMin, t.idleMin, d1(t.distanceKm), s0(t.maxSpeedKph), s0(t.avgMovingKph), t.start.lat.toFixed(6), t.start.lon.toFixed(6), t.end.lat.toFixed(6), t.end.lon.toFixed(6), f.abbr(t.startAt)].map(csvCell).join(",")
  );
  return CSV_BOM + [head.join(","), ...lines].join("\r\n") + "\r\n";
}
