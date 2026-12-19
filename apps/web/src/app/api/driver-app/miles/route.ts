import { statementTotals } from "@rio-gps/core";
import { milesPresetDays, type MilesPreset } from "@rio-gps/core/driver-miles";
import { addDays, dateFormatter, startOfLocalDay } from "@rio-gps/core/timezones";
import { getDb, schema } from "@rio-gps/db";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { authenticateDriver } from "@/lib/driver-app";
import { driverStatement } from "@/lib/driver-miles-changes";
import { errorResponse } from "@/lib/errors";
import { NO_STORE } from "../_shared";

export const dynamic = "force-dynamic";

const RANGES: readonly MilesPreset[] = ["week", "last_week", "month", "last_month"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Longest custom period (‹ › and future date picks): about a quarter. */
const MAX_DAYS = 93;

/**
 * GET ?range=week|last_week|month|last_month, or ?from=YYYY-MM-DD&to=YYYY-MM-DD (both days counted,
 * at most 93 days; the app's ‹ › arrows) (driver app, Bearer): the signed-in driver's own loaded and
 * empty miles in the company of this sign-in, in the company's calendar. Every trip comes with the
 * office's change and reason when there is one ("Office", never a staff name), and closed periods.
 * Never another driver's. `miles` keeps its earlier shape (older apps read only that).
 */
export async function GET(request: Request) {
  try {
    const auth = await authenticateDriver(request);
    const sp = new URL(request.url).searchParams;
    const p = sp.get("range") ?? "week";
    const range = (RANGES as readonly string[]).includes(p) ? (p as MilesPreset) : "week";
    const [org] = await getDb().select({ timeZone: schema.organizations.timeZone }).from(schema.organizations).where(eq(schema.organizations.id, auth.organizationId));
    const tz = org?.timeZone ?? "America/Toronto";
    const today = dateFormatter(tz).dayKey(Date.now());
    let days = milesPresetDays(range, today);
    const f = sp.get("from");
    const t = sp.get("to");
    if (f && t && DAY.test(f) && DAY.test(t) && f <= t && t <= addDays(today, 1) && Date.parse(t) - Date.parse(f) <= (MAX_DAYS - 1) * 86_400_000) days = [f, t];
    const s = await driverStatement(auth.organizationId, auth.driverId, { from: startOfLocalDay(days[0], tz).toISOString(), to: startOfLocalDay(addDays(days[1], 1), tz).toISOString() });
    const m = s.miles;
    const legs = m.legs.map((l) => ({
      kind: l.kind,
      reference: l.reference,
      fromReference: l.fromReference,
      from: l.from ?? null,
      to: l.to ?? null,
      // Empty drives: the full addresses (where the last delivery was, where the next pickup is).
      ...(l.kind === "empty" ? { fromAddress: l.fromAddress ?? null, toAddress: l.toAddress ?? null } : {}),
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
        days,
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
