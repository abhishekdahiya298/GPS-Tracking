import { contextHasPermission } from "@rio-gps/core";
import { addDays, dateFormatter, startOfLocalDay } from "@rio-gps/core/timezones";
import { notFound, redirect } from "next/navigation";
import { driverStatement } from "@/lib/driver-miles-changes";
import { featureGate } from "@/lib/entitlements";
import { NotFoundError } from "@/lib/errors";
import { requireTenantPage } from "@/lib/request-context";
import { StatementView } from "./statement-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Driver miles · RIO GPS" };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;

/** One driver's miles statement (owner, 2026-12-17): legs, office changes, closed periods, history. ?from=&to= are local days. */
export default async function DriverStatementPage({ params, searchParams }: { params: Promise<{ driverId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { driverId } = await params;
  const rc = await requireTenantPage(`/drivers/miles/${driverId}`);
  const { ctx } = rc;
  if (!contextHasPermission(ctx, "loads.read") || (await featureGate(ctx, "loads")) !== "open") redirect("/drivers");
  if (!UUID.test(driverId)) notFound();
  const sp = await searchParams;
  const today = dateFormatter(rc.timeZone).dayKey(Date.now());
  const f = typeof sp.from === "string" && DAY.test(sp.from) ? sp.from : `${today.slice(0, 8)}01`;
  const t = typeof sp.to === "string" && DAY.test(sp.to) && sp.to >= f ? sp.to : today;
  try {
    const s = await driverStatement(ctx.organizationId, driverId, { from: startOfLocalDay(f, rc.timeZone).toISOString(), to: startOfLocalDay(addDays(t, 1), rc.timeZone).toISOString() });
    return <StatementView initial={s} days={[f, t]} canManage={contextHasPermission(ctx, "miles.manage")} />;
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
}
