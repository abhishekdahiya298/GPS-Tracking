import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, requireTenantContext } from "@/lib/authz";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { PACKET_PARTS } from "@rio-gps/core/packet";
import { buildLoadPacket, loadPaperwork, sendLoadPacket } from "@/lib/paperwork";
import { readJson } from "@/lib/request-meta";
import { parseOrThrow } from "@/lib/vehicles";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** Which part: ?part=all|pickup|delivery|custom and, for custom, ?docs=id,id (GET) or documentIds (POST). */
const Choice = z.object({ part: z.enum(PACKET_PARTS).default("all"), documentIds: z.array(z.string().uuid()).max(100).optional() });

/** GET: the load packet PDF (summary page, then the chosen documents). */
export async function GET(request: Request, { params }: Params) {
  try {
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.read");
    const q = new URL(request.url).searchParams;
    const choice = parseOrThrow(Choice, { part: q.get("part") ?? undefined, documentIds: q.get("docs")?.split(",").filter(Boolean) });
    const { pdf, filename } = await buildLoadPacket(ctx.organizationId, (await params).id, choice);
    const download = q.get("download") === "1";
    return new NextResponse(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`, "Cache-Control": "no-store" } });
  } catch (err) {
    return errorResponse(err, { route: "loads.packet_get" });
  }
}

/** POST {to?: string[], part?, documentIds?}: email the packet (or one part of it) now, to the list given or the company defaults. */
export async function POST(request: Request, { params }: Params) {
  try {
    assertSameOrigin(request);
    const ctx = await requireTenantContext(request);
    requirePermission(ctx, "loads.write");
    const { id } = await params;
    const body = parseOrThrow(Choice.extend({ to: z.array(z.string().trim().email()).min(1).max(11).optional() }), await readJson(request));
    const r = await sendLoadPacket(ctx.organizationId, id, ctx.userId, "manual", body.to, { part: body.part, documentIds: body.documentIds });
    return NextResponse.json({ ...r, paperwork: await loadPaperwork(ctx.organizationId, id) });
  } catch (err) {
    return errorResponse(err, { route: "loads.packet_send" });
  }
}
