import { contextHasPermission } from "@rio-gps/core";
import { redirect } from "next/navigation";
import { LoadAllowanceNotice } from "@/components/app/load-allowance-notice";
import { listLoadsPage, parseLoadListQuery } from "@/lib/load-list";
import { loadsOwnMenu } from "@rio-gps/core";
import { loadAllowanceNotice, organizationPlanAccess } from "@/lib/plans";
import { requireTenantPage } from "@/lib/request-context";
import { DriverLoadsView } from "./driver-loads-view";
import { featureGate } from "@/lib/entitlements";

export const dynamic = "force-dynamic";
export const metadata = { title: "Drivers · Loads · RIO GPS" };

/** Drivers → Loads: the loads of your own drivers, next to the driver list (RIO Fleet has no Loads menu). */
export default async function DriversLoadsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await requireTenantPage("/drivers/loads");
  const { ctx } = rc;
  if (!contextHasPermission(ctx, "vehicles.read")) redirect("/dashboard");
  if (!contextHasPermission(ctx, "loads.read") || (await featureGate(ctx, "loads")) !== "open") redirect("/drivers");
  const sp = await searchParams;
  // Loads has its own menu item: this tab moved to /loads (keep the filter, period, sort and search).
  const plan = await organizationPlanAccess(ctx.organizationId);
  if (plan && loadsOwnMenu(plan.menuLayout)) {
    const keep = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" && v ? [[k, v]] : [])));
    redirect(keep.size ? `/loads?${keep}` : "/loads");
  }
  const query = parseLoadListQuery(sp);
  const canWrite = contextHasPermission(ctx, "loads.write");
  // One page of loads; filters, counts, sort and paging are done on the server.
  const [data, allowance] = await Promise.all([
    listLoadsPage(ctx.organizationId, query, rc.timeZone),
    canWrite ? loadAllowanceNotice(ctx.organizationId) : Promise.resolve(null)
  ]);
  return (
    <DriverLoadsView
      data={data}
      query={query}
      canManageEmails={contextHasPermission(ctx, "organization.manage")}
      canWrite={canWrite}
      notice={allowance ? <LoadAllowanceNotice allowance={allowance} planLink={contextHasPermission(ctx, "billing.read")} /> : undefined}
    />
  );
}
