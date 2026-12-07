import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { assertSameOrigin } from "@/lib/csrf";
import { authenticateDriver } from "@/lib/driver-app";
import { errorResponse } from "@/lib/errors";
import { receiptForDriver, receiptSession } from "@/lib/driver-receipts";
import { getReadyRedisPublisher } from "@/lib/redis";
import { NO_STORE } from "../../../../../_shared";

type Params = { params: Promise<{ id: string; docId: string }> };

// The system viewer cannot attach the driver's Authorization header. Issue a
// short-lived capability for just this receipt, never the phone's bearer token.
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const auth = await authenticateDriver(request);
    const { id, docId } = await params;
    await receiptForDriver(auth, id, docId);
    const ticket = randomBytes(32).toString("hex");
    const redis = await getReadyRedisPublisher();
    await redis.set(`fuel-view:${ticket}`, JSON.stringify({ id, docId, sessionId: auth.sessionId }), "EX", 90);
    return NextResponse.json({ ticket }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.receipt_access" });
  }
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { id, docId } = await params;
    const ticket = new URL(request.url).searchParams.get("ticket");
    const auth = await receiptSession(z.string().regex(/^[a-f0-9]{64}$/).safeParse(ticket).data, id, docId);
    const file = await receiptForDriver(auth, id, docId);
    const { getDocument } = await import("@/lib/document-store");
    return new Response(new Uint8Array(await getDocument(file.fileKey)), { headers: {
      ...NO_STORE, "Content-Type": file.contentType, "Content-Disposition": "inline",
      "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff"
    } });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.receipt_view" });
  }
}
