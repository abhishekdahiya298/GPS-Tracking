import { getDb } from "@rio-gps/db";
import { sql } from "drizzle-orm";
import type { ReactNode } from "react";
import { tabGroup } from "@/components/app/nav-config";
import { PageTabsProvider } from "@/components/app/page-tabs";
import { getFeatureRules } from "@/lib/entitlements";
import { getRequestContext } from "@/lib/request-context";

/**
 * Drivers and Loads share one menu item; their tabs sit under the page header, the same tab bar
 * as Vehicles, Alerts, Reports and Settings (page-tabs). The Loads tab only shows when the plan
 * and role allow loads. Each tab shows its count (active drivers, loads in progress).
 */
export default async function GroupLayout({ children }: { children: ReactNode }) {
  const rc = await getRequestContext();
  if (rc.status !== "ok") return <>{children}</>;
  const group = tabGroup("drivers", rc.ctx, await getFeatureRules());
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
