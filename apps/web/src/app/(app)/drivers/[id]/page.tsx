import { contextHasPermission } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, eq, sql } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { driverRecord, DriverListQuery, listDriversPage } from "@/lib/drivers";
import { DEFAULT_PAPERWORK } from "@/lib/paperwork";
import { requireTenantPage } from "@/lib/request-context";
import { driverMilesReport } from "@/lib/driver-miles";
import { DriverProfile } from "./driver-profile";

export const dynamic = "force-dynamic";
export const metadata = { title: "Driver · RIO GPS" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A driver's profile (A42): now, current load, load history, paperwork and vehicles driven. */
export default async function DriverPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string | string[] }> }) {
  const { id } = await params;
  const { tab } = await searchParams;
  const { ctx } = await requireTenantPage(`/drivers/${id}`);
  if (!contextHasPermission(ctx, "vehicles.read")) redirect("/dashboard");
  if (!UUID.test(id)) notFound();
  const page = await listDriversPage(ctx.organizationId, DriverListQuery.parse({ state: "all", pageSize: 25 }), { id });
  const driver = page.items[0];
  if (!driver) notFound();
  const canLoads = contextHasPermission(ctx, "loads.read") && !ctx.lockedFeatures?.includes("loads");
  const now = new Date();
  const [record, vehicleRows, miles] = await Promise.all([
    driverRecord(ctx.organizationId, id, new Date(), { loads: canLoads ? 200 : 0, documents: 24 }),
    getDb().execute<{ id: string; name: string; type: string; license_plate: string | null; driver: string | null }>(sql`
      select v.id, v.name, v.type, v.license_plate,
        (select d.name from drivers d where d.vehicle_id = v.id and d.organization_id = v.organization_id limit 1) as driver
      from vehicles v where v.organization_id = ${ctx.organizationId} and v.status <> 'inactive'
      order by lower(v.name) limit 2000`),
    // Loaded and empty miles, last 30 days (Drivers → Miles has every period).
    canLoads ? driverMilesReport(ctx.organizationId, { from: new Date(now.getTime() - 30 * 86_400_000).toISOString(), to: now.toISOString() }, { driverId: id }) : Promise.resolve(null)
  ]);
  const [vehicle] = driver.vehicle
    ? await getDb()
        .select({ modelYear: schema.vehicles.modelYear, make: schema.vehicles.make, model: schema.vehicles.model })
        .from(schema.vehicles)
        .where(and(eq(schema.vehicles.id, driver.vehicle.id), eq(schema.vehicles.organizationId, ctx.organizationId)))
    : [];
  return (
    <DriverProfile
      initialTab={typeof tab === "string" ? tab : undefined}
      driver={driver}
      record={canLoads ? record : { ...record, loads: [] }}
      miles={miles?.drivers[0] ? { loadedM: miles.drivers[0].loadedM, emptyM: miles.drivers[0].emptyM, estimated: miles.drivers[0].estimated } : null}
      vehicleModel={vehicle ? [vehicle.modelYear, vehicle.make, vehicle.model].filter(Boolean).join(" ") || null : null}
      paperworkLabels={Object.fromEntries(DEFAULT_PAPERWORK.map((p) => [p.key, p.label]))}
      vehicles={vehicleRows.map((v) => ({ id: v.id, name: v.name, type: v.type, licensePlate: v.license_plate, driver: v.driver }))}
      can={{
        update: contextHasPermission(ctx, "vehicles.update"),
        loads: canLoads && contextHasPermission(ctx, "loads.write"),
        seeLoads: canLoads,
        map: contextHasPermission(ctx, "locations.read"),
        // Driver documents belong to carriers (companies with their own fleet), never brokers.
        docs: (!ctx.modules || ctx.modules.includes("gps")) && contextHasPermission(ctx, "vehicles.read")
      }}
    />
  );
}
