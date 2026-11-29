import type { ReactNode } from "react";
import { tabGroup } from "@/components/app/nav-config";
import { PageTabsProvider } from "@/components/app/page-tabs";
import { getFeatureRules } from "@/lib/entitlements";
import { getRequestContext } from "@/lib/request-context";

/** Vehicles, GPS devices, Maintenance and Renewals share one menu item; their tabs sit under the page header (C18 / page-tabs). */
export default async function GroupLayout({ children }: { children: ReactNode }) {
  const rc = await getRequestContext();
  if (rc.status !== "ok") return <>{children}</>;
  const group = tabGroup("fleet", rc.ctx, await getFeatureRules());
  return <PageTabsProvider group={group}>{children}</PageTabsProvider>;
}
