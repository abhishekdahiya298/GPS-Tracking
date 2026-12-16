import { lockedPageFor } from "@/lib/plan-gate";
import { contextHasModule, contextHasPermission } from "@rio-gps/core";
import { redirect } from "next/navigation";
import { listGeofences, listRules } from "@/lib/alerts";
import { AlertListQuery, listAlertsPage } from "@/lib/alerts-list";
import { parseListQuery } from "@/lib/fleet-list";
import { requireTenantPage } from "@/lib/request-context";
import { listVehicles } from "@/lib/vehicles";
import { AlertsView } from "./alerts-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Alerts · RIO GPS" };

export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await requireTenantPage("/alerts");
  const { ctx } = rc;
  const locked = await lockedPageFor(ctx, "alerts", "Alerts", "Speeding, idling, arrivals and no signal");
  if (locked) return locked;
  if (!contextHasPermission(ctx, "alerts.read")) redirect("/dashboard");
  const org = ctx.organizationId;
  const q = parseListQuery(AlertListQuery, await searchParams);
  const [page, rules, fences, vehicles] = await Promise.all([listAlertsPage(org, q, rc.timeZone), listRules(org), listGeofences(org), listVehicles(org)]);
  return (
    <AlertsView
      data={page}
      query={q}
      rules={rules}
      geofences={fences.map((f) => ({ id: f.id, name: f.name }))}
      vehicles={vehicles.map((v) => ({ id: v.id, name: v.name }))}
      canWrite={contextHasPermission(ctx, "alerts.write")}
      canMap={contextHasPermission(ctx, "history.read")}
      canZones={contextHasPermission(ctx, "geofences.read") && !ctx.lockedFeatures?.includes("zones")}
      canRules={contextHasModule(ctx, "gps") && !ctx.lockedFeatures?.includes("gps_trackers")}
    />
  );
}
