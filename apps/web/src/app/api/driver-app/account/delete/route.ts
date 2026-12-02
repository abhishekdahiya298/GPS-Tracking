import { NextResponse } from "next/server";
import { authenticateDriver } from "@/lib/driver-app";
import { DeleteDriverAccountSchema, deleteDriverAccount } from "@/lib/driver-links";
import { errorResponse } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";
import { NO_STORE } from "../../_shared";

export const dynamic = "force-dynamic";

/**
 * POST (driver app, Bearer) { confirm: "DELETE" }: the driver deletes their driver account.
 * Every company stops seeing the phone; all sign-ins end. See deleteDriverAccount.
 */
export async function POST(request: Request) {
  try {
    const auth = await authenticateDriver(request);
    parseOrThrow(DeleteDriverAccountSchema, await readJson(request));
    return NextResponse.json(await deleteDriverAccount(auth, requestMeta(request)), { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.account_delete" });
  }
}
