import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import type { ReactNode } from "react";
import { tabGroup } from "@/components/app/nav-config";
import { PageTabsProvider } from "@/components/app/page-tabs";
import { loadsOwnMenu } from "@rio-gps/core";
import { organizationPlanAccess } from "@/lib/plans";
import { getFeatureRulesOnce, getRequestContext } from "@/lib/request-context";

/**
 * Drivers and Loads share one menu item; their tabs sit under the page header, the same tab bar
 * as Vehicles, Alerts, Reports and Settings (page-tabs). The Loads tab only shows when the plan
 * and role allow loads. Each tab shows its count (active drivers, loads in progress).
 */
export default async function GroupLayout({ children }: { children: ReactNode }) {
  const rc = await getRequestContext();
  if (rc.status !== "ok") return <>{children}</>;
  const [rules, plan] = await Promise.all([getFeatureRulesOnce(), organizationPlanAccess(rc.ctx.organizationId)]);
  const own = plan ? loadsOwnMenu(plan.menuLayout) : false;
  const g = tabGroup("drivers", rc.ctx, rules);
  // Loads on its own menu item: this page is Drivers · Miles.
  const group = own ? { ...g, title: "Drivers", tabs: g.tabs.filter((t) => t.href !== "/drivers/loads") } : g;
  const tabs = group.tabs.filter((t) => !("locked" in t && t.locked));
  if (tabs.length < 2) return <PageTabsProvider group={{ ...group, tabs }}>{children}</PageTabsProvider>;
  // One small query for both numbers.
  const [c] = await getDb().execute<{ drivers: number; loads: number }>(sql`
    select
      (select count(*)::int from drivers where organization_id = ${rc.ctx.organizationId} and status = 'active') as drivers,
      (select count(*)::int from loads where organization_id = ${rc.ctx.organizationId} and status not in ('delivered', 'cancelled', 'declined')) as loads`);
  const count: Record<string, number> = { "/drivers": Number(c?.drivers ?? 0), "/drivers/loads": Number(c?.loads ?? 0) };
  return <PageTabsProvider group={{ ...group, tabs: tabs.map((t) => ({ ...t, count: count[t.href] })) }}>{children}</PageTabsProvider>;
}
