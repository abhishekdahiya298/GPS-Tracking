import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { documentReadContext, issueDocumentTicket, requireTenantContextWithSession } from "@/lib/document-tickets";
import { assertSameOrigin } from "@/lib/csrf";
import { driverDocumentFile, listDriverDocuments, removeDriverDocument } from "@/lib/driver-documents";
import { NotFoundError } from "@/lib/errors";
import { errorResponse } from "@/lib/errors";
import { requestMeta } from "@/lib/request-meta";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; docId: string }> };

/** GET: the file (?download=1 saves it). Only the driver's company. The phone app's viewer sends ?ticket=… (see POST). */
export async function GET(request: Request, { params }: Params) {
  try {
    const { id, docId } = await params;
    const ctx = await documentReadContext(request, "driver-doc", id, docId);
    requirePermission(ctx, "vehicles.read");
    const f = await driverDocumentFile(ctx, id, docId);
    const download = new URL(request.url).searchParams.get("download") === "1";
    return new NextResponse(new Uint8Array(f.data), {
      headers: {
        "Content-Type": f.contentType,
        "Content-Length": String(f.data.length),
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${f.fileName.replace(/"/g, "")}"`,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"
      }
    });
  } catch (err) {
    return errorResponse(err, { route: "drivers.documents_get" });
  }
}

/** POST: a 90-second ticket to open this file in the phone app's in-app browser (no bearer header there). */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const { ctx, sessionId } = await requireTenantContextWithSession(request);
    requirePermission(ctx, "vehicles.read");
    const { id, docId } = await params;
    if (!(await listDriverDocuments(ctx, id)).some((d) => d.id === docId)) throw new NotFoundError("Document not found");
    return NextResponse.json({ ticket: await issueDocumentTicket("driver-doc", id, docId, ctx, sessionId) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "drivers.documents_ticket" });
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.update");
    const { id, docId } = await params;
    await removeDriverDocument(ctx, id, docId, requestMeta(request));
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return errorResponse(err, { route: "drivers.documents_delete" });
  }
}
