import { contextHasPermission } from "@rio-gps/core";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { listEvents } from "@/lib/alerts";
import { assignmentHistory } from "@/lib/drivers";
import { offlineThresholdSeconds } from "@/lib/env";
import { getVehicleDetail, vehicleWeek } from "@/lib/fleet-list";
import { listItems } from "@/lib/maintenance";
import { vehiclePaperworkOrganizations } from "@/lib/vehicle-documents";
import { getOrgSettings } from "@/lib/organization";
import { requireTenantPage } from "@/lib/request-context";
import { VehiclePageView } from "./vehicle-page-view";
import { getDb, schema } from "@rio-gps/db";
import { and, eq } from "drizzle-orm";
import { openLoadsForDrivers } from "@/lib/loads";
import { buildTripReport } from "@/lib/reports";
import { orgMapAccess } from "@/lib/org-map-settings";
import { dateFormatter, startOfLocalDay } from "@rio-gps/core/timezones";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return { title: "Vehicle · RIO GPS" };
}

/** One vehicle, everything about it: live status, driver, last 7 days, maintenance, history and details. */
export default async function VehiclePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const { ctx } = await requireTenantPage(`/vehicles/${id}`);
  if (!contextHasPermission(ctx, "vehicles.read")) redirect("/dashboard");
  if (!z.string().uuid().safeParse(id).success) notFound();
  const detail = await getVehicleDetail(ctx.organizationId, id, new Date(), offlineThresholdSeconds(), { includeImeiLast4: contextHasPermission(ctx, "devices.manage") });
  if (!detail) notFound();
  const canLocations = contextHasPermission(ctx, "locations.read");
  if (!canLocations) detail.location = null;
  const org = await getOrgSettings(ctx.organizationId);
  const [week, drivers, alerts, maintenance] = await Promise.all([
    canLocations ? vehicleWeek(ctx.organizationId, id, org.timeZone) : null,
    assignmentHistory(ctx.organizationId, { vehicleId: id }, 12),
    contextHasPermission(ctx, "alerts.read") ? listEvents(ctx.organizationId, { limit: 5, unacknowledgedOnly: false, vehicleId: id }) : [],
    contextHasPermission(ctx, "maintenance.read") ? (await listItems(ctx.organizationId)).filter((m) => m.vehicleId === id) : null
  ]);
  // A05: the driver's open load, today's trips, and the tracker's IMEI (as on the Vehicles list).
  const todayFrom = startOfLocalDay(dateFormatter(org.timeZone).dayKey(new Date()), org.timeZone);
  const [driverLoad, today, imeiRow] = await Promise.all([
    detail.driver && contextHasPermission(ctx, "loads.read") && !ctx.lockedFeatures?.includes("loads")
      ? openLoadsForDrivers(ctx.organizationId, [{ id: detail.driver.id, phone: detail.driver.phone, vehicleId: id }]).then((m) => m.get(detail.driver!.id) ?? null)
      : Promise.resolve(null),
    detail.device && canLocations && contextHasPermission(ctx, "history.read") ? buildTripReport(ctx.organizationId, detail.device.id, todayFrom, new Date(), org.timeZone).then((r) => r.trips) : Promise.resolve([]),
    detail.device
      ? getDb()
          .select({ imei: schema.gpsDevices.imei, kind: schema.gpsDevices.kind, status: schema.gpsDevices.status })
          .from(schema.gpsDevices)
          .where(and(eq(schema.gpsDevices.id, detail.device.id), eq(schema.gpsDevices.organizationId, ctx.organizationId)))
          .then((r) => r[0] ?? null)
      : Promise.resolve(null)
  ]);
  const can = { update: contextHasPermission(ctx, "vehicles.update"), map: canLocations, share: contextHasPermission(ctx, "vehicles.update") && canLocations };
  return (
    <VehiclePageView
      detail={detail}
      week={week}
      drivers={drivers}
      alerts={alerts}
      maintenance={maintenance}
      can={can}
      paperworkTab={(await searchParams).tab === "documents"}
      carrierPaperwork={(await vehiclePaperworkOrganizations([ctx.organizationId])).has(ctx.organizationId)}
      driverLoad={driverLoad}
      todayTrips={today}
      tracker={imeiRow ? { imei: imeiRow.kind === "tracker" ? imeiRow.imei : null, status: imeiRow.status } : null}
      truckRouting={(await orgMapAccess(ctx.organizationId)).truckRouting}
    />
  );
}
