import { addonCharges, mapAccess, orgMapSettingsOf } from "@rio-gps/core/map-packages";
import { getDb, schema } from "@rio-gps/db";
import { redirect } from "next/navigation";
import { z } from "zod";
import { previousPeriod } from "@/lib/plan-format";
import { PeriodSchema } from "@/lib/plans";
import { addonKeys, getMapsSettings } from "@/lib/maps-settings";
import { monthRange, usageByOrganization, usageByPerson } from "@/lib/map-usage";
import { getRequestContext } from "@/lib/request-context";
import { MapUsageView } from "./map-usage-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Map usage · RIO GPS" };

/** Console → Map usage: what map and address services cost RIO, by service, customer, person and driver. */
export default async function MapUsagePage({ searchParams }: { searchParams: Promise<{ month?: string; org?: string }> }) {
  const rc = await getRequestContext();
  if (rc.status === "unauthenticated") redirect("/login?next=/admin/map-usage");
  if (!rc.user.isSuperAdmin) redirect("/dashboard");
  const sp = await searchParams;
  const current = new Date().toISOString().slice(0, 7);
  const asked = PeriodSchema.safeParse(sp.month);
  const month = asked.success && asked.data <= current ? asked.data : current;
  const months = Array.from({ length: 12 }, (_, i) => previousPeriod(current, i));
  const orgId = z.string().uuid().safeParse(sp.org).success ? sp.org! : null;

  const [{ lines, orgs }, settingsRows, platform, people] = await Promise.all([
    usageByOrganization(month),
    getDb().select().from(schema.organizationMapSettings),
    getMapsSettings(),
    orgId ? usageByPerson(orgId, month) : Promise.resolve(null)
  ]);
  const keys = addonKeys();
  const switches = { truckRouting: platform.truckRouting, hereKey: keys.here, googleKey: keys.google && keys.googleBrowser };
  // What RIO charges each customer for map add-ons this month (Customers → Maps prices).
  const charges = Object.fromEntries(
    settingsRows.map((r) => {
      const s = orgMapSettingsOf(r);
      const used = orgs.find((o) => o.organizationId === r.organizationId)?.totals ?? [];
      // The fullest monthly cap (share used), for the "near cap" warning.
      const capUse = Math.max(0, ...Object.entries(s.monthlyCaps).map(([k, cap]) => (cap ? (used.find((u) => `${u.provider}.${u.item}` === k)?.count ?? 0) / cap : 1)));
      return [r.organizationId, { pkg: s.mapPackage, cents: addonCharges(s, mapAccess(switches, s), used, monthRange(month).to).reduce((t, c) => t + c.cents, 0), capUse }];
    })
  );
  return (
    <MapUsageView
      month={month}
      months={months}
      current={month === current}
      lines={lines}
      orgs={orgs}
      charges={charges}
      selected={orgId ? { id: orgId, name: orgs.find((o) => o.organizationId === orgId)?.name ?? "Customer", people: people ?? [] } : null}
      keys={keys}
    />
  );
}
