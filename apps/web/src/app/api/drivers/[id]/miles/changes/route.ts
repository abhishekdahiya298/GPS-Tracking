import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { changeMileLeg, MileChangeInput } from "@/lib/driver-miles-changes";
import { requireFeature } from "@/lib/entitlements";
import { errorResponse, NotFoundError } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** POST /api/drivers/{id}/miles/changes {loadId, kind, fromLoadId?, action, value?, reason}  (miles.manage) */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "miles.manage");
    requireFeature(ctx, "loads");
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) throw new NotFoundError("Driver not found");
    const input = parseOrThrow(MileChangeInput, await readJson(request));
    return NextResponse.json(await changeMileLeg(ctx, id, input, requestMeta(request)), { status: 201 });
  } catch (err) {
    return errorResponse(err, { route: "drivers.miles.change" });
  }
}
