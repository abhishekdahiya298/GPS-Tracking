import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { readJson, requestMeta } from "@/lib/request-meta";
import { getVehicleTruckProfile, setVehicleTruckProfile, TruckProfileSchema } from "@/lib/truck-routes";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** The vehicle's size, weight and hazardous goods for truck-safe routes (custom: false = the standard rig). */
export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.read");
    return NextResponse.json(await getVehicleTruckProfile(ctx.organizationId, (await params).id), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "vehicles.truck_profile.get" });
  }
}

export async function PUT(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.update");
    const { id } = await params;
    await setVehicleTruckProfile(ctx, id, parseOrThrow(TruckProfileSchema, await readJson(request)), requestMeta(request));
    return NextResponse.json(await getVehicleTruckProfile(ctx.organizationId, id));
  } catch (err) {
    return errorResponse(err, { route: "vehicles.truck_profile.put" });
  }
}

/** Back to the standard 53 ft rig. */
export async function DELETE(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "vehicles.update");
    await setVehicleTruckProfile(ctx, (await params).id, null, requestMeta(request));
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return errorResponse(err, { route: "vehicles.truck_profile.delete" });
  }
}
