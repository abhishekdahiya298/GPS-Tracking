import { NextResponse } from "next/server";
import { z } from "zod";
import { DeviceInfoSchema, verifyDriverPhoneSignIn } from "@/lib/driver-app";
import { errorResponse } from "@/lib/errors";
import { CodeOrProof } from "@/lib/signup";
import { readJson } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";
import { NO_STORE } from "../../_shared";

export const dynamic = "force-dynamic";
const Body = z.object({ phone: z.string().max(40), code: CodeOrProof, device: DeviceInfoSchema.default({}), name: z.string().trim().max(120).nullish(), email: z.string().trim().max(200).nullish(), password: z.string().max(128).nullish() });

/** POST (driver app): { phone, code, name?, email?, password? } → a driver app sign-in; a new number with a name becomes a free driver account. A password (sign-in v2) is saved once the code is right. */
export async function POST(request: Request) {
  try {
    const body = parseOrThrow(Body, await readJson(request));
    return NextResponse.json(await verifyDriverPhoneSignIn(body.phone, body.code, body.device, body.name, { email: body.email, password: body.password }), { status: 201, headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.phone_verify" });
  }
}
