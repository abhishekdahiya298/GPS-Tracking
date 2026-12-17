import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { requestMeta } from "@/lib/request-meta";
import { requireCarrierVehicle, restoreVehicleDocument } from "@/lib/vehicle-documents";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; docId: string }> };

/** POST: bring a vehicle document back from the trash (within 30 days). */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    requirePermission(ctx, "documents.delete");
    const { id, docId } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    await restoreVehicleDocument(ctx, id, docId, requestMeta(request));
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_documents.restore" });
  }
}
