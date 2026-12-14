import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { getLoad, LoadActionSchema, setLoadArchived, setLoadOutcome, setLoadStage } from "@/lib/loads";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";

/**
 * { action: "delivered" | "cancel", reason? }: ends the load by hand; tracking stops.
 * { action: "stage", stage }: sets heading to pickup / at pickup / in transit / at delivery by hand; tracking carries on.
 * { action: "archive" | "restore" }: takes a finished load off the everyday lists, or brings it back.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.write");
    const { id } = await params;
    const body = parseOrThrow(LoadActionSchema, await readJson(request));
    if (body.action === "archive" || body.action === "restore") await setLoadArchived(ctx, id, body.action === "archive", requestMeta(request));
    else if (body.action === "stage") await setLoadStage(ctx, id, body.stage!, requestMeta(request));
    else await setLoadOutcome(ctx, id, body.action, requestMeta(request), new Date(), body.reason);
    return NextResponse.json(await getLoad(ctx.organizationId, id));
  } catch (err) {
    return errorResponse(err, { route: "loads.status" });
  }
}
