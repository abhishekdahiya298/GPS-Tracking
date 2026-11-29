import type { ReactNode } from "react";
import { tabGroup } from "@/components/app/nav-config";
import { PageTabsProvider } from "@/components/app/page-tabs";
import { getFeatureRules } from "@/lib/entitlements";
import { getRequestContext } from "@/lib/request-context";

/** Reports and Emailed reports share one menu item; their tabs sit under the page header (C18 / page-tabs). */
export default async function GroupLayout({ children }: { children: ReactNode }) {
  const rc = await getRequestContext();
  if (rc.status !== "ok") return <>{children}</>;
  const group = tabGroup("reports", rc.ctx, await getFeatureRules());
  return <PageTabsProvider group={group}>{children}</PageTabsProvider>;
}
