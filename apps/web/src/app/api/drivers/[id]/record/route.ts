import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { contextHasPermission } from "@rio-gps/core";
import { driverRecord } from "@/lib/drivers";
import { errorResponse, NotFoundError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** A driver's vehicle history, last 7 days and newest 30 loads (scoped to the caller's organization). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) throw new NotFoundError("Driver not found");
    // Loads only for people who may see loads on a plan that has them (the phone's driver page shows the history).
    const canLoads = contextHasPermission(ctx, "loads.read") && !ctx.lockedFeatures?.includes("loads");
    return NextResponse.json(await driverRecord(ctx.organizationId, id, new Date(), { loads: canLoads ? 30 : 0 }), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "drivers.record" });
  }
}
