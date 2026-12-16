import { lockedPageFor } from "@/lib/plan-gate";
import { contextHasPermission } from "@rio-gps/core";
import { redirect } from "next/navigation";
import { LoadAllowanceNotice } from "@/components/app/load-allowance-notice";
import { listLoadsPage, parseLoadListQuery } from "@/lib/load-list";
import { loadAllowanceNotice, organizationPlanAccess } from "@/lib/plans";
import { requireTenantPage } from "@/lib/request-context";
import { DriverLoadsView } from "../drivers/loads/driver-loads-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Loads · RIO GPS" };

export default async function LoadsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await requireTenantPage("/loads");
  const { ctx } = rc;
  const locked = await lockedPageFor(ctx, "loads", "Loads", "The driver accepts the load in the RIO GPS app and shares their location");
  if (locked) return locked;
  if (!contextHasPermission(ctx, "loads.read")) redirect("/dashboard");
  const sp = await searchParams;
  const query = parseLoadListQuery(sp);
  // Carriers have no Loads menu: their loads live under Drivers & loads (Drivers | Loads, A09L).
  if (contextHasPermission(ctx, "vehicles.read") && (await organizationPlanAccess(ctx.organizationId))?.loadsInMenu === false) {
    // Keep the filter, period, sort and search of the link that led here (dashboard tiles, old bookmarks).
    const keep = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && v && ["chip", "when", "sort", "q"].includes(k) ? [[k, v]] : [])));
    redirect(keep.size ? `/drivers/loads?${keep}` : "/drivers/loads");
  }
  const canWrite = contextHasPermission(ctx, "loads.write");
  const [data, allowance] = await Promise.all([listLoadsPage(ctx.organizationId, query, rc.timeZone), canWrite ? loadAllowanceNotice(ctx.organizationId) : Promise.resolve(null)]);
  // Same list as Drivers -> Loads (A09L), for any carrier's drivers: chips, week, progress, ETA, docs, popups.
  return (
    <DriverLoadsView
      broker={{ orgName: rc.orgName }}
      data={data}
      query={query}
      canManageEmails={contextHasPermission(ctx, "organization.manage")}
      canWrite={canWrite}
      notice={allowance ? <LoadAllowanceNotice allowance={allowance} planLink={contextHasPermission(ctx, "billing.read")} /> : undefined}
    />
  );
}
