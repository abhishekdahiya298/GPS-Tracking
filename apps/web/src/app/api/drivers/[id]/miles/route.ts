import { canonicalTimeZone } from "@rio-gps/core/timezones";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { driverStatement } from "@/lib/driver-miles-changes";
import { driverStatementCsv, driverStatementPdf } from "@/lib/driver-miles-statement";
import { requireFeature } from "@/lib/entitlements";
import { errorResponse, NotFoundError, ValidationError } from "@/lib/errors";
import { friendlyZodMessage } from "@/lib/validation-message";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };
const Query = z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }), format: z.enum(["json", "csv", "pdf"]).default("json") });

/**
 * GET /api/drivers/{id}/miles?from=&to=&format=json|csv|pdf  (loads.read, plan: loads)
 * One driver's miles statement: legs with the office's changes, closed periods and the history.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.read");
    requireFeature(ctx, "loads");
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) throw new NotFoundError("Driver not found");
    const q = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!q.success) throw new ValidationError(friendlyZodMessage(q.error));
    if (Date.parse(q.data.from) >= Date.parse(q.data.to)) throw new ValidationError("from must be earlier than to");
    if (Date.parse(q.data.to) - Date.parse(q.data.from) > 367 * 86_400_000) throw new ValidationError("Choose a year or less.");
    const s = await driverStatement(ctx.organizationId, id, { from: new Date(q.data.from).toISOString(), to: new Date(q.data.to).toISOString() });
    if (q.data.format !== "json") {
      requireFeature(ctx, "csv_export");
      const tz = canonicalTimeZone(s.timeZone) ?? "America/Toronto";
      const file = `miles-${s.driver.name.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "driver"}-${q.data.from.slice(0, 10)}`;
      if (q.data.format === "pdf") {
        const bytes = await driverStatementPdf(s, ctx.organizationId, tz);
        return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${file}.pdf"`, "Cache-Control": "no-store" } });
      }
      return new NextResponse(driverStatementCsv(s, tz), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file}.csv"`, "Cache-Control": "no-store" } });
    }
    return NextResponse.json(s, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "drivers.miles" });
  }
}
