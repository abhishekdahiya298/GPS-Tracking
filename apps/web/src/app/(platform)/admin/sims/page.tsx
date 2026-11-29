import { redirect } from "next/navigation";
import { parseListQuery } from "@/lib/fleet-list";
import { getRequestContext } from "@/lib/request-context";
import { isHologramConfigured, lastHologramSync } from "@/lib/hologram";
import { listSims, SimListQuery } from "@/lib/sims";
import { usageOverview, type UsageOverview } from "@/lib/sim-usage";
import { SimsView } from "./sims-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "SIM cards · RIO GPS" };

export default async function SimsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await getRequestContext();
  if (rc.status === "unauthenticated") redirect("/login?next=/admin/sims");
  if (!rc.user.isSuperAdmin) redirect("/dashboard");
  const q = parseListQuery(SimListQuery, await searchParams);
  const [data, lastSync, usage] = await Promise.all([
    listSims(q),
    lastHologramSync(),
    usageOverview().catch((err: unknown): UsageOverview => ({ byIccid: {}, totals: { sims: 0, monthBytes: 0, monthCostCents: 0, projectedMonthCostCents: 0, last7Bytes: 0 }, top: [], errors: [err instanceof Error ? err.message : "Usage not available"], at: null }))
  ]);
  return <SimsView data={data} query={q} hologram={{ configured: isHologramConfigured(), lastSync }} usage={usage} />;
}
