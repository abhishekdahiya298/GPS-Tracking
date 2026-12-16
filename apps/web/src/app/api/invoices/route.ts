import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { createInvoice, INVOICE_LIST_FILTERS, InvoiceInputSchema, listInvoices, type InvoiceListFilter } from "@/lib/company-invoices";
import { assertSameOrigin } from "@/lib/csrf";
import { requireFeature } from "@/lib/entitlements";
import { errorResponse } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { cleanQuery } from "@/lib/text-input";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The company's invoices to its customers, newest first, with the totals for the whole company.
 * ?filter=all (default) | unpaid | overdue | paid | void, ?q= (number, customer or load number),
 * ?from= / ?to= (invoice date, YYYY-MM-DD), ?loadId= (one load's invoices).
 */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requireFeature(ctx, "invoicing");
    requirePermission(ctx, "invoices.read");
    const sp = new URL(request.url).searchParams;
    const f = sp.get("filter");
    const filter = (INVOICE_LIST_FILTERS as readonly string[]).includes(f ?? "") ? (f as InvoiceListFilter) : "all";
    return NextResponse.json(await listInvoices(ctx, { filter, q: cleanQuery(sp.get("q") ?? undefined), from: sp.get("from") ?? undefined, to: sp.get("to") ?? undefined, loadId: sp.get("loadId") ?? undefined }), { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "invoices.list" });
  }
}

/** Creates an invoice (from a load when `loadId` is given, else blank) and gives it the company's next number. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requireFeature(ctx, "invoicing");
    requirePermission(ctx, "invoices.write");
    const invoice = await createInvoice(ctx, parseOrThrow(InvoiceInputSchema, await readJson(request)), requestMeta(request));
    return NextResponse.json({ invoice }, { status: 201, headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "invoices.create" });
  }
}
