import { isInvoiceStatus } from "@rio-gps/core";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { invoiceForPdf } from "@/lib/company-invoices";
import { logoForPdf } from "@/lib/company-logo";
import { requireFeature } from "@/lib/entitlements";
import { errorResponse } from "@/lib/errors";
import { invoiceFileName, renderInvoicePdf } from "@/lib/invoice-pdf";

export const dynamic = "force-dynamic";

/** The invoice as a PDF, exactly as saved (its own snapshot of company details, logo and payment instructions). ?download=1 saves it as a file. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireTenantContext(request);
    requireFeature(ctx, "invoicing");
    requirePermission(ctx, "invoices.read");
    const r = await invoiceForPdf(ctx.organizationId, (await params).id);
    const pdf = await renderInvoicePdf({
      number: r.number,
      status: isInvoiceStatus(r.status) ? r.status : "unpaid",
      issueDate: r.issueDate,
      dueDate: r.dueDate,
      currency: r.currency,
      from: r.fromCompany,
      logo: await logoForPdf(r.logoKey),
      billTo: { name: r.billToName, address: r.billToAddress, email: r.billToEmail },
      lines: r.lineItems,
      subtotalCents: r.subtotalCents,
      taxLabel: r.taxLabel,
      taxRateMilli: r.taxRateMilli,
      taxCents: r.taxCents,
      totalCents: r.totalCents,
      notes: r.notes,
      paymentInstructions: r.paymentInstructions
    });
    const download = new URL(request.url).searchParams.get("download") === "1";
    return new Response(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${invoiceFileName(r.number)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (err) {
    return errorResponse(err, { route: "invoices.pdf" });
  }
}
