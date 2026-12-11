import { NextResponse } from "next/server";
import { requireAuthenticatedUser, resolveTenantContext } from "@/lib/authz";
import { errorResponse, ValidationError } from "@/lib/errors";
import { assertRateLimit } from "@/lib/rate-limit";
import { reverseGeocode } from "@/lib/reverse-geocode";

export const dynamic = "force-dynamic";

/**
 * Street address for a position: ?lat=&lon=. Any signed-in member (app and website), and platform
 * admins in the console (Console → All drivers), who have no company of their own: their lookups
 * are counted to no company. 240 a minute each.
 */
export async function GET(request: Request) {
  try {
    const user = await requireAuthenticatedUser(request);
    // A platform admin without a "View as customer" company still gets addresses (no company data is read).
    const tenant = resolveTenantContext(user).then((ctx) => ({ organizationId: ctx.organizationId as string | null, userId: ctx.userId }));
    const owner = user.isSuperAdmin ? await tenant.catch(() => ({ organizationId: null, userId: user.userId })) : await tenant;
    await assertRateLimit("revgeo", user.userId, 240, 60, "Too many address lookups. Wait a minute and try again.");
    const p = new URL(request.url).searchParams;
    const lat = Number(p.get("lat"));
    const lon = Number(p.get("lon"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new ValidationError("Choose a place on the map first (latitude and longitude are missing).");
    const result = await reverseGeocode(lat, lon, fetch, undefined, owner);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, max-age=3600" } });
  } catch (err) {
    return errorResponse(err, { route: "geocode.reverse" });
  }
}
