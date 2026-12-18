import { applyMileChanges, cityOf, driverMiles, milesValue, roadPairKey, sortNatural, type ChangedMiles, type LoadStatus, type MileChange, type MilesLoad, type MilesPeriod, type MilesPoint } from "@rio-gps/core";
import { csvFile, csvTime } from "@rio-gps/core/csv";
import { getDb, schema } from "@rio-gps/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { cachedRoadMeters } from "./road-distance";

/**
 * Driver miles for a company (Reports → Driver miles, the driver's profile, and the phone app).
 * The rules are in packages/core driver-miles.ts: map distance only, loaded = each load's own
 * length, empty = one delivery → the same driver's next pickup. A driver's loads are the ones on
 * their phone number (driver or team driver), and truck loads made without a phone number for the
 * truck they drive now (the same rule as the driver's profile).
 */

/** How far back we look for the load before the range (it starts the first empty leg). */
const LOOKBACK_DAYS = 60;

export const DriverMilesQuery = z.object({
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
  driverId: z.string().uuid().optional(),
  format: z.enum(["json", "csv"]).default("json")
});

export interface DriverMilesRow extends ChangedMiles {
  driverId: string;
  name: string;
  status: "active" | "inactive";
  vehicleName: string | null;
  /** Legs the office changed or removed (in force now). */
  changed: number;
  /** Some legs are in a closed period. */
  closed: boolean;
}

export interface DriverMilesReport {
  from: string;
  to: string;
  unitSystem: "imperial" | "metric";
  drivers: DriverMilesRow[];
  totals: { loadedM: number; emptyM: number; totalM: number; loads: number; emptyPct: number };
}

type LoadRow = {
  id: string;
  reference: string;
  status: LoadStatus;
  driver_phone: string | null;
  co_driver_phone: string | null;
  tracking_mode: string;
  vehicle_id: string | null;
  pickup_lat: number;
  pickup_lon: number;
  delivery_lat: number;
  delivery_lon: number;
  intermediate_stops: { latitude: number; longitude: number }[] | null;
  pickup_name: string | null;
  pickup_address: string;
  delivery_name: string | null;
  delivery_address: string;
  route_distance_m: number | null;
  start_at: Date | string;
};

