import type { ReactNode } from "react";
import { tabGroup } from "@/components/app/nav-config";
import { PageTabsProvider } from "@/components/app/page-tabs";
import { getFeatureRules } from "@/lib/entitlements";
import { getRequestContext } from "@/lib/request-context";

/**
 * Drivers and Loads share one menu item; their tabs sit under the page header, the same tab bar
 * as Vehicles, Alerts, Reports and Settings (page-tabs). The Loads tab only shows when the plan
 * and role allow loads.
 */
export default async function GroupLayout({ children }: { children: ReactNode }) {
  const rc = await getRequestContext();
  if (rc.status !== "ok") return <>{children}</>;
  const group = tabGroup("drivers", rc.ctx, await getFeatureRules());
  return <PageTabsProvider group={{ ...group, tabs: group.tabs.filter((t) => !("locked" in t && t.locked)) }}>{children}</PageTabsProvider>;
}
