import { canonicalTimeZone } from "@rio-gps/core/timezones";
import { getDb, schema } from "@rio-gps/db";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { DriverMilesQuery, driverMilesCsv, driverMilesPdf, driverMilesReport } from "@/lib/driver-miles";
import { requireFeature } from "@/lib/entitlements";
import { errorResponse, NotFoundError, ValidationError } from "@/lib/errors";
import { getTimePrefs } from "@/lib/organization";
import { friendlyZodMessage } from "@/lib/validation-message";

export const dynamic = "force-dynamic";
const DAY = 86_400_000;

/**
 * GET /api/reports/driver-miles?from=&to=&driverId=&format=json|csv|pdf  (loads.read, plan: loads)
 * Loaded and empty miles per driver from map distance (packages/core driver-miles.ts).
 * A driver of another company is a 404.
 */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.read");
    requireFeature(ctx, "loads");
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const pdf = params.format === "pdf";
    const q = DriverMilesQuery.safeParse({ ...params, format: pdf ? "json" : params.format });
    if (!q.success) throw new ValidationError(friendlyZodMessage(q.error));
    const from = new Date(q.data.from);
    const to = new Date(q.data.to);
    if (from >= to) throw new ValidationError("from must be earlier than to");
    if (to.getTime() - from.getTime() > 366 * DAY + 3_600_000) throw new ValidationError("Choose a year or less.");
    if (q.data.driverId) {
      const [d] = await getDb().select({ id: schema.drivers.id }).from(schema.drivers).where(and(eq(schema.drivers.id, q.data.driverId), eq(schema.drivers.organizationId, ctx.organizationId)));
      if (!d) throw new NotFoundError("Driver not found");
    }
    const report = await driverMilesReport(ctx.organizationId, { from: from.toISOString(), to: to.toISOString() }, { driverId: q.data.driverId });
    const file = `driver-miles-${q.data.from.slice(0, 10)}-to-${q.data.to.slice(0, 10)}`;
    if (q.data.format === "csv" || pdf) {
      requireFeature(ctx, "csv_export");
      const tz = canonicalTimeZone((await getTimePrefs(ctx.organizationId, ctx.userId)).timeZone) ?? "America/Toronto";
      if (pdf) {
        const [org] = await getDb().select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, ctx.organizationId));
        const day = (d: Date) => d.toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric" });
        const bytes = await driverMilesPdf(report, org?.name ?? "", `${day(from)} – ${day(new Date(to.getTime() - 1))}`);
        return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${file}.pdf"`, "Cache-Control": "no-store" } });
      }
      return new NextResponse(driverMilesCsv(report, tz), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file}.csv"`, "Cache-Control": "no-store" } });
    }
    return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "reports.driver_miles" });
  }
}
