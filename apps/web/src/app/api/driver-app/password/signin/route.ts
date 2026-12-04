import { NextResponse } from "next/server";
import { z } from "zod";
import { DeviceInfoSchema, signInDriverWithPassword } from "@/lib/driver-app";
import { errorResponse } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";
import { NO_STORE } from "../../_shared";

export const dynamic = "force-dynamic";
const Body = z.object({ login: z.string().trim().min(1, "Enter your mobile number or email.").max(200), password: z.string().min(1, "Enter your password.").max(128), device: DeviceInfoSchema.default({}) });

/** POST (driver app, sign-in v2): { login: mobile or email, password } → a driver app sign-in. No text is sent. */
export async function POST(request: Request) {
  try {
    const body = parseOrThrow(Body, await readJson(request));
    return NextResponse.json(await signInDriverWithPassword(body.login, body.password, body.device, requestMeta(request).ipAddress), { status: 201, headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.password_signin" });
  }
}
