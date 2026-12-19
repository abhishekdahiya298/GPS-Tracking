import { assertSameOrigin } from "@/lib/csrf";
import { deleteReasonOf, wantsTrash } from "@/lib/document-trash";
import { requestMeta } from "@/lib/request-meta";
import { errorResponse } from "@/lib/errors";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { documentReadContext, issueDocumentTicket, requireTenantContextWithSession } from "@/lib/document-tickets";
import { readOptionalUpload } from "@/lib/upload";
import { parseOrThrow } from "@/lib/vehicles";
import { findVehicleDocument, removeVehicleDocument, requireCarrierVehicle, updateVehicleDocument, VehicleDocumentInput, vehicleDocumentResponse, listVehicleDocuments } from "@/lib/vehicle-documents";

type Params = { params: Promise<{ id: string; docId: string }> };

/** GET: the file (?download=1 saves it). The phone app's viewer sends ?ticket=… (see POST). */
export async function GET(request: Request, { params }: Params) {
  try {
    const { id, docId } = await params;
    const ctx = await documentReadContext(request, "vehicle-doc", id, docId);
    requirePermission(ctx, "vehicles.read");
    const trash = wantsTrash(request);
    if (trash) requirePermission(ctx, "documents.delete");
    await requireCarrierVehicle(ctx.organizationId, id);
    const file = await findVehicleDocument(ctx.organizationId, id, docId, trash);
    return await vehicleDocumentResponse(file, new URL(request.url).searchParams.get("download") === "1");
  } catch (error) {
    return errorResponse(error, { route: "vehicle_documents.read" });
  }
}

/** POST: a 90-second ticket to open this file in the phone app's in-app browser (no bearer header there). */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const { ctx, sessionId } = await requireTenantContextWithSession(request);
    requirePermission(ctx, "vehicles.read");
    const { id, docId } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    await findVehicleDocument(ctx.organizationId, id, docId);
    return Response.json({ ticket: await issueDocumentTicket("vehicle-doc", id, docId, ctx, sessionId) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_documents.ticket" });
  }
}

/** DELETE {reason?}: move the document to the 30-day trash (admins and fleet managers). */
export async function DELETE(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "documents.delete");
    const { id, docId } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    await removeVehicleDocument(ctx, id, docId, requestMeta(request), await deleteReasonOf(request));
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_documents.remove" });
  }
}

/** PATCH (form or JSON) {category, title, expiresOn, file?}: edit the details; a file replaces the old one. */
export async function PATCH(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.update");
    const { id, docId } = await params;
    await requireCarrierVehicle(ctx.organizationId, id);
    const { fields, data } = await readOptionalUpload(request);
    await updateVehicleDocument(ctx, id, docId, parseOrThrow(VehicleDocumentInput, fields), data, requestMeta(request));
    return Response.json({ documents: await listVehicleDocuments(ctx.organizationId, id) });
  } catch (error) {
    return errorResponse(error, { route: "vehicle_documents.update" });
  }
}
