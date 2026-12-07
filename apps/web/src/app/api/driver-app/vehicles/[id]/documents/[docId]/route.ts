import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { randomBytes } from "node:crypto";
import { authenticateDriver } from "@/lib/driver-app";
import { receiptSession } from "@/lib/driver-receipts";
import { getReadyRedisPublisher } from "@/lib/redis";
import { driverDocumentVehicle, findVehicleDocument, vehicleDocumentResponse } from "@/lib/vehicle-documents";

type Params = { params: Promise<{ id: string; docId: string }> };
const scope = "vehicle-doc-view";

export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const auth = await authenticateDriver(request);
    const { id, docId } = await params;
    const vehicle = await driverDocumentVehicle(auth, id);
    await findVehicleDocument(vehicle.organizationId, id, docId);
    const ticket = randomBytes(32).toString("hex");
    const redis = await getReadyRedisPublisher();
    await redis.set(`${scope}:${ticket}`, JSON.stringify({ id, docId, sessionId: auth.sessionId }), "EX", 90);
    return Response.json({ ticket }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, { route: "driver_vehicle_documents.access" });
  }
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { id, docId } = await params;
    const ticket = new URL(request.url).searchParams.get("ticket") ?? "";
    const auth = await receiptSession(/^[a-f0-9]{64}$/.test(ticket) ? ticket : undefined, id, docId, scope);
    const vehicle = await driverDocumentVehicle(auth, id);
    return await vehicleDocumentResponse(await findVehicleDocument(vehicle.organizationId, id, docId));
  } catch (error) {
    return errorResponse(error, { route: "driver_vehicle_documents.view" });
  }
}
