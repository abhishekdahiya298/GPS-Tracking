import { milesRangeInZone, statementTotals, type MilesRangeKind } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { authenticateDriver } from "@/lib/driver-app";
import { driverStatement } from "@/lib/driver-miles-changes";
import { errorResponse } from "@/lib/errors";
import { NO_STORE } from "../_shared";

export const dynamic = "force-dynamic";

const RANGES: readonly MilesRangeKind[] = ["week", "month", "last_month"];

/**
 * GET ?range=week|month|last_month (driver app, Bearer): the signed-in driver's own loaded and
 * empty miles in the company of this sign-in, in the company's calendar. Every trip comes with the
 * office's change and reason when there is one ("Office", never a staff name), and closed periods.
 * Never another driver's. `miles` keeps its earlier shape (older apps read only that).
 */
export async function GET(request: Request) {
  try {
    const auth = await authenticateDriver(request);
    const p = new URL(request.url).searchParams.get("range") ?? "week";
    const range = (RANGES as readonly string[]).includes(p) ? (p as MilesRangeKind) : "week";
    const [org] = await getDb().select({ timeZone: schema.organizations.timeZone }).from(schema.organizations).where(eq(schema.organizations.id, auth.organizationId));
    const s = await driverStatement(auth.organizationId, auth.driverId, milesRangeInZone(range, new Date(), org?.timeZone ?? "America/Toronto"));
    const m = s.miles;
    const legs = m.legs.map((l) => ({
      kind: l.kind,
      reference: l.reference,
      fromReference: l.fromReference,
      from: l.from ?? null,
      to: l.to ?? null,
      stops: l.stops ?? 0,
      meters: l.meters,
      mapMeters: l.mapMeters,
      estimated: l.estimated,
      at: l.at,
      removed: l.removed,
      locked: l.locked,
      change: l.change ? { action: l.change.action, reason: l.change.reason, by: "Office", at: l.change.at } : null
    }));
    const totals = statementTotals(m.legs, s.unitSystem);
    return NextResponse.json(
      {
        range,
        from: s.from,
        to: s.to,
        unitSystem: s.unitSystem,
        miles: { loadedM: m.loadedM, emptyM: m.emptyM, totalM: m.totalM, loads: m.loads, emptyPct: m.emptyPct, estimated: m.estimated, legs },
        totals,
        closed: s.closedPeriod ? { at: s.closedPeriod.closedAt, note: s.closedPeriod.note } : null,
        periods: s.periods.filter((x) => !x.reopenedAt).map((x) => ({ from: x.from, to: x.to, closedAt: x.closedAt })),
        changes: m.legs.filter((l) => l.change).length
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    return errorResponse(err, { route: "driver_app.miles" });
  }
}
