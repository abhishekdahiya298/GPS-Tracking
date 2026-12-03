import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { meter } from "@/lib/map-usage";
import { assertRateLimit } from "@/lib/rate-limit";
import { readJson } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";

/** Counts reported by the browser: only Google map tiles (fetched straight from Google). */
const Body = z.object({ provider: z.literal("google"), item: z.literal("map_tiles"), count: z.number().int().min(1).max(5_000) });

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    await assertRateLimit("mapusage", ctx.userId, 20, 60, "Too many reports.");
    const b = parseOrThrow(Body, await readJson(request));
    meter({ organizationId: ctx.organizationId, userId: ctx.userId }, b.provider, b.item, b.count);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return errorResponse(err, { route: "maps.usage" });
  }
}