export async function driverMilesReport(organizationId: string, range: { from: string; to: string }, opts: { driverId?: string } = {}): Promise<DriverMilesReport> {
  const db = getDb();
  const [org] = await db.select({ unitSystem: schema.organizations.unitSystem }).from(schema.organizations).where(eq(schema.organizations.id, organizationId));
  const drivers = await db.execute<{ id: string; name: string; status: "active" | "inactive"; phone: string | null; vehicle_id: string | null; vehicle_name: string | null }>(sql`
    select d.id, d.name, d.status, d.phone, d.vehicle_id, v.name as vehicle_name
    from drivers d left join vehicles v on v.id = d.vehicle_id and v.organization_id = d.organization_id
    where d.organization_id = ${organizationId} ${opts.driverId ? sql`and d.id = ${opts.driverId}` : sql``}`);
  const since = new Date(Date.parse(range.from) - LOOKBACK_DAYS * 86_400_000).toISOString();
  const loads = await db.execute<LoadRow>(sql`
    select l.id, l.reference, l.status, l.driver_phone, l.co_driver_phone, l.tracking_mode, l.vehicle_id,
           l.pickup_lat, l.pickup_lon, l.delivery_lat, l.delivery_lon, l.intermediate_stops, l.route_distance_m,
           l.pickup_name, l.pickup_address, l.delivery_name, l.delivery_address,
           coalesce(l.pickup_appointment_at, l.accepted_at, l.created_at) as start_at
    from loads l
    where l.organization_id = ${organizationId}
      and l.status in ('tracking', 'at_pickup', 'in_transit', 'at_delivery', 'delivered')
      and coalesce(l.pickup_appointment_at, l.accepted_at, l.created_at) >= ${since}::timestamptz
      and coalesce(l.pickup_appointment_at, l.accepted_at, l.created_at) < ${range.to}::timestamptz`);
  const toMiles = (l: LoadRow): MilesLoad => ({
    id: l.id,
    reference: l.reference,
    status: l.status,
    pickup: { latitude: Number(l.pickup_lat), longitude: Number(l.pickup_lon), place: cityOf(l.pickup_address), address: l.pickup_address },
    delivery: { latitude: Number(l.delivery_lat), longitude: Number(l.delivery_lon), place: cityOf(l.delivery_address), address: l.delivery_address },
    middle: (l.intermediate_stops ?? []).map((s) => ({ latitude: Number(s.latitude), longitude: Number(s.longitude) })),
    routeDistanceM: l.route_distance_m === null ? null : Number(l.route_distance_m),
    startAt: new Date(l.start_at).toISOString()
  });
  const ids = drivers.map((d) => d.id);
  const [changes, periods] = await Promise.all([mileChangesOf(organizationId, ids), milePeriodsOf(organizationId, ids)]);
  const mineOf = (d: (typeof drivers)[number]) =>
    loads
      .filter((l) => (d.phone && (l.driver_phone === d.phone || l.co_driver_phone === d.phone)) || (d.vehicle_id && l.tracking_mode === "vehicle" && l.vehicle_id === d.vehicle_id && !l.driver_phone))
      .map(toMiles);
  // Empty miles by road (owner 2026-12-18: like Google Maps): cached routes, delivery → next pickup.
  const byId = new Map(loads.map((l) => [l.id, toMiles(l)]));
  const pairs = drivers.flatMap((d) =>
    driverMiles(mineOf(d), range)
      .legs.filter((g) => g.kind === "empty" && g.fromLoadId)
      .map((g) => {
        const from = byId.get(g.fromLoadId!)!.delivery;
        const to = byId.get(g.loadId)!.pickup;
        return { key: roadPairKey(from, to), from, to };
      })
  );
  const road = await cachedRoadMeters(pairs, { organizationId, userId: null });
  const roadBetween = (a: MilesPoint, b: MilesPoint) => road.get(roadPairKey(a, b));
  const rows: DriverMilesRow[] = drivers.map((d) => {
    const m = applyMileChanges(driverMiles(mineOf(d), range, roadBetween), changes.get(d.id) ?? [], (periods.get(d.id) ?? []).map((p) => p.period));
    return { driverId: d.id, name: d.name, status: d.status, vehicleName: d.vehicle_name, ...m, changed: m.legs.filter((l) => l.change).length, closed: m.legs.some((l) => l.locked) };
  });
  // Drivers with miles first (most first), then the rest A–Z; archived drivers only when they have miles.
  const shown = rows.filter((r) => r.status === "active" || r.loads > 0);
  const withMiles = shown.filter((r) => r.totalM > 0).sort((a, b) => b.totalM - a.totalM);
  const without = sortNatural(shown.filter((r) => r.totalM === 0), (r) => r.name);
  const all = [...withMiles, ...without];
  const t = all.reduce((s, r) => ({ loadedM: s.loadedM + r.loadedM, emptyM: s.emptyM + r.emptyM, loads: s.loads + r.loads }), { loadedM: 0, emptyM: 0, loads: 0 });
  const totalM = t.loadedM + t.emptyM;
  return {
    from: range.from,
    to: range.to,
    unitSystem: org?.unitSystem ?? "imperial",
    drivers: all,
    totals: { ...t, totalM, emptyPct: totalM > 0 ? Math.round((t.emptyM / totalM) * 100) : 0 }
  };
}

/** The office's changes per driver, oldest first (the newest per leg decides). Names as recorded. */
export async function mileChangesOf(organizationId: string, driverIds: string[]): Promise<Map<string, MileChange[]>> {
  const out = new Map<string, MileChange[]>();
  if (!driverIds.length) return out;
  const t = schema.driverMileAdjustments;
  const rows = await getDb()
    .select()
    .from(t)
    .where(and(eq(t.organizationId, organizationId), inArray(t.driverId, driverIds)))
    .orderBy(asc(t.seq));
  for (const r of rows) {
    const c: MileChange = {
      id: r.id,
      seq: Number(r.seq),
      loadId: r.loadId,
      loadReference: r.loadReference,
      kind: r.kind as MileChange["kind"],
      fromLoadId: r.fromLoadId,
      fromLoadReference: r.fromLoadReference,
      action: r.action as MileChange["action"],
      meters: r.meters,
      originalMeters: r.originalMeters,
      reason: r.reason,
      by: r.createdByName,
      at: r.createdAt.toISOString()
    };
    out.set(r.driverId, [...(out.get(r.driverId) ?? []), c]);
  }
  return out;
}

export interface MilePeriodRow {
  period: MilesPeriod;
  row: typeof schema.driverMilePeriods.$inferSelect;
}

/** Closed periods per driver (reopened ones too, for the history), oldest first. */
export async function milePeriodsOf(organizationId: string, driverIds: string[]): Promise<Map<string, MilePeriodRow[]>> {
  const out = new Map<string, MilePeriodRow[]>();
  if (!driverIds.length) return out;
  const t = schema.driverMilePeriods;
  const rows = await getDb().select().from(t).where(and(eq(t.organizationId, organizationId), inArray(t.driverId, driverIds))).orderBy(asc(t.fromAt));
  for (const r of rows) {
    const period: MilesPeriod = { id: r.id, from: r.fromAt.toISOString(), to: r.toAt.toISOString(), closedAt: r.closedAt.toISOString(), closedBy: r.closedByName, reopenedAt: r.reopenedAt?.toISOString() ?? null };
    out.set(r.driverId, [...(out.get(r.driverId) ?? []), { period, row: r }]);
  }
  return out;
}

