import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { addDriverDocument, DriverDocumentFieldsSchema, listDriverDocuments } from "@/lib/driver-documents";
import { errorResponse } from "@/lib/errors";
import { requestMeta } from "@/lib/request-meta";
import { readUpload } from "@/lib/upload";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** GET: the driver's own documents (carrier only). */
export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    const { id } = await params;
    return NextResponse.json({ documents: await listDriverDocuments(ctx, id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "drivers.documents_list" });
  }
}

/** POST multipart {file, kind, title?, expiresOn?}: the carrier adds a document for a hired driver. */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.update");
    const { id } = await params;
    const up = await readUpload(request);
    const fields = parseOrThrow(DriverDocumentFieldsSchema, up.fields);
    const doc = await addDriverDocument(ctx, id, { data: up.data, fileName: up.fileName, fields }, requestMeta(request));
    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (err) {
    return errorResponse(err, { route: "drivers.documents_add" });
  }
}
