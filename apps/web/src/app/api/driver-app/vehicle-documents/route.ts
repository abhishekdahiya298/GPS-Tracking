import { authenticateDriver } from "@/lib/driver-app";
import { errorResponse } from "@/lib/errors";
import { driverDocumentVehicles, listVehicleDocuments } from "@/lib/vehicle-documents";

export async function GET(request: Request) {
  try {
    const auth = await authenticateDriver(request);
    const vehicles = await driverDocumentVehicles(auth);
    const assignments = await Promise.all(vehicles.map(async v => ({
      id: v.id,
      name: v.name,
      company: v.company,
      documents: await listVehicleDocuments(v.organizationId, v.id)
    })));
    return Response.json({ assignments }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error, { route: "driver_vehicle_documents.assignments" });
  }
}
