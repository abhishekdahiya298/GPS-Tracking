import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { errorResponse } from "@/lib/errors";
import { loadTrash } from "@/lib/paperwork";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** GET: the load's Recently deleted (files moved to the trash in the last 30 days). Admins and fleet managers. */
export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.read");
    requirePermission(ctx, "documents.delete");
    const { id } = await params;
    return NextResponse.json({ items: await loadTrash(ctx, id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "loads.documents_trash" });
  }
}
