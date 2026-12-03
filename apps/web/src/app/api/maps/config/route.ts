import { NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/authz";
import { errorResponse } from "@/lib/errors";
import { getMapsSettings, phoneMapConfig } from "@/lib/maps-settings";
import { orgMapAccess } from "@/lib/org-map-settings";

export const dynamic = "force-dynamic";

/** What the phone app needs to know about maps: whether addresses are on, the default map look and the default map icons. */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const [s, access] = await Promise.all([getMapsSettings(), orgMapAccess(ctx.organizationId)]);
    // The Google package puts Google Maps on iPhone too (Google results must stay on Google maps).
    const phone = phoneMapConfig(access.google ? { ...s, iosMap: "google", androidMap: "google" } : s);
    return NextResponse.json({ addresses: s.addressProvider !== "off", mapStyle: s.mapStyle, iconStyle: s.iconStyle, iconColor: s.iconColor, ...phone, mapPackage: access.mapPackage, google: access.google, truckRouting: access.truckRouting }, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (err) {
    return errorResponse(err, { route: "maps.config" });
  }
}
