import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { documentReadContext, issueDocumentTicket, requireTenantContextWithSession } from "@/lib/document-tickets";
import { deleteReasonOf, wantsTrash } from "@/lib/document-trash";
import { errorResponse } from "@/lib/errors";
import { requireCarrierVehicle } from "@/lib/vehicle-documents";
import { removeServiceRecord, serviceRecordFile } from "@/lib/vehicle-service";

type Params = { params: Promise<{ id: string; recordId: string }> };

/** GET: the invoice or receipt (?download=1 saves it). The phone app's viewer sends ?ticket=… (see POST). */
export async function GET(request: Request, { params }: Params) {
  try {
    const { id, recordId } = await params;
    const ctx = await documentReadContext(request, "vehicle-service", id, recordId);
    requirePermission(ctx, "vehicles.read");
    const trash = wantsTrash(request);
    if (trash) requirePermission(ctx, "documents.delete");
    await requireCarrierVehicle(ctx.organizationId, id);
    return await serviceRecordFile(ctx.organizationId, id, recordId, new URL(request.url).searchParams.get("download") === "1", trash);
  } catch (error) {
    return errorResponse(error, { route: "vehicle_service.read" });
  }
}

/** POST: a 90-second ticket to open the file in the phone app's in-app browser (no bearer header there). */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const { ctx, sessionId } = await requireTenantContextWithSession(request);
    requirePermission(ctx, "vehicles.read");
    const { id, recordId } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    return Response.json({ ticket: await issueDocumentTicket("vehicle-service", id, recordId, ctx, sessionId) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_service.ticket" });
  }
}

/** DELETE {reason?}: the company moves any record (its own or a driver's) to the 30-day trash (admins and fleet managers). */
export async function DELETE(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "documents.delete");
    const { id, recordId } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    await removeServiceRecord(ctx.organizationId, id, recordId, { userId: ctx.userId }, await deleteReasonOf(request));
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_service.remove" });
  }
}
