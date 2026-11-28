import type { ReactNode } from "react";
import { settingsTabs } from "@/components/app/nav-config";
import { getRequestContext } from "@/lib/request-context";
import { SettingsTabs } from "./settings-tabs";

/**
 * Settings is one item in the side menu; Company, Team, Plan & billing and My account are tabs.
 * Each page keeps its own permission check; the tabs only list what the person may open.
 */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const rc = await getRequestContext();
  const tabs = rc.status === "ok" ? settingsTabs(rc.ctx) : [];
  return (
    <>
      {tabs.length > 1 && <SettingsTabs tabs={tabs} />}
      {children}
    </>
  );
}
