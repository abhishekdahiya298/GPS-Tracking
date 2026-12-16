import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { invoiceDraft } from "@/lib/company-invoices";
import { requireFeature } from "@/lib/entitlements";
import { errorResponse, NotFoundError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** What the New invoice form starts with: company details and defaults; with ?loadId= also that load's customer and first line. */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requireFeature(ctx, "invoicing");
    requirePermission(ctx, "invoices.write");
    const loadId = new URL(request.url).searchParams.get("loadId");
    if (loadId && !z.string().uuid().safeParse(loadId).success) throw new NotFoundError("Load not found");
    return NextResponse.json({ draft: await invoiceDraft(ctx, loadId) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "invoices.draft" });
  }
}
