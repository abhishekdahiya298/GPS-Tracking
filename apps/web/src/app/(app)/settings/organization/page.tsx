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
import { InvoiceSettingsCard } from "./invoices-card";
import { LogoCard } from "./logo-card";
import { getInvoiceSettings } from "@/lib/company-invoices";
import { invoiceTermsLabel } from "@rio-gps/core";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings · RIO GPS" };

export default async function OrganizationSettingsPage() {
  const rc = await requireTenantPage("/settings/organization");
  if (!contextHasPermission(rc.ctx, "organization.manage")) redirect("/dashboard");
  const [settings, loadsOpen, invoicingOpen] = await Promise.all([getOrgSettings(rc.ctx.organizationId), featureGate(rc.ctx, "loads").then((g) => g === "open"), featureGate(rc.ctx, "invoicing").then((g) => g === "open")]);
  // Payment instructions (bank details) live here: this page is for company admins only (checked above).
  const invoices = invoicingOpen ? await getInvoiceSettings(rc.ctx.organizationId) : null;
  const paperwork = loadsOpen ? await getPaperworkSettings(rc.ctx.organizationId) : null;
  return (
    <>
      <PageHeader title="Settings" description="Company-wide choices. They apply to everyone in your company." />
      <CompanySettings
        basics={<OrgSettingsForm name={settings.name} initial={{ unitSystem: settings.unitSystem, timeZone: settings.timeZone, timeFormat: settings.timeFormat }} />}
        logo={<LogoCard name={settings.name} logoUrl={settings.logoUrl} />}
        map={<MapDisplayCard initial={settings.mapPrefs} />}
        invoices={invoices ? <InvoiceSettingsCard name={settings.name} initial={invoices} /> : null}
        paperwork={paperwork ? <PaperworkCard initial={paperwork} /> : null}
        summary={{
          units: settings.unitSystem === "metric" ? "Kilometres" : "Miles",
          zone: zoneLabel(settings.timeZone).split(":")[0]!.split("(")[0]!.trim(),
          clock: settings.timeFormat === "24h" ? "24-hour" : "12-hour",
          logo: settings.logoUrl ? "In the top bar and on invoices" : "Not added yet",
          invoices: invoices ? `Next ${invoices.nextNumberText} · ${invoiceTermsLabel(invoices.dueDays)} · ${invoices.paymentInstructions ? "payment details set" : "no payment details yet"}` : null,
          map: [{ photo: "Photo", pin: "Photo", circle: "Photo", square: "Photo", top: "Live 3D" }[settings.mapPrefs.iconStyle as string] ?? "Icons", settings.mapPrefs.labels ? "names on" : "names off"].join(" · "),
          paperwork: paperwork ? `${paperwork.items.filter((i) => i.mode === "required").length} required · packet ${paperwork.sendWhen === "manual" ? "sent by hand" : paperwork.sendWhen === "complete" ? "when complete" : "on delivery"}` : null
        }}
      />
    </>
  );
}
