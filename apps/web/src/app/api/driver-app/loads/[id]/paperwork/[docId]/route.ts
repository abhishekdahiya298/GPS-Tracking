import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { assertSameOrigin } from "@/lib/csrf";
import { authenticateDriver } from "@/lib/driver-app";
import { paperworkDocForDriver, receiptSession, removeOwnPaperworkDoc } from "@/lib/driver-receipts";
import { deleteReasonOf } from "@/lib/document-trash";
import { errorResponse } from "@/lib/errors";
import { getReadyRedisPublisher } from "@/lib/redis";
import { NO_STORE } from "../../../../_shared";

type Params = { params: Promise<{ id: string; docId: string }> };
const scope = "paperwork-view";

/** POST (driver app): a 90-second ticket to open one of the load's shipment documents in the app's viewer. */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const auth = await authenticateDriver(request);
    const { id, docId } = await params;
    await paperworkDocForDriver(auth, id, docId);
    const ticket = randomBytes(32).toString("hex");
    const redis = await getReadyRedisPublisher();
    await redis.set(`${scope}:${ticket}`, JSON.stringify({ id, docId, sessionId: auth.sessionId }), "EX", 90);
    return NextResponse.json({ ticket }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.paperwork_access" });
  }
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { id, docId } = await params;
    const ticket = new URL(request.url).searchParams.get("ticket");
    const auth = await receiptSession(z.string().regex(/^[a-f0-9]{64}$/).safeParse(ticket).data, id, docId, scope);
    const file = await paperworkDocForDriver(auth, id, docId);
    const { getDocument } = await import("@/lib/document-store");
    return new Response(new Uint8Array(await getDocument(file.fileKey)), {
      headers: { ...NO_STORE, "Content-Type": file.contentType, "Content-Disposition": "inline", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" }
    });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.paperwork_view" });
  }
}

/** DELETE (driver app) {reason?}: the driver takes back a document they sent, while the load is still open. It goes to the office's 30-day trash. */
export async function DELETE(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const auth = await authenticateDriver(request);
    const { id, docId } = await params;
    await removeOwnPaperworkDoc(auth, id, docId, new Date(), await deleteReasonOf(request));
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.paperwork_remove" });
  }
}
