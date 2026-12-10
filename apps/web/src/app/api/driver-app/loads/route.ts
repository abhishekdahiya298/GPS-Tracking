import { NextResponse } from "next/server";
import { authenticateDriver } from "@/lib/driver-app";
import { driverLoadList } from "@/lib/driver-load-list";
import { errorResponse } from "@/lib/errors";
import { NO_STORE } from "../_shared";

export const dynamic = "force-dynamic";

/**
 * GET (driver app, Bearer): the driver's open loads and those delivered in the last 7 days, with
 * the required paperwork count of each ("Docs 1/2"). Only the driver's own loads: driverLoads
 * scopes them to the companies and accepted loads of this sign-in.
 */
export async function GET(request: Request) {
  try {
    return NextResponse.json({ loads: await driverLoadList(await authenticateDriver(request)) }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.loads" });
  }
}
