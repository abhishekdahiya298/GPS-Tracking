import { contextHasPermission } from "@rio-gps/core";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireAuthenticatedUserFromHeaders, resolveTenantContext } from "@/lib/authz";
import { driversByVehicle } from "@/lib/drivers";
import { getOrgSettings } from "@/lib/organization";
import { offlineThresholdSeconds } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { getMapsSettings } from "@/lib/maps-settings";
import { listGroups } from "@/lib/vehicle-groups";
import { listVehicles } from "@/lib/vehicles";
import { getPlatformSettings } from "@/lib/platform-settings";
import { trackerOffer } from "./fleet-model";
import { LiveMap } from "./live-map";

export const dynamic = "force-dynamic";
export const metadata = { title: "Live map · RIO GPS" };

export default async function MapPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const view = (await searchParams).view === "drivers" ? "drivers" : "vehicles";
  let ctx;
  try {
    ctx = await resolveTenantContext(await requireAuthenticatedUserFromHeaders(await headers()));
  } catch (err) {
    if (err instanceof AppError && err.status === 401) redirect("/login?next=/map");
    if (err instanceof AppError && err.status === 403) redirect("/dashboard");
    throw err;
  }
  if (!contextHasPermission(ctx, "locations.read")) redirect("/dashboard");
  // No location data is rendered on the server: the client loads it through the
  // session-authenticated stream, scoped to the caller's organization.
  // Groups are only names and vehicle ids of the caller's own organization.
  const groups = contextHasPermission(ctx, "vehicles.read") ? await listGroups(ctx.organizationId) : [];
  const canShare = contextHasPermission(ctx, "vehicles.update") && contextHasPermission(ctx, "locations.read");
  const [maps, org] = await Promise.all([getMapsSettings(), getOrgSettings(ctx.organizationId)]);
  const canVehicles = contextHasPermission(ctx, "vehicles.read");
  const drivers = canVehicles ? Object.fromEntries([...(await driversByVehicle(ctx.organizationId))].map(([v, d]) => [v, { name: d.name, phone: d.phone }])) : {};
  // Identity details for the list and card (VIN, year/make/model, the company's list order).
  const vehicles = canVehicles ? await listVehicles(ctx.organizationId) : [];
  const vehicleInfo = Object.fromEntries(vehicles.map((v) => [v.id, { vin: v.vin, modelYear: v.modelYear, make: v.make, model: v.model, sortOrder: v.sortOrder, plateRegion: v.plateRegion }]));
  // Every active vehicle is in the list: the ones with no tracker go under "No tracker yet".
  const fleetVehicles = vehicles.map((v) => ({ id: v.id, name: v.name, licensePlate: v.licensePlate, type: v.type, status: v.status, trackers: v.devices.length }));
  // Only people who can manage vehicles are offered a way to add a tracker; a plan without trackers
  // (the lock removes devices.assign) points to the plans page instead, for those who can open it.
  const offer = trackerOffer({
    canManageVehicles: contextHasPermission(ctx, "vehicles.update"),
    canAssignTrackers: contextHasPermission(ctx, "devices.assign"),
    trackersLocked: Boolean(ctx.lockedFeatures?.includes("gps_trackers")),
    canSeePlans: contextHasPermission(ctx, "billing.read")
  });
  const supportEmail = offer ? (await getPlatformSettings()).supportEmail : null;
  return <LiveMap offlineSeconds={offlineThresholdSeconds()} groups={groups} canShare={canShare} defaultStyle={maps.mapStyle} addresses={maps.addressProvider !== "off"} platformAdmin={ctx.isSuperAdmin} drivers={drivers} vehicleInfo={vehicleInfo} mapPrefs={org.mapPrefs} canDrivers={canVehicles} initialView={view} canAddDriver={contextHasPermission(ctx, "vehicles.create")} canLoads={contextHasPermission(ctx, "loads.write") && !ctx.lockedFeatures?.includes("loads")} fleetVehicles={fleetVehicles} trackerOffer={offer} supportEmail={supportEmail} />;
}
