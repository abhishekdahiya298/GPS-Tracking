import { contextHasPermission } from "@rio-gps/core";
import { redirect } from "next/navigation";
import { offlineThresholdSeconds } from "@/lib/env";
import { listVehiclesPage, parseListQuery, VehicleListQuery } from "@/lib/fleet-list";
import { requireTenantPage } from "@/lib/request-context";
import { listGroups } from "@/lib/vehicle-groups";
import { vehiclePaperworkOrganizations } from "@/lib/vehicle-documents";
import { VehiclesView } from "./vehicles-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Vehicles · RIO GPS" };

export default async function VehiclesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await requireTenantPage("/vehicles");
  const { ctx } = rc;
  if (!contextHasPermission(ctx, "vehicles.read")) redirect("/dashboard");
  const sp = await searchParams;
  const q = parseListQuery(VehicleListQuery, sp);
  // One round trip for all three (they were one after another; 2026-12-10 "Vehicles takes 6 s").
  const [groups, paperworkOrgs] = await Promise.all([listGroups(ctx.organizationId), vehiclePaperworkOrganizations([ctx.organizationId])]);
  // A group that no longer exists (deleted, or an id from elsewhere) is not a filter.
  if (q.group && !groups.some((g) => g.id === q.group)) q.group = undefined;
  const data = await listVehiclesPage(ctx.organizationId, q, new Date(), offlineThresholdSeconds());
  // Permissions only shape the UI; every API call re-checks them on the server.
  const can = {
    create: contextHasPermission(ctx, "vehicles.create"),
    update: contextHasPermission(ctx, "vehicles.update"),
    remove: contextHasPermission(ctx, "vehicles.delete"),
    assign: contextHasPermission(ctx, "devices.assign"),
    unassign: contextHasPermission(ctx, "devices.unassign"),
    map: contextHasPermission(ctx, "locations.read")
  };
  return <VehiclesView vehiclePaperwork={paperworkOrgs.has(ctx.organizationId)} data={data} query={q} can={can} groups={groups} openNew={sp.new === "1" && can.create} />;
}
