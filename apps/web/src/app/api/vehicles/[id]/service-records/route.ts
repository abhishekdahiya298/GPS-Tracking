import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { readOptionalUpload } from "@/lib/upload";
import { requireCarrierVehicle } from "@/lib/vehicle-documents";
import { addServiceRecord, listServiceRecords, ServiceRecordInput } from "@/lib/vehicle-service";
import { parseOrThrow } from "@/lib/vehicles";

type Params = { params: Promise<{ id: string }> };
const NO_STORE = { "Cache-Control": "no-store" };

/** A vehicle's service and repair history with costs (newest first) and the total per currency. */
export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    const { id } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    return Response.json(await listServiceRecords(ctx.organizationId, id), { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_service.list" });
  }
}

/** Adds a record (form upload; the invoice or receipt file is optional). */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.update");
    const { id } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    const { fields, data, fileName } = await readOptionalUpload(request);
    await addServiceRecord(ctx.organizationId, id, parseOrThrow(ServiceRecordInput, fields), data ? { data, fileName } : null, { userId: ctx.userId });
    return Response.json(await listServiceRecords(ctx.organizationId, id), { status: 201, headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_service.add" });
  }
}
