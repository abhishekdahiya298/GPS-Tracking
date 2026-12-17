import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { closeMilePeriod, ClosePeriodInput } from "@/lib/driver-miles-changes";
import { requireFeature } from "@/lib/entitlements";
import { errorResponse, NotFoundError } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** POST /api/drivers/{id}/miles/periods {from, to, note?}: close a paid period (miles.manage). */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "miles.manage");
    requireFeature(ctx, "loads");
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) throw new NotFoundError("Driver not found");
    const period = await closeMilePeriod(ctx, id, parseOrThrow(ClosePeriodInput, await readJson(request)), requestMeta(request));
    return NextResponse.json({ period }, { status: 201 });
  } catch (err) {
    return errorResponse(err, { route: "drivers.miles.close" });
  }
}
