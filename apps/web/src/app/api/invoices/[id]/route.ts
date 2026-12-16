import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { getInvoice, InvoiceInputSchema, updateInvoice } from "@/lib/company-invoices";
import { assertSameOrigin } from "@/lib/csrf";
import { requireFeature } from "@/lib/entitlements";
import { errorResponse } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

/** One of the company's own invoices (another company's id is a 404). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireTenantContext(request);
    requireFeature(ctx, "invoicing");
    requirePermission(ctx, "invoices.read");
    return NextResponse.json({ invoice: await getInvoice(ctx, (await params).id) }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "invoices.get" });
  }
}

/** Edits an invoice while it is unpaid (409 INVOICE_STATE once paid or void). The number never changes. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requireFeature(ctx, "invoicing");
    requirePermission(ctx, "invoices.write");
    const invoice = await updateInvoice(ctx, (await params).id, parseOrThrow(InvoiceInputSchema, await readJson(request)), requestMeta(request));
    return NextResponse.json({ invoice }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "invoices.update" });
  }
}
