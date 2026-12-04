import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateDriver, setSignedInDriverPassword } from "@/lib/driver-app";
import { errorResponse } from "@/lib/errors";
import { readJson } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";
import { NO_STORE } from "../_shared";

export const dynamic = "force-dynamic";

/** POST (signed-in driver app): { password, email? } → sign in with a password from now on. */
export async function POST(request: Request) {
  try {
    const auth = await authenticateDriver(request);
    const body = parseOrThrow(z.object({ password: z.string().max(128), email: z.string().trim().max(200).nullish() }), await readJson(request));
    return NextResponse.json(await setSignedInDriverPassword(auth, body.password, body.email), { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.password_set" });
  }
}
