import { lockedPageFor } from "@/lib/plan-gate";
import { contextHasPermission, loadsOwnMenu } from "@rio-gps/core";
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
  // A plan without a Loads menu item keeps loads under Drivers & loads (Drivers | Loads, A09L).
  const plan = await organizationPlanAccess(ctx.organizationId);
  if (contextHasPermission(ctx, "vehicles.read") && plan && !loadsOwnMenu(plan.menuLayout)) {
    // Keep the filter, period, sort and search of the link that led here (dashboard tiles, old bookmarks).
    const keep = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && v && ["chip", "when", "sort", "q"].includes(k) ? [[k, v]] : [])));
    redirect(keep.size ? `/drivers/loads?${keep}` : "/drivers/loads");
  }
  const canWrite = contextHasPermission(ctx, "loads.write");
  const [data, allowance] = await Promise.all([listLoadsPage(ctx.organizationId, query, rc.timeZone), canWrite ? loadAllowanceNotice(ctx.organizationId) : Promise.resolve(null)]);
  // Same list as Drivers -> Loads (A09L), for any carrier's drivers: chips, week, progress, ETA, docs, popups.
  return (
    <DriverLoadsView
      // Broker plans: any carrier's drivers. Carrier and full plans: their own drivers, on their own Loads page.
      broker={plan?.menu === "broker" || !contextHasPermission(ctx, "vehicles.read") ? { orgName: rc.orgName } : undefined}
      ownPage
      data={data}
      query={query}
      canManageEmails={contextHasPermission(ctx, "organization.manage")}
      canWrite={canWrite}
      notice={allowance ? <LoadAllowanceNotice allowance={allowance} planLink={contextHasPermission(ctx, "billing.read")} /> : undefined}
    />
  );
}
