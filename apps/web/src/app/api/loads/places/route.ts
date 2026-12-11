import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { errorResponse } from "@/lib/errors";
import { savedPlaces } from "@/lib/load-places";
import { cleanQuery } from "@/lib/text-input";

export const dynamic = "force-dynamic";

/** ?q= : this company's pickup and delivery places from earlier loads, for type-ahead. */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.write");
    const q = cleanQuery(new URL(request.url).searchParams.get("q") ?? "");
    return NextResponse.json({ places: await savedPlaces(ctx.organizationId, q) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "loads.places" });
  }
}
