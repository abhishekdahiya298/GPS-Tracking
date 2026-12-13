import { PERMISSIONS, contextHasPermission } from "@rio-gps/core";
import { NextResponse } from "next/server";
import { requireTenantContext } from "@/lib/authz";
import { planAccessFor } from "@/lib/entitlements";
import { errorResponse } from "@/lib/errors";

export const dynamic = "force-dynamic";

/**
 * GET /api/plan: the caller's company plan, locks, limits and usage (any member; the app uses it too),
 * and what the caller may do (`permissions`), so the phone app hides buttons a role can't use
 * (a Viewer gets no New load or Edit). The server still checks every write.
 */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    return NextResponse.json({ plan: await planAccessFor(ctx.organizationId), permissions: PERMISSIONS.filter((p) => contextHasPermission(ctx, p)) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "plan.get" });
  }
}
