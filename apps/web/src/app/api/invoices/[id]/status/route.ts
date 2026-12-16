import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { actOnInvoice, InvoiceActionSchema } from "@/lib/company-invoices";
import { assertSameOrigin } from "@/lib/csrf";
import { requireFeature } from "@/lib/entitlements";
import { errorResponse } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";

/** { action: "pay" | "unpay" | "void" }: mark paid, mark unpaid, or void (unpaid only; void is final). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requireFeature(ctx, "invoicing");
    requirePermission(ctx, "invoices.write");
    const { action } = parseOrThrow(InvoiceActionSchema, await readJson(request));
    return NextResponse.json({ invoice: await actOnInvoice(ctx, (await params).id, action, requestMeta(request)) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "invoices.status" });
  }
}
