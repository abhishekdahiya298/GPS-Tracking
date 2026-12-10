import { NextResponse } from "next/server";
import { authenticateDriver, driverLoads } from "@/lib/driver-app";
import { errorResponse } from "@/lib/errors";
import { driverDocCounts } from "@/lib/paperwork";
import { NO_STORE } from "../_shared";

export const dynamic = "force-dynamic";

/** Delivered loads stay on the driver's Done list this long (D9: "the last 7 days"). */
const DONE_DAYS = 7;

/**
 * GET (driver app, Bearer): the driver's open loads and those delivered in the last 7 days, with
 * the required paperwork count of each ("Docs 1/2"). Only the driver's own loads: driverLoads
 * scopes them to the companies and accepted loads of this sign-in.
 */
export async function GET(request: Request) {
  try {
    const loads = await driverLoads(await authenticateDriver(request), { doneDays: DONE_DAYS });
    const docs = await driverDocCounts(loads);
    return NextResponse.json({ loads: loads.map((l) => ({ ...l, docs: docs.get(l.id) })) }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.loads" });
  }
}
