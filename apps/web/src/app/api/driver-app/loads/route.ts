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
 * ?done=1&limit=N&offset=M (2026-12-20): every delivered load, newest first, a page at a time (the
 * app's Done tab scrolls through all of them); `more` says whether another page follows.
 */
export async function GET(request: Request) {
  try {
    const auth = await authenticateDriver(request);
    const sp = new URL(request.url).searchParams;
    if (sp.get("done") === "1") {
      const limit = Math.min(100, Math.max(1, Number(sp.get("limit")) || 30));
      const offset = Math.max(0, Math.min(100_000, Number(sp.get("offset")) || 0));
      // One extra row tells whether there is a next page, without counting them all.
      const rows = await driverLoadList(auth, { limit: limit + 1, offset });
      return NextResponse.json({ loads: rows.slice(0, limit), more: rows.length > limit, offset }, { headers: NO_STORE });
    }
    return NextResponse.json({ loads: await driverLoadList(auth) }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.loads" });
  }
}
