import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { createPlace, listPlaces, PlaceInputSchema } from "@/lib/load-places";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";
import { cleanQuery } from "@/lib/text-input";

export const dynamic = "force-dynamic";

/** The company's saved places (address book for load stops). ?q= filters by name or address. */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.read");
    const q = cleanQuery(new URL(request.url).searchParams.get("q") ?? "");
    return NextResponse.json({ places: await listPlaces(ctx.organizationId, q) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "places.list" });
  }
}

/** Adds a place by hand (its pin is never moved by learning). */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.write");
    const created = await createPlace(ctx, parseOrThrow(PlaceInputSchema, await readJson(request)), requestMeta(request));
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return errorResponse(err, { route: "places.create" });
  }
}
