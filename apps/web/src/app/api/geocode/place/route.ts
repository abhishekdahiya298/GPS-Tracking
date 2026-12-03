import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { AppError, errorResponse, NotFoundError } from "@/lib/errors";
import { googlePlaceDetails } from "@/lib/google-maps";
import { orgMapAccess } from "@/lib/org-map-settings";
import { assertRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** Google package: the address and position of a picked Google suggestion (?id=&session=). */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.write");
    await assertRateLimit("geoplace", ctx.userId, 60, 60, "Too many address searches. Wait a minute and try again.");
    if (!(await orgMapAccess(ctx.organizationId)).google) throw new AppError("FEATURE_LOCKED", 403, "Google search isn't switched on for your company.");
    const sp = new URL(request.url).searchParams;
    const session = sp.get("session");
    const place = await googlePlaceDetails(sp.get("id") ?? "", session && /^[A-Za-z0-9-]{8,64}$/.test(session) ? session : null, { organizationId: ctx.organizationId, userId: ctx.userId });
    if (!place) throw new NotFoundError("That place couldn't be found. Try another result.");
    return NextResponse.json({ place }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "geocode.place" });
  }
}
