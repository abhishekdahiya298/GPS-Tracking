import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/admin-guard";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { InvoiceInput, setInvoice } from "@/lib/invoices";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";

/** PUT: mark a customer's invoice for a month as draft, sent, paid or void. Platform admins only. */
export async function PUT(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireSuperAdmin(request);
    const invoice = await setInvoice(user.userId, parseOrThrow(InvoiceInput, await readJson(request)), requestMeta(request));
    return NextResponse.json({ invoice }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "admin.invoices.put" });
  }
}
