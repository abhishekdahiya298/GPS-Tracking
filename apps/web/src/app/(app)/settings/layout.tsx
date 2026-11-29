import type { ReactNode } from "react";
import { tabGroup } from "@/components/app/nav-config";
import { PageTabsProvider } from "@/components/app/page-tabs";
import { getRequestContext } from "@/lib/request-context";

/**
 * Settings is one item in the side menu; Company, Team, Plan & billing and My account are tabs
 * under the page header. Each page keeps its own permission check; the tabs only list what the
 * person may open.
 */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const rc = await getRequestContext();
  if (rc.status !== "ok") return <>{children}</>;
  return <PageTabsProvider group={tabGroup("settings", rc.ctx)}>{children}</PageTabsProvider>;
}
