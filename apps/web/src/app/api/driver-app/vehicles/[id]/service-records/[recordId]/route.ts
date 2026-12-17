import { randomBytes } from "node:crypto";
import { assertSameOrigin } from "@/lib/csrf";
import { authenticateDriver } from "@/lib/driver-app";
import { receiptSession } from "@/lib/driver-receipts";
import { deleteReasonOf } from "@/lib/document-trash";
import { errorResponse } from "@/lib/errors";
import { getReadyRedisPublisher } from "@/lib/redis";
import { driverDocumentVehicle } from "@/lib/vehicle-documents";
import { removeServiceRecord, serviceRecordFile } from "@/lib/vehicle-service";

type Params = { params: Promise<{ id: string; recordId: string }> };
const scope = "vehicle-service-view";

/** POST: a 90-second ticket to open the invoice or receipt in the app's viewer. */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const auth = await authenticateDriver(request);
    const { id, recordId } = await params;
    await driverDocumentVehicle(auth, id);
    const ticket = randomBytes(32).toString("hex");
    const redis = await getReadyRedisPublisher();
    await redis.set(`${scope}:${ticket}`, JSON.stringify({ id, docId: recordId, sessionId: auth.sessionId }), "EX", 90);
    return Response.json({ ticket }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, { route: "driver_vehicle_service.access" });
  }
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { id, recordId } = await params;
    const ticket = new URL(request.url).searchParams.get("ticket") ?? "";
    const auth = await receiptSession(/^[a-f0-9]{64}$/.test(ticket) ? ticket : undefined, id, recordId, scope);
    const vehicle = await driverDocumentVehicle(auth, id);
    return await serviceRecordFile(vehicle.organizationId, id, recordId);
  } catch (error) {
    return errorResponse(error, { route: "driver_vehicle_service.view" });
  }
}

/** A driver removes a record they added, for one day (core driverCanDeleteServiceRecord). */
export async function DELETE(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const auth = await authenticateDriver(request);
    const { id, recordId } = await params;
    const vehicle = await driverDocumentVehicle(auth, id);
    await removeServiceRecord(vehicle.organizationId, id, recordId, { driverId: auth.driverId }, await deleteReasonOf(request));
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error, { route: "driver_vehicle_service.remove" });
  }
}
