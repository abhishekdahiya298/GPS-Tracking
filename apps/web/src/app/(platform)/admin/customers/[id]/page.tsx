import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getCustomerDetail } from "@/lib/customers";
import { currentUsage, customerPlanHistory, listPlans } from "@/lib/plans";
import { getRequestContext } from "@/lib/request-context";
import { CustomerDetailView } from "./customer-detail";
import { addonKeys, getMapsSettings } from "@/lib/maps-settings";
import { monthRange, orgMonthTotals } from "@/lib/map-usage";
import { orgMapAccess } from "@/lib/org-map-settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Customer · RIO GPS" };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const rc = await getRequestContext();
  if (rc.status === "unauthenticated") redirect("/login?next=/admin/customers");
  if (!rc.user.isSuperAdmin) redirect("/dashboard");
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const period = new Date().toISOString().slice(0, 7);
  const [detail, history, usage, plans, access, mapUse, platform] = await Promise.all([getCustomerDetail(id), customerPlanHistory(id), currentUsage(id), listPlans(), orgMapAccess(id), orgMonthTotals(id, period), getMapsSettings()]);
  if (!detail) notFound();
  const { settings, ...rest } = access;
  const maps = { settings, access: rest, usage: mapUse, monthLastDay: monthRange(period).to, platformTruckRouting: platform.truckRouting, keys: addonKeys() };
  return <CustomerDetailView c={detail} billing={{ history, usage, plans }} maps={maps} />;
}
