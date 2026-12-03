import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { errorResponse } from "@/lib/errors";
import { geocode, suggestPlaces } from "@/lib/geocode";
import { googleAutocomplete } from "@/lib/google-maps";
import { orgMapAccess } from "@/lib/org-map-settings";
import { assertRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Address search for load stops: ?q=. Signed-in users who can create loads; 30 per minute each.
 * ?suggest=1 answers while typing (120 per minute) when a type-ahead service is set up.
 */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.write");
    const sp = new URL(request.url).searchParams;
    const q = sp.get("q") ?? "";
    if (sp.get("suggest") === "1") {
      await assertRateLimit("geosuggest", ctx.userId, 120, 60, "Too many address searches. Wait a minute and try again.");
      const near = /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(sp.get("near") ?? "");
      const nearPt = near ? { latitude: Number(near[1]), longitude: Number(near[2]) } : null;
      const owner = { organizationId: ctx.organizationId, userId: ctx.userId };
      // Google package: Google's place search (businesses like Google Maps). Its maps are Google too.
      const session = sp.get("session") ?? "";
      if (q.trim().length >= 3 && /^[A-Za-z0-9-]{8,64}$/.test(session) && (await orgMapAccess(ctx.organizationId)).google) {
        const google = await googleAutocomplete(q.trim().slice(0, 120), session, nearPt, owner).catch(() => []);
        if (google.length) return NextResponse.json({ live: true, results: [], google }, { headers: { "Cache-Control": "private, max-age=300" } });
      }
      return NextResponse.json(await suggestPlaces(q, fetch, undefined, nearPt, owner), { headers: { "Cache-Control": "private, max-age=300" } });
    }
    await assertRateLimit("geocode", ctx.userId, 30, 60, "Too many address searches. Wait a minute and try again.");
    return NextResponse.json({ results: await geocode(q, fetch, { organizationId: ctx.organizationId, userId: ctx.userId }) }, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (err) {
    return errorResponse(err, { route: "geocode" });
  }
}
