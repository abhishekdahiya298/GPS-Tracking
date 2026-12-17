import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { restoreDriverDocument } from "@/lib/driver-documents";
import { errorResponse } from "@/lib/errors";
import { requestMeta } from "@/lib/request-meta";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; docId: string }> };

/** POST: bring a driver document back from the trash (within 30 days). */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    requirePermission(ctx, "documents.delete");
    const { id, docId } = await params;
    await restoreDriverDocument(ctx, id, docId, requestMeta(request));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err, { route: "drivers.document_restore" });
  }
}
