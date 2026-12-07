import { authenticateDriver } from "@/lib/driver-app";
import { errorResponse } from "@/lib/errors";
import { driverDocumentVehicle, listVehicleDocuments } from "@/lib/vehicle-documents";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const auth = await authenticateDriver(request);
    const vehicle = await driverDocumentVehicle(auth, (await params).id);
    return Response.json({ vehicle, documents: await listVehicleDocuments(vehicle.organizationId, vehicle.id) },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, { route: "driver_vehicle_documents.list" });
  }
}