/** Spreadsheet: one row per driver, then one row per leg (opens in Excel). */
export function driverMilesCsv(r: DriverMilesReport, timeZone: string): string {
  const u = r.unitSystem === "imperial" ? "mi" : "km";
  const v = (m: number) => milesValue(m, r.unitSystem);
  const summary: (string | number)[][] = [
    ...r.drivers.map((d) => [d.name, d.vehicleName ?? "", d.loads, v(d.loadedM), v(d.emptyM), v(d.totalM), d.emptyPct]),
    ["All drivers", "", r.totals.loads, v(r.totals.loadedM), v(r.totals.emptyM), v(r.totals.totalM), r.totals.emptyPct]
  ];
  const legs: (string | number)[][] = [
    [],
    ["Driver", "Date", "Kind", "Load", "From load", u, "Estimate", `Map ${u}`, "Office note"],
    ...r.drivers.flatMap((d) =>
      d.legs.map((l) => [d.name, csvTime(l.at, timeZone), l.kind === "loaded" ? "Loaded" : "Empty", l.reference, l.fromReference ?? "", v(l.meters), l.estimated ? "about" : "", v(l.mapMeters), l.change ? `${l.change.action === "remove" ? "Removed" : "Changed"}: ${l.change.reason}` : ""])
    )
  ];
  return csvFile(["Driver", "Truck now", "Loads", `Loaded ${u}`, `Empty ${u}`, `Total ${u}`, "Empty %"], [...summary, ...legs]);
}

/** A one-page-per-~30-drivers PDF summary (landscape letter) for printing or sending. */
export async function driverMilesPdf(r: DriverMilesReport, company: string, rangeText: string): Promise<Uint8Array> {
  const { PDFDocument, rgb } = await import("pdf-lib");
  const { packetFaces, pdfText } = await import("./load-packet-pdf");
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Driver miles · ${rangeText}`);
  pdf.setProducer("RIO GPS");
  const { font, bold } = await packetFaces(pdf);
  const u = r.unitSystem === "imperial" ? "mi" : "km";
  const v = (m: number) => milesValue(m, r.unitSystem).toLocaleString("en-US");
  const ink = rgb(0.06, 0.1, 0.2);
  const soft = rgb(0.4, 0.45, 0.55);
  const W = 792;
  const H = 612;
  const cols = [{ t: "Driver", x: 40 }, { t: "Truck now", x: 280 }, { t: "Loads", x: 400, r: true }, { t: `Loaded ${u}`, x: 490, r: true }, { t: `Empty ${u}`, x: 580, r: true }, { t: `Total ${u}`, x: 670, r: true }, { t: "Empty %", x: 750, r: true }];
  const rows = [...r.drivers.map((d) => [d.name, d.vehicleName ?? "", String(d.loads), v(d.loadedM), v(d.emptyM), v(d.totalM), `${d.emptyPct}%`]), ["All drivers", "", String(r.totals.loads), v(r.totals.loadedM), v(r.totals.emptyM), v(r.totals.totalM), `${r.totals.emptyPct}%`]];
  const put = (page: import("pdf-lib").PDFPage, t: string, x: number, y: number, size: number, f = font, color = ink, right = false) => {
    const s = pdfText(t);
    f.draw(page, s, { x: right ? x - f.widthOfTextAtSize(s, size) : x, y, size, color });
  };
  for (let i = 0; i < rows.length || i === 0; i += 28) {
    const page = pdf.addPage([W, H]);
    put(page, "Driver miles", 40, H - 56, 20, bold);
    put(page, `${company} · ${rangeText}`, 40, H - 76, 10, font, soft);
    put(page, "Map distance: loaded = pickup to delivery through every stop; empty = one delivery to the next pickup.", 40, H - 92, 9, font, soft);
    let y = H - 124;
    cols.forEach((c) => put(page, c.t, c.x, y, 9, bold, soft, c.r));
    page.drawLine({ start: { x: 40, y: y - 6 }, end: { x: W - 40, y: y - 6 }, thickness: 0.6, color: soft });
    y -= 22;
    for (const row of rows.slice(i, i + 28)) {
      const last = row === rows[rows.length - 1];
      if (last) page.drawLine({ start: { x: 40, y: y + 13 }, end: { x: W - 40, y: y + 13 }, thickness: 0.6, color: soft });
      cols.forEach((c, k) => put(page, row[k]!.slice(0, k === 0 ? 40 : 22), c.x, y, 10, last ? bold : font, ink, c.r));
      y -= 16;
    }
    if (r.drivers.some((d) => d.estimated)) put(page, "Some distances are estimates (straight line × 1.3) where no road route was available.", 40, 36, 8, font, soft);
  }
  return pdf.save();
}
