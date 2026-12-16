import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { getInvoiceSettings, InvoiceSettingsSchema, saveInvoiceSettings } from "@/lib/company-invoices";
import { assertSameOrigin } from "@/lib/csrf";
import { requireFeature } from "@/lib/entitlements";
import { errorResponse } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The company's invoice settings: numbering, terms, tax, contact details and the payment
 * instructions printed on invoices (bank details). Company admins only, to read as well as to change.
 */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requireFeature(ctx, "invoicing");
    requirePermission(ctx, "organization.manage");
    return NextResponse.json({ settings: await getInvoiceSettings(ctx.organizationId) }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "invoices.settings_get" });
  }
}

export async function PUT(request: Request) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requireFeature(ctx, "invoicing");
    requirePermission(ctx, "organization.manage");
    const settings = await saveInvoiceSettings(ctx, parseOrThrow(InvoiceSettingsSchema, await readJson(request)), requestMeta(request));
    return NextResponse.json({ settings }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "invoices.settings_put" });
  }
}
