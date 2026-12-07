import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { findVehicleDocument, removeVehicleDocument, requireCarrierVehicle, vehicleDocumentResponse } from "@/lib/vehicle-documents";

type Params = { params: Promise<{ id: string; docId: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    const { id, docId } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    const file = await findVehicleDocument(ctx.organizationId, id, docId);
    return await vehicleDocumentResponse(file, new URL(request.url).searchParams.get("download") === "1");
  } catch (error) {
    return errorResponse(error, { route: "vehicle_documents.read" });
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.update");
    const { id, docId } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    await removeVehicleDocument(ctx.organizationId, id, docId);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_documents.remove" });
  }
}
