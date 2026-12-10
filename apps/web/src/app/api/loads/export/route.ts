import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { errorResponse } from "@/lib/errors";
import { loadsCsv } from "@/lib/load-csv";
import { listLoadsForExport, parseLoadListQuery } from "@/lib/load-list";
import { getTimePrefs } from "@/lib/organization";

export const dynamic = "force-dynamic";

/**
 * GET /api/loads/export?chip=&when=&sort=&q=   (loads.read)
 * The whole Loads view the person is looking at, as CSV (not just the page on screen).
 */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.read");
    const query = parseLoadListQuery(Object.fromEntries(new URL(request.url).searchParams));
    const { timeZone } = await getTimePrefs(ctx.organizationId, ctx.userId);
    const loads = await listLoadsForExport(ctx.organizationId, query, timeZone);
    return new NextResponse(loadsCsv(loads, timeZone), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="loads-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" }
    });
  } catch (err) {
    return errorResponse(err, { route: "loads.export" });
  }
}
