import { NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/authz";
import { errorResponse } from "@/lib/errors";
import { GOOGLE_STYLES, googleStyleJson, tileSession, type GoogleStyle } from "@/lib/google-maps";
import { meter } from "@/lib/map-usage";
import { orgMapAccess } from "@/lib/org-map-settings";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

const FALLBACK = "https://tiles.openfreemap.org/styles/liberty";

/**
 * Google package: the MapLibre style for Google's map or satellite picture (a fresh tile session,
 * the browser key, our label fonts). Anyone without the package, or when Google can't be reached,
 * is sent to the free Streets style, so a map never breaks.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    const id = (await params).id as GoogleStyle;
    const browserKey = process.env.RIO_GOOGLE_MAPS_BROWSER_KEY;
    if (!(GOOGLE_STYLES as readonly string[]).includes(id) || !browserKey || !(await orgMapAccess(ctx.organizationId)).google) return NextResponse.redirect(FALLBACK, 302);
    const s = await tileSession(id).catch(() => null);
    if (!s) return NextResponse.redirect(FALLBACK, 302);
    meter({ organizationId: ctx.organizationId, userId: ctx.userId }, "google", "web_map_load");
    return NextResponse.json(googleStyleJson(id, s.session, browserKey), { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "maps.style" });
  }
}
