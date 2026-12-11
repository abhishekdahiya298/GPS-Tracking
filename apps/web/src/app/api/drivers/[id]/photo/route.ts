import { z } from "zod";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { driverPhotoForCompany } from "@/lib/driver-photo";
import { errorResponse, NotFoundError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** The picture a driver set in the driver app, for the driver's company (website and owner app). 404 when none. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) throw new NotFoundError("Driver not found");
    return await driverPhotoForCompany(ctx.organizationId, id);
  } catch (err) {
    return errorResponse(err, { route: "drivers.photo" });
  }
}
