import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { readUpload } from "@/lib/upload";
import { addVehicleDocument, listVehicleDocuments, requireCarrierVehicle, VehicleDocumentInput } from "@/lib/vehicle-documents";
import { parseOrThrow } from "@/lib/vehicles";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    const { id } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    return Response.json({ documents: await listVehicleDocuments(ctx.organizationId, id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_documents.list" });
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.update");
    const { id } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    const { fields, data } = await readUpload(request);
    await addVehicleDocument(ctx.organizationId, id, parseOrThrow(VehicleDocumentInput, fields), data);
    return Response.json({ documents: await listVehicleDocuments(ctx.organizationId, id) }, { status: 201 });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_documents.upload" });
  }
}
