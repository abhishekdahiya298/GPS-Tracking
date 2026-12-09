import { contextHasPermission } from "@rio-gps/core";
import { redirect } from "next/navigation";
import { zoneLabel } from "@rio-gps/core/timezones";
import { PageHeader } from "@/components/app/page-header";
import { getOrgSettings } from "@/lib/organization";
import { requireTenantPage } from "@/lib/request-context";
import { MapDisplayCard } from "./map-display-card";
import { PaperworkCard } from "./paperwork-card";
import { featureGate } from "@/lib/entitlements";
import { getPaperworkSettings } from "@/lib/paperwork";
import { OrgSettingsForm } from "./org-settings-form";
import { CompanySettings } from "./company-settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings · RIO GPS" };

export default async function OrganizationSettingsPage() {
  const rc = await requireTenantPage("/settings/organization");
  if (!contextHasPermission(rc.ctx, "organization.manage")) redirect("/dashboard");
  const [settings, loadsOpen] = await Promise.all([getOrgSettings(rc.ctx.organizationId), featureGate(rc.ctx, "loads").then((g) => g === "open")]);
  const paperwork = loadsOpen ? await getPaperworkSettings(rc.ctx.organizationId) : null;
  return (
    <>
      <PageHeader title="Settings" description="Company-wide choices. They apply to everyone in your company." />
      <CompanySettings
        basics={<OrgSettingsForm name={settings.name} initial={{ unitSystem: settings.unitSystem, timeZone: settings.timeZone, timeFormat: settings.timeFormat }} />}
        map={<MapDisplayCard initial={settings.mapPrefs} />}
        paperwork={paperwork ? <PaperworkCard initial={paperwork} /> : null}
        summary={{
          units: settings.unitSystem === "metric" ? "Kilometres" : "Miles",
          zone: zoneLabel(settings.timeZone).split(":")[0]!.split("(")[0]!.trim(),
          clock: settings.timeFormat === "24h" ? "24-hour" : "12-hour",
          map: [{ photo: "3D photo", pin: "3D pin", circle: "Circle", square: "Square", top: "Top view" }[settings.mapPrefs.iconStyle as string] ?? "Icons", settings.mapPrefs.labels ? "names on" : "names off"].join(" · "),
          paperwork: paperwork ? `${paperwork.items.filter((i) => i.mode === "required").length} required · packet ${paperwork.sendWhen === "manual" ? "sent by hand" : paperwork.sendWhen === "complete" ? "when complete" : "on delivery"}` : null
        }}
      />
    </>
  );
}
