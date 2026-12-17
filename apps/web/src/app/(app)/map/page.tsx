import { contextHasPermission } from "@rio-gps/core";
import { redirect } from "next/navigation";
import { driversByVehicle } from "@/lib/drivers";
import { offlineThresholdSeconds } from "@/lib/env";
import { getMapsSettings } from "@/lib/maps-settings";
import { getOrgSettingsOnce, getRequestContext } from "@/lib/request-context";
import { listGroups } from "@/lib/vehicle-groups";
import { listVehicles } from "@/lib/vehicles";
import { getPlatformSettings } from "@/lib/platform-settings";
import { trackerOffer } from "./fleet-model";
import { LiveMap } from "./live-map";

export const dynamic = "force-dynamic";
export const metadata = { title: "Live map · RIO GPS" };

export default async function MapPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const view = (await searchParams).view === "drivers" ? "drivers" : "vehicles";
  // The session and company the frame (layout) already resolved for this request: same checks,
  // no second round of session, membership and plan reads.
  const rc = await getRequestContext();
  if (rc.status === "unauthenticated") redirect("/login?next=/map");
  // No usable company (none, suspended, or a platform admin with no customer chosen).
  if (rc.status !== "ok") redirect("/dashboard");
  const ctx = rc.ctx;
  if (!contextHasPermission(ctx, "locations.read")) redirect("/dashboard");
  // No location data is rendered on the server: the client loads it through the
  // session-authenticated stream, scoped to the caller's organization.
  const canShare = contextHasPermission(ctx, "vehicles.update") && contextHasPermission(ctx, "locations.read");
  const canVehicles = contextHasPermission(ctx, "vehicles.read");
  // Independent reads, asked together (they used to wait for one another).
  // Groups are only names and vehicle ids of the caller's own organization.
  // Vehicles: identity details for the list and card (VIN, year/make/model, the company's list order).
  const [groups, maps, org, driverMap, vehicles] = await Promise.all([
    canVehicles ? listGroups(ctx.organizationId) : [],
    getMapsSettings(),
    getOrgSettingsOnce(ctx.organizationId),
    canVehicles ? driversByVehicle(ctx.organizationId) : null,
    canVehicles ? listVehicles(ctx.organizationId) : []
  ]);
  const drivers = driverMap ? Object.fromEntries([...driverMap].map(([v, d]) => [v, { name: d.name, phone: d.phone }])) : {};
  const vehicleInfo = Object.fromEntries(vehicles.map((v) => [v.id, { vin: v.vin, modelYear: v.modelYear, make: v.make, model: v.model, sortOrder: v.sortOrder, plateRegion: v.plateRegion }]));
  // Every active vehicle is in the list: the ones with no tracker go under "No tracker yet", including
  // the ones a driver's phone follows (the phone is a device, but not a tracker; owner 2026-12-17).
  const fleetVehicles = vehicles.map((v) => ({ id: v.id, name: v.name, licensePlate: v.licensePlate, type: v.type, status: v.status, trackers: v.devices.filter((d) => d.kind !== "phone").length, onPhone: v.devices.some((d) => d.kind === "phone") }));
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
