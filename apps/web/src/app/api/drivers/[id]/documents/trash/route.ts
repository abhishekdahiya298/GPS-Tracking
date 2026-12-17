import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { driverDocumentTrash } from "@/lib/driver-documents";
import { errorResponse } from "@/lib/errors";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** GET: this driver's Recently deleted documents (last 30 days). Admins and fleet managers. */
export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    requirePermission(ctx, "documents.delete");
    const { id } = await params;
    return NextResponse.json({ items: await driverDocumentTrash(ctx, id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "drivers.documents_trash" });
  }
}
