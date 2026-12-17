import { NextResponse } from "next/server";
import { friendlyZodMessage } from "@/lib/validation-message";
import { z } from "zod";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { getServerEnv } from "@/lib/env";
import { historyStartLimit } from "@/lib/entitlements";
import { errorResponse, NotFoundError, ValidationError } from "@/lib/errors";
import { decodeCursor, deviceBelongsToOrg, driverSegments, historyOverview, queryHistory } from "@/lib/locations";

export const dynamic = "force-dynamic";

const DAY_MS = 86_400_000;
/** The most points one driver's track sends back (the page's MAX_HISTORY_POINTS). */
const DRIVER_TRACK_MAX = 20_000;
const QuerySchema = z.object({
  deviceId: z.string().uuid().optional(),
  /** A12C: one driver's day across the trucks they drove (and their phone in between). */
  driverId: z.string().uuid().optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(2000),
  cursor: z.string().max(200).optional(),
  /** "auto": long windows come back as one overview track (see historyOverview) instead of pages. */
  detail: z.enum(["full", "auto"]).default("full")
});

/**
 * GET /api/locations/history?deviceId=<uuid>&from=<ISO>&to=<ISO>&limit=&cursor=
 * Time-ordered track for one device of the caller's organization.
 * Defaults to the last 24 h; the window is capped at MAX_HISTORY_RANGE_DAYS.
 * With detail=auto, a window too big to send in full returns `overview` (all-point totals)
 * and a reduced track of real points in one response, with no cursor.
 */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "history.read");

    const params = Object.fromEntries(new URL(request.url).searchParams);
    const parsed = QuerySchema.safeParse(params);
    if (!parsed.success) {
      throw new ValidationError(friendlyZodMessage(parsed.error));
    }
    const q = parsed.data;
    if (!q.deviceId && !q.driverId) throw new ValidationError("Choose a vehicle or a driver");
    const to = q.to ? new Date(q.to) : new Date();
    let from = q.from ? new Date(q.from) : new Date(to.getTime() - DAY_MS);
    const maxDays = getServerEnv().MAX_HISTORY_RANGE_DAYS;
    if (from >= to) throw new ValidationError("from must be earlier than to");
    if (to.getTime() - from.getTime() > maxDays * DAY_MS) {
      throw new ValidationError(`Trip history shows up to ${maxDays} days at a time. Choose a shorter range.`);
    }
    // A plan with a history limit (Free Basic: today only) reads from the start of the allowed days.
    const earliest = await historyStartLimit(ctx.organizationId);
    const limitedFrom = earliest && from < earliest ? earliest : null;
    if (limitedFrom) from = limitedFrom;
    if (from >= to) {
      return NextResponse.json({ deviceId: q.deviceId ?? null, from: from.toISOString(), to: to.toISOString(), count: 0, points: [], nextCursor: null, limitedFrom: limitedFrom?.toISOString() ?? null }, { headers: { "Cache-Control": "no-store" } });
    }
    if (q.driverId) {
      const segments = await driverSegments(ctx.organizationId, q.driverId, from, to);
      const points: Awaited<ReturnType<typeof queryHistory>>["points"] = [];
      // Every point of every segment (pages of 5,000), up to DRIVER_TRACK_MAX: one page per
      // segment cut a busy day short (owner, 2026-12-17: a driver's day stopped at 5,000 points).
      outer: for (const seg of segments) {
        let cursor: ReturnType<typeof decodeCursor> = null;
        do {
          const part = await queryHistory({ organizationId: ctx.organizationId, deviceId: seg.deviceId, from: seg.from, to: seg.to, limit: 5000, cursor });
          points.push(...part.points);
          if (points.length >= DRIVER_TRACK_MAX) break outer;
          cursor = part.nextCursor ? decodeCursor(part.nextCursor) : null;
        } while (cursor);
      }
      // Truck periods and phone gaps can touch or overlap: one time-ordered track, no repeats.
      points.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
      for (let i = points.length - 1; i > 0; i--) if (points[i]!.recordedAt === points[i - 1]!.recordedAt) points.splice(i, 1);
      return NextResponse.json(
        {
          driverId: q.driverId,
          from: from.toISOString(),
          to: to.toISOString(),
          count: points.length,
          points,
          nextCursor: null,
          segments: segments.map((x) => ({ deviceId: x.deviceId, vehicleName: x.vehicleName, from: x.from.toISOString(), to: x.to.toISOString() })),
          limitedFrom: limitedFrom?.toISOString() ?? null
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
    const deviceId = q.deviceId!;
    const cursor = q.cursor ? decodeCursor(q.cursor) : null;
    if (q.cursor && !cursor) throw new ValidationError("Invalid cursor");

    // Same 404 for "doesn't exist" and "belongs to another org": no cross-tenant existence oracle.
    if (!(await deviceBelongsToOrg(deviceId, ctx.organizationId))) throw new NotFoundError("Device not found");

    if (q.detail === "auto" && !cursor) {
      const ov = await historyOverview({ organizationId: ctx.organizationId, deviceId, from, to });
      if (ov) {
        return NextResponse.json(
          {
            deviceId,
            from: from.toISOString(),
            to: to.toISOString(),
            count: ov.points.length,
            points: ov.points,
            nextCursor: null,
            overview: { totalPoints: ov.totalPoints, distanceKm: ov.distanceKm, maxSpeedKph: ov.maxSpeedKph },
            limitedFrom: limitedFrom?.toISOString() ?? null
          },
          { headers: { "Cache-Control": "no-store" } }
        );
      }
    }
    const result = await queryHistory({ organizationId: ctx.organizationId, deviceId, from, to, limit: q.limit, cursor });
    return NextResponse.json(
      { deviceId, from: from.toISOString(), to: to.toISOString(), count: result.points.length, ...result, limitedFrom: limitedFrom?.toISOString() ?? null },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return errorResponse(err, { route: "locations.history" });
  }
}
