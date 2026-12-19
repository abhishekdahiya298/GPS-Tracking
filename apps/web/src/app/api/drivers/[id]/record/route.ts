import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { contextHasPermission } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, eq } from "drizzle-orm";
import { driverRecord } from "@/lib/drivers";
import { errorResponse, NotFoundError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/**
 * A driver's vehicle history, last 7 days and newest loads (scoped to the caller's organization).
 * `?loads=N` asks for up to N loads (default 30, at most 500): the phone's "All loads" list (2026-12-19).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) throw new NotFoundError("Driver not found");
    // Another company's driver id is "not found", never an empty record.
    const [own] = await getDb().select({ id: schema.drivers.id }).from(schema.drivers).where(and(eq(schema.drivers.id, id), eq(schema.drivers.organizationId, ctx.organizationId))).limit(1);
    if (!own) throw new NotFoundError("Driver not found");
    // Loads only for people who may see loads on a plan that has them (the phone's driver page shows the history).
    const canLoads = contextHasPermission(ctx, "loads.read") && !ctx.lockedFeatures?.includes("loads");
    const asked = Number(new URL(request.url).searchParams.get("loads"));
    const want = Number.isInteger(asked) && asked > 0 ? Math.min(asked, 500) : 30;
    return NextResponse.json(await driverRecord(ctx.organizationId, id, new Date(), { loads: canLoads ? want : 0 }), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "drivers.record" });
  }
}
