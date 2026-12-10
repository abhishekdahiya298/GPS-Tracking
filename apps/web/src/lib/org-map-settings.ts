import { mapAccess, orgMapSettingsOf, overCap, type MapAccess, type OrgMapSettings } from "@rio-gps/core/map-packages";
import { isDateOnly } from "@rio-gps/core/dates";
import type { MapItem, MapProvider } from "@rio-gps/core/map-usage";
import { getDb, schema } from "@rio-gps/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { writeAudit } from "./audit";
import { AppError, NotFoundError } from "./errors";
import { addonKeys, getMapsSettings } from "./maps-settings";
import { orgMonthCount } from "./map-usage";

/**
 * A company's map package and add-ons (Console → Customers → Maps). No row = platform defaults.
 */
export async function getOrgMapSettings(organizationId: string): Promise<OrgMapSettings> {
  const [row] = await getDb().select().from(schema.organizationMapSettings).where(eq(schema.organizationMapSettings.organizationId, organizationId)).limit(1);
  return orgMapSettingsOf(row ?? null);
}

/** What the company can use now (package, Google, truck routing), from its settings, the platform switch and the server keys. */
export async function orgMapAccess(organizationId: string): Promise<MapAccess & { settings: OrgMapSettings }> {
  const [settings, platform] = await Promise.all([getOrgMapSettings(organizationId), getMapsSettings()]);
  const keys = addonKeys();
  return { ...mapAccess({ truckRouting: platform.truckRouting, hereKey: keys.here, googleKey: keys.google && keys.googleBrowser }, settings), settings };
}

export const OrgMapSettingsInput = z.object({
  mapPackage: z.enum(["standard", "google"]),
  truckRouting: z.enum(["inherit", "on", "off"]),
  freeUntil: z
    .string()
    .refine(isDateOnly, "Use a date like 2027-03-31")
    .nullish()
    .transform((v) => v ?? null),
  monthlyCaps: z.record(z.string(), z.coerce.number().int().min(0).max(100_000_000)).default({}),
  prices: z.record(z.string(), z.coerce.number().int().min(0).max(10_000_000)).default({})
});

export async function setOrgMapSettings(actorUserId: string, organizationId: string, input: z.infer<typeof OrgMapSettingsInput>, meta: { ipAddress: string | null; userAgent: string | null }): Promise<OrgMapSettings> {
  const [org] = await getDb().select({ id: schema.organizations.id }).from(schema.organizations).where(eq(schema.organizations.id, organizationId)).limit(1);
  if (!org) throw new NotFoundError("Customer not found");
  const clean = orgMapSettingsOf(input);
  const values = { mapPackage: clean.mapPackage, truckRouting: clean.truckRouting, freeUntil: clean.freeUntil, monthlyCaps: clean.monthlyCaps, prices: clean.prices, updatedBy: actorUserId, updatedAt: new Date() };
  await getDb()
    .insert(schema.organizationMapSettings)
    .values({ organizationId, ...values })
    .onConflictDoUpdate({ target: schema.organizationMapSettings.organizationId, set: values });
  await writeAudit({ action: "platform.customer_maps_updated", actorUserId, organizationId, targetType: "organization", targetId: organizationId, metadata: { ...clean }, ...meta });
  return clean;
}

export class MapCapReachedError extends AppError {
  constructor(what: string) {
    super("LIMIT_REACHED", 403, `Your company has used this month's ${what}. It starts again next month, or ask RIO to raise the limit.`);
  }
}

/** Refuses when the company's monthly cap for this item is used up. */
export async function assertUnderCap(organizationId: string, settings: OrgMapSettings, provider: MapProvider, item: MapItem, what: string): Promise<void> {
  if (settings.monthlyCaps[`${provider}.${item}`] === undefined) return;
  if (overCap(settings, provider, item, await orgMonthCount(organizationId, provider, item))) throw new MapCapReachedError(what);
}
