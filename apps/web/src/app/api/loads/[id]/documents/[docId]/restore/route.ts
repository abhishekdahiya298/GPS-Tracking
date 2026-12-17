import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { loadPaperwork, restoreLoadDocument } from "@/lib/paperwork";
import { requestMeta } from "@/lib/request-meta";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string; docId: string }> };

/** POST: bring a file back from the trash (within 30 days). Answers with the load's paperwork. */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.read");
    requirePermission(ctx, "documents.delete");
    const { id, docId } = await params;
    await restoreLoadDocument(ctx, id, docId, requestMeta(request));
    return NextResponse.json(await loadPaperwork(ctx.organizationId, id));
  } catch (err) {
    return errorResponse(err, { route: "loads.document_restore" });
  }
}
