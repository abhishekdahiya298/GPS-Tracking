import { NextResponse } from "next/server";
import { authenticateDriver } from "@/lib/driver-app";
import { driverMilesReport } from "@/lib/driver-miles";
import { errorResponse } from "@/lib/errors";
import { NO_STORE } from "../_shared";

export const dynamic = "force-dynamic";

/** The ranges the driver app offers: this week (from Monday), this month, last month. */
const DRIVER_MILES_RANGES = ["week", "month", "last_month"] as const;

function rangeOf(r: (typeof DRIVER_MILES_RANGES)[number], now: Date): { from: string; to: string } {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  if (r === "month") return { from: new Date(Date.UTC(y, m, 1)).toISOString(), to: now.toISOString() };
  if (r === "last_month") return { from: new Date(Date.UTC(y, m - 1, 1)).toISOString(), to: new Date(Date.UTC(y, m, 1)).toISOString() };
  const monday = new Date(Date.UTC(y, m, now.getUTCDate() - ((now.getUTCDay() + 6) % 7)));
  return { from: monday.toISOString(), to: now.toISOString() };
}

/**
 * GET ?range=week|month|last_month (driver app, Bearer): the signed-in driver's own loaded and
 * empty miles in the company of this sign-in. Never another driver's.
 */
export async function GET(request: Request) {
  try {
    const auth = await authenticateDriver(request);
    const p = new URL(request.url).searchParams.get("range") ?? "week";
    const range = (DRIVER_MILES_RANGES as readonly string[]).includes(p) ? (p as (typeof DRIVER_MILES_RANGES)[number]) : "week";
    const report = await driverMilesReport(auth.organizationId, rangeOf(range, new Date()), { driverId: auth.driverId });
    const me = report.drivers[0];
    return NextResponse.json(
      {
        range,
        from: report.from,
        to: report.to,
        unitSystem: report.unitSystem,
        miles: me ? { loadedM: me.loadedM, emptyM: me.emptyM, totalM: me.totalM, loads: me.loads, emptyPct: me.emptyPct, estimated: me.estimated, legs: me.legs } : { loadedM: 0, emptyM: 0, totalM: 0, loads: 0, emptyPct: 0, estimated: false, legs: [] }
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    return errorResponse(err, { route: "driver_app.miles" });
  }
}
