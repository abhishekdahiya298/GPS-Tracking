import { redirect } from "next/navigation";
import { previousPeriod } from "@/lib/plan-format";
import { periodOf, PeriodSchema, usageStatement } from "@/lib/plans";
import { getRequestContext } from "@/lib/request-context";
import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import { BillingView } from "./billing-view";
import { listInvoices } from "@/lib/invoices";

export const dynamic = "force-dynamic";
export const metadata = { title: "Usage & billing · RIO GPS" };

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const rc = await getRequestContext();
  if (rc.status === "unauthenticated") redirect("/login?next=/admin/billing");
  if (!rc.user.isSuperAdmin) redirect("/dashboard");
  const current = periodOf(new Date(), "UTC");
  const asked = PeriodSchema.safeParse((await searchParams).month);
  const month = asked.success && asked.data <= current ? asked.data : current;
  const months = Array.from({ length: 12 }, (_, i) => previousPeriod(current, i));
  const all = (await usageStatement(month)).filter((l) => l.plan || l.loadsUsed > 0 || l.trackers > 0);
  // Archived customers aren't billed; they're left out of the statement (and its CSV).
  const lines = all.filter((l) => l.billed);
  // The last six months up to the chosen one, for the trend chart, and what each customer's SIMs cost us.
  const trendMonths = Array.from({ length: 6 }, (_, i) => previousPeriod(month, 5 - i));
  const [trend, sims] = await Promise.all([
    Promise.all(trendMonths.map(async (m) => ({ month: m, totalCents: (await usageStatement(m)).filter((l) => l.billed).reduce((t, l) => t + l.amounts.totalCents, 0) }))),
    getDb().execute<{ organization_id: string; cents: number }>(sql`
      select d.organization_id, coalesce(sum(s.monthly_cost_cents), 0)::int as cents
      from sim_cards s join gps_devices d on d.id = s.device_id
      where s.status = 'active' and d.organization_id is not null group by d.organization_id`)
  ]);
  const simCents = Object.fromEntries(sims.map((r) => [r.organization_id, r.cents]));
  const invoices = await listInvoices(month);
  return <BillingView month={month} months={months} current={month === current} lines={lines} archived={all.length - lines.length} trend={trend} simCents={simCents} invoices={invoices} />;
}
