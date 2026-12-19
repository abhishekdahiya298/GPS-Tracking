import { NextResponse } from "next/server";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { countLoads, createLoad, listLoads, LOAD_LIST_FILTERS, LoadInputSchema } from "@/lib/loads";
import { readJson, requestMeta } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";
import { cleanQuery } from "@/lib/text-input";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The organization's loads. ?filter=active (default) | ended | all, optional ?q= search, ?archived=1 for the archived ones.
 * Pages (the app, 2026-12-20): ?limit=N (1–200) and ?offset=M, newest first; the answer then also has `total`.
 */
export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.read");
    const sp = new URL(request.url).searchParams;
    const f = sp.get("filter");
    const filter = (LOAD_LIST_FILTERS as readonly string[]).includes(f ?? "") ? (f as (typeof LOAD_LIST_FILTERS)[number]) : "active";
    // ?archived=1: only the archived loads (the app's "Archived" chip); they are left out of every other list.
    const archived = sp.get("archived") === "1";
    const opts = { filter: archived ? ("all" as const) : filter, q: cleanQuery(sp.get("q") ?? undefined), ...(archived ? { archived: "only" as const } : {}) };
    const limit = Number(sp.get("limit"));
    if (Number.isInteger(limit) && limit > 0) {
      const offsetRaw = Number(sp.get("offset"));
      const offset = Number.isInteger(offsetRaw) && offsetRaw > 0 ? Math.min(offsetRaw, 100_000) : 0;
      const [loads, total] = await Promise.all([listLoads(ctx.organizationId, { ...opts, limit: Math.min(limit, 200), offset }), countLoads(ctx.organizationId, opts)]);
      return NextResponse.json({ loads, total, offset }, { headers: NO_STORE });
    }
    return NextResponse.json({ loads: await listLoads(ctx.organizationId, opts) }, { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "loads.list" });
  }
}

/** Creates a load and its driver link (returned once); texts the driver when asked and SMS is set up. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.write");
    const created = await createLoad(ctx, parseOrThrow(LoadInputSchema, await readJson(request)), requestMeta(request));
    return NextResponse.json(created, { status: 201, headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "loads.create" });
  }
}
