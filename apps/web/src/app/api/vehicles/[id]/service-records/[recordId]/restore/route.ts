import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { requestMeta } from "@/lib/request-meta";
import { requireCarrierVehicle } from "@/lib/vehicle-documents";
import { restoreServiceRecord } from "@/lib/vehicle-service";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; recordId: string }> };

/** POST: bring a service record (and its invoice or receipt) back from the trash (within 30 days). */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    requirePermission(ctx, "documents.delete");
    const { id, recordId } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    await restoreServiceRecord(ctx.organizationId, id, recordId, ctx.userId, requestMeta(request));
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_service.restore" });
  }
}
