import { NextResponse } from "next/server";
import { z } from "zod";
import { finishDriverPasswordReset } from "@/lib/driver-password";
import { errorResponse } from "@/lib/errors";
import { assertRateLimit } from "@/lib/rate-limit";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";
import { NO_STORE } from "../../_shared";

export const dynamic = "force-dynamic";

/** POST (the reset page): { token, password } → the driver's new password. */
export async function POST(request: Request) {
  try {
    await assertRateLimit("driver-pw-reset-finish", requestMeta(request).ipAddress ?? "unknown", 20, 3600, "Too many tries. Try again later.");
    const body = parseOrThrow(z.object({ token: z.string().min(20).max(200), password: z.string().max(128) }), await readJson(request));
    await finishDriverPasswordReset(body.token, body.password);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.password_reset" });
  }
}
