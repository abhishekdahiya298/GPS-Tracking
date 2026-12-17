import { requirePermission, requireTenantContext } from "@/lib/authz";
import { errorResponse } from "@/lib/errors";
import { requireCarrierVehicle, vehicleDocumentTrash } from "@/lib/vehicle-documents";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** GET: this vehicle's Recently deleted documents (last 30 days). Admins and fleet managers. */
export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    requirePermission(ctx, "documents.delete");
    const { id } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    return Response.json({ items: await vehicleDocumentTrash(ctx.organizationId, id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_documents.trash" });
  }
}
