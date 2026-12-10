import { lockedPageFor } from "@/lib/plan-gate";
import { contextHasPermission } from "@rio-gps/core";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireAuthenticatedUserFromHeaders, resolveTenantContext } from "@/lib/authz";
import { AppError } from "@/lib/errors";
import { listDevices } from "@/lib/vehicles";
import { TripReports } from "./trip-reports";
import { reportDeviceOptions } from "@/lib/report-devices";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trip reports · RIO GPS" };

export default async function ReportsPage() {
  let ctx;
  try {
    ctx = await resolveTenantContext(await requireAuthenticatedUserFromHeaders(await headers()));
  } catch (err) {
    if (err instanceof AppError && err.status === 401) redirect("/login?next=/reports");
    if (err instanceof AppError && err.status === 403) redirect("/dashboard");
    throw err;
  }
  const locked = await lockedPageFor(ctx, "reports", "Reports", "Mileage, stops, idling and trips");
  if (locked) return locked;
  if (!contextHasPermission(ctx, "history.read")) redirect("/dashboard");
  const devices = reportDeviceOptions(await listDevices(ctx.organizationId), { markInactive: true });
  return <TripReports devices={devices} canSchedule={contextHasPermission(ctx, "reports.manage")} />;
}
