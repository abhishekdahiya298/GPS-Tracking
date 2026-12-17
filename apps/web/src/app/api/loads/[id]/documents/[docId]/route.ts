import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { documentReadContext, issueDocumentTicket, requireTenantContextWithSession } from "@/lib/document-tickets";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse, NotFoundError } from "@/lib/errors";
import { z } from "zod";
import { documentFile, loadPaperwork, removeLoadDocument, setDocumentInPacket, trashedDocumentFile } from "@/lib/paperwork";
import { deleteReasonOf, wantsTrash } from "@/lib/document-trash";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; docId: string }> };

/** GET: the file itself (only for the load's company). ?download=1 saves it instead of showing it. The phone app's viewer sends ?ticket=… (see POST). */
export async function GET(request: Request, { params }: Params) {
  try {
    const { id, docId } = await params;
    const ctx = await documentReadContext(request, "load-doc", id, docId);
    requirePermission(ctx, "loads.read");
    // ?trash=1: a file in the trash, for the Recently deleted preview (only those who can restore it).
    const trash = wantsTrash(request);
    if (trash) requirePermission(ctx, "documents.delete");
    const f = trash ? await trashedDocumentFile(ctx.organizationId, id, docId) : await documentFile(ctx.organizationId, id, docId);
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
    return errorResponse(err, { route: "loads.document_get" });
  }
}

/** POST: a 90-second ticket to open this file in the phone app's in-app browser (no bearer header there). */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const { ctx, sessionId } = await requireTenantContextWithSession(request);
    requirePermission(ctx, "loads.read");
    const { id, docId } = await params;
    const pw = await loadPaperwork(ctx.organizationId, id);
    const all = [...pw.items.flatMap((i) => i.docs), ...pw.other, ...(pw.office ?? []), ...(pw.fuelReceipts ?? [])];
    if (!all.some((d) => d.id === docId)) throw new NotFoundError("Document not found");
    return NextResponse.json({ ticket: await issueDocumentTicket("load-doc", id, docId, ctx, sessionId) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "loads.document_ticket" });
  }
}

/** PATCH {includeInPacket}: a company document goes into the load packet, or stays out of it. */
export async function PATCH(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.write");
    const { id, docId } = await params;
    const body = parseOrThrow(z.object({ includeInPacket: z.boolean() }), await readJson(request));
    await setDocumentInPacket(ctx, id, docId, body.includeInPacket, requestMeta(request));
    return NextResponse.json(await loadPaperwork(ctx.organizationId, id));
  } catch (err) {
    return errorResponse(err, { route: "loads.document_patch" });
  }
}

/** DELETE {reason?}: move the file to the 30-day trash (admins and fleet managers). The file is kept; restore with POST …/restore. */
export async function DELETE(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "documents.delete");
    const { id, docId } = await params;
    await removeLoadDocument(ctx, id, docId, requestMeta(request), await deleteReasonOf(request));
    return NextResponse.json(await loadPaperwork(ctx.organizationId, id));
  } catch (err) {
    return errorResponse(err, { route: "loads.document_delete" });
  }
}
