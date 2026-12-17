import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { reopenMilePeriod, ReopenInput } from "@/lib/driver-miles-changes";
import { requireFeature } from "@/lib/entitlements";
import { errorResponse, NotFoundError } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; pid: string }> };

/** POST /api/drivers/{id}/miles/periods/{pid}/reopen {reason}  (miles.manage) */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "miles.manage");
    requireFeature(ctx, "loads");
    const { id, pid } = await params;
    if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(pid).success) throw new NotFoundError("Period not found");
    const { reason } = parseOrThrow(ReopenInput, await readJson(request));
    return NextResponse.json({ period: await reopenMilePeriod(ctx, id, pid, reason, requestMeta(request)) });
  } catch (err) {
    return errorResponse(err, { route: "drivers.miles.reopen" });
  }
}
