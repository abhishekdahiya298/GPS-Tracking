import { contextHasPermission } from "@rio-gps/core";
import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { lockedPageFor } from "@/lib/plan-gate";
import { requireTenantPage } from "@/lib/request-context";
import { TripsView } from "./trips-view";
import { driverPickerLabel } from "./trips-model";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trip history · RIO GPS" };

/**
 * Trip history (A12): one vehicle's trips and stops with replay, on its own page. Every
 * "Trip history" button in the app lands here, filtered (?device=&from=&to=).
 */
export default async function TripsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await requireTenantPage("/trips");
  const locked = await lockedPageFor(rc.ctx, "trip_history", "Trip history", "Every trip and stop, with replay");
  if (locked) return locked;
  if (!contextHasPermission(rc.ctx, "history.read")) redirect("/dashboard");
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  // Vehicles with a device, and who drives each now (only this organization's).
  const rows = await getDb().execute<{ device_id: string; vehicle_type: string; vehicle: string | null; device: string | null; driver: string | null }>(sql`
    select a.device_id, v.type as vehicle_type, v.name as vehicle, g.name as device,
      (select d.name from drivers d where d.vehicle_id = v.id and d.organization_id = v.organization_id and d.status = 'active' limit 1) as driver
    from device_assignments a
    join vehicles v on v.id = a.vehicle_id and v.organization_id = ${rc.ctx.organizationId}
    join gps_devices g on g.id = a.device_id and g.organization_id = ${rc.ctx.organizationId}
    where a.organization_id = ${rc.ctx.organizationId} and a.unassigned_at is null
    order by lower(v.name)`);
  const vehicles = rows.map((r) => ({ deviceId: r.device_id, vehicleType: r.vehicle_type, label: [r.vehicle ?? r.device ?? "Device", r.driver].filter(Boolean).join(" · ") }));
  const wanted = one("device");
  // A driver's phone (no truck) is not in the vehicle list: add it when asked for by id.
  if (wanted && /^[0-9a-f-]{36}$/i.test(wanted) && !vehicles.some((v) => v.deviceId === wanted)) {
    const [extra] = await getDb().execute<{ id: string; name: string | null; driver: string | null }>(sql`
      select g.id, g.name, (select d.name from drivers d where d.phone_device_id = g.id and d.organization_id = g.organization_id limit 1) as driver
      from gps_devices g where g.id = ${wanted} and g.organization_id = ${rc.ctx.organizationId}`);
    if (extra) vehicles.unshift({ deviceId: extra.id, vehicleType: "", label: extra.driver ? `${extra.driver} · phone` : (extra.name ?? "Device") });
  }
  const deviceId = vehicles.find((v) => v.deviceId === wanted)?.deviceId ?? vehicles[0]?.deviceId ?? null;
  // Drivers (A12C): their day across every truck they drove, and their phone in between.
  // Every driver with something to show: a truck or phone now, or trucks driven before. Archived
  // drivers come last (owner, 2026-12-17: the driver list here was not complete).
  const driverRows = await getDb().execute<{ id: string; name: string; vehicle: string | null; status: string }>(sql`
    select d.id, d.name, v.name as vehicle, d.status from drivers d left join vehicles v on v.id = d.vehicle_id
    where d.organization_id = ${rc.ctx.organizationId}
      and (d.vehicle_id is not null or d.phone_device_id is not null
        or exists (select 1 from driver_assignments h where h.driver_id = d.id and h.organization_id = d.organization_id))
    order by (d.status <> 'active'), lower(d.name)`);
  const drivers = driverRows.map((d) => ({ id: d.id, label: driverPickerLabel(d) }));
  const wantedDriver = one("driver");
  const driverId = drivers.find((d) => d.id === wantedDriver)?.id ?? null;
  const from = one("from");
  const to = one("to");
  const valid = (s: string | undefined) => (s && !Number.isNaN(Date.parse(s)) ? s : undefined);
  return <TripsView drivers={drivers} driverId={driverId} vehicles={vehicles} deviceId={deviceId} initial={valid(from) ? { from: valid(from)!, to: valid(to) ?? new Date().toISOString() } : null} canExport={!rc.ctx.lockedFeatures?.includes("csv_export")} />;
}
