import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { getTruckRoute, planTruckRoute } from "@/lib/truck-routes";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** The load's saved truck-safe route ({ route: null } when none was planned yet). */
export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.read");
    return NextResponse.json({ route: await getTruckRoute(ctx.organizationId, (await params).id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "loads.truck_route.get" });
  }
}

/** Plans the truck-safe route pickup → delivery (HERE). { fresh: true } plans again. */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.write");
    const body = parseOrThrow(z.object({ fresh: z.boolean().optional() }), (await readJson(request).catch(() => ({}))) ?? {});
    return NextResponse.json({ route: await planTruckRoute(ctx, (await params).id, body, requestMeta(request)) });
  } catch (err) {
    return errorResponse(err, { route: "loads.truck_route.plan" });
  }
}
