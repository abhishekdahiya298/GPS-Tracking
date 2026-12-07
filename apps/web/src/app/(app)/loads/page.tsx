import { lockedPageFor } from "@/lib/plan-gate";
import { contextHasPermission } from "@rio-gps/core";
import { redirect } from "next/navigation";
import { LoadAllowanceNotice } from "@/components/app/load-allowance-notice";
import { listLoads } from "@/lib/loads";
import { loadAllowanceNotice, organizationPlanAccess } from "@/lib/plans";
import { requireTenantPage } from "@/lib/request-context";
import { DriverLoadsView } from "../drivers/loads/driver-loads-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Loads · RIO GPS" };

export default async function LoadsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await requireTenantPage("/loads");
  const { ctx } = rc;
  const locked = await lockedPageFor(ctx, "loads", "Loads", "The driver gets a link and shares their location");
  if (locked) return locked;
  if (!contextHasPermission(ctx, "loads.read")) redirect("/dashboard");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  // Carriers have no Loads menu: their loads live under Drivers & loads (Drivers | Loads, A09L).
  if (contextHasPermission(ctx, "vehicles.read") && (await organizationPlanAccess(ctx.organizationId))?.loadsInMenu === false) {
    redirect(q ? `/drivers/loads?q=${encodeURIComponent(q)}` : "/drivers/loads");
  }
  const canWrite = contextHasPermission(ctx, "loads.write");
  const [loads, allowance] = await Promise.all([listLoads(ctx.organizationId, { filter: "all", q }), canWrite ? loadAllowanceNotice(ctx.organizationId) : Promise.resolve(null)]);
  // Same list as Drivers -> Loads (A09L), for any carrier's drivers: chips, week, progress, ETA, docs, popups.
  return (
    <DriverLoadsView
      broker={{ orgName: rc.orgName }}
      loads={loads}
      q={q}
      canManageEmails={contextHasPermission(ctx, "organization.manage")}
      canWrite={canWrite}
      notice={allowance ? <LoadAllowanceNotice allowance={allowance} planLink={contextHasPermission(ctx, "billing.read")} /> : undefined}
    />
  );
}
