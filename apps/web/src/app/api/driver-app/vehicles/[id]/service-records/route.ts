import { assertSameOrigin } from "@/lib/csrf";
import { authenticateDriver } from "@/lib/driver-app";
import { errorResponse } from "@/lib/errors";
import { readOptionalUpload } from "@/lib/upload";
import { driverDocumentVehicle } from "@/lib/vehicle-documents";
import { addServiceRecord, listServiceRecords, ServiceRecordInput } from "@/lib/vehicle-service";
import { parseOrThrow } from "@/lib/vehicles";

type Params = { params: Promise<{ id: string }> };
const NO_STORE = { "Cache-Control": "no-store" };

/** The service and repair history of the truck this driver drives (their company's vehicle only). */
export async function GET(request: Request, { params }: Params) {
  try {
    const auth = await authenticateDriver(request);
    const vehicle = await driverDocumentVehicle(auth, (await params).id);
    return Response.json({ vehicle, ...(await listServiceRecords(vehicle.organizationId, vehicle.id, auth.driverId)) }, { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, { route: "driver_vehicle_service.list" });
  }
}

/** The driver adds a repair, service or receipt from the road (photo or PDF optional). */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const auth = await authenticateDriver(request);
    const vehicle = await driverDocumentVehicle(auth, (await params).id);
    const { fields, data, fileName } = await readOptionalUpload(request);
    await addServiceRecord(vehicle.organizationId, vehicle.id, parseOrThrow(ServiceRecordInput, fields), data ? { data, fileName } : null, { driverId: auth.driverId });
    return Response.json({ vehicle, ...(await listServiceRecords(vehicle.organizationId, vehicle.id, auth.driverId)) }, { status: 201, headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, { route: "driver_vehicle_service.add" });
  }
}
