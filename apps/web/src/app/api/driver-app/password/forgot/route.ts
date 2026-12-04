import { NextResponse } from "next/server";
import { z } from "zod";
import { startDriverPasswordReset } from "@/lib/driver-password";
import { errorResponse } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";
import { NO_STORE } from "../../_shared";

export const dynamic = "force-dynamic";

/** POST (driver app): { login } → a reset link by email (free), or { via: "code" } to sign in with a text code and set a new password. */
export async function POST(request: Request) {
  try {
    const body = parseOrThrow(z.object({ login: z.string().trim().min(1, "Enter your mobile number or email.").max(200) }), await readJson(request));
    return NextResponse.json(await startDriverPasswordReset(body.login, requestMeta(request).ipAddress), { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.password_forgot" });
  }
}
