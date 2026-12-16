import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse, ValidationError } from "@/lib/errors";
import { addLoadDocument, loadPaperwork } from "@/lib/paperwork";
import { readUpload } from "@/lib/upload";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/**
 * POST multipart {file, itemKey, includeInPacket?}: the team uploads paperwork for a load (a POD the receiver
 * emailed) or a company document (itemKey "office_…", e.g. a rate confirmation; never shown to the driver).
 * includeInPacket "1" | "0" (company documents); left out, a rate confirmation is in the packet and other kinds are not.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.write");
    const { id } = await params;
    const up = await readUpload(request);
    const inPacket = up.fields.includeInPacket;
    if (!up.itemKey) throw new ValidationError("Choose what this file is");
    await addLoadDocument({ organizationId: ctx.organizationId, loadId: id, itemKey: up.itemKey, data: up.data, fileName: up.fileName, method: "upload", userId: ctx.userId, includeInPacket: inPacket === "1" ? true : inPacket === "0" ? false : undefined });
    return NextResponse.json(await loadPaperwork(ctx.organizationId, id), { status: 201 });
  } catch (err) {
    return errorResponse(err, { route: "loads.document_upload" });
  }
}
