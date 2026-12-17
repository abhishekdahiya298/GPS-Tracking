import { contextHasPermission } from "@rio-gps/core";
import { addDays, dateFormatter, startOfLocalDay } from "@rio-gps/core/timezones";
import { redirect } from "next/navigation";
import { driverMilesReport } from "@/lib/driver-miles";
import { featureGate } from "@/lib/entitlements";
import { requireTenantPage } from "@/lib/request-context";
import { DriverMilesView } from "./driver-miles-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Drivers · Miles · RIO GPS" };

/** Drivers → Miles: loaded and empty miles per driver from map distance (packages/core driver-miles). */
export default async function DriverMilesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await requireTenantPage("/drivers/miles");
  const { ctx } = rc;
  if (!contextHasPermission(ctx, "loads.read") || (await featureGate(ctx, "loads")) !== "open") redirect("/drivers");
  // This month so far, in the company's zone.
  const today = dateFormatter(rc.timeZone).dayKey(Date.now());
  // ?from=&to= (local days) come back from a driver's statement; else this month so far.
  const sp = await searchParams;
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const fromDay = typeof sp.from === "string" && DAY.test(sp.from) ? sp.from : `${today.slice(0, 8)}01`;
  const toDay = typeof sp.to === "string" && DAY.test(sp.to) && sp.to >= fromDay ? sp.to : today;
  const report = await driverMilesReport(ctx.organizationId, { from: startOfLocalDay(fromDay, rc.timeZone).toISOString(), to: startOfLocalDay(addDays(toDay, 1), rc.timeZone).toISOString() });
  return <DriverMilesView initial={report} initialDays={[fromDay, toDay]} />;
}
