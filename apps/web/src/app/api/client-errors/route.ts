import { NextResponse } from "next/server";
import { z } from "zod";
import { assertSameOrigin } from "@/lib/csrf";
import { errorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { assertRateLimit } from "@/lib/rate-limit";
import { readJson, requestMeta } from "@/lib/request-meta";

export const dynamic = "force-dynamic";

const CrashReport = z.object({
  message: z.string().max(500),
  name: z.string().max(80).optional(),
  stack: z.string().max(4000).optional(),
  digest: z.string().max(80).nullable().optional(),
  where: z.string().max(40),
  url: z.string().max(500)
});

/**
 * POST /api/client-errors: a page crashed in someone's browser (the crash screen sends this).
 * Logged only (event "client.crash"), so "the screen went blank" can be traced to the line that threw.
 * Same-origin and rate limited; nothing is stored in the database.
 */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { ipAddress, userAgent } = requestMeta(request);
    await assertRateLimit("client_errors", ipAddress ?? "unknown", 20, 600, "Too many reports");
    const parsed = CrashReport.safeParse(await readJson(request));
    if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400 });
    // The query string can carry search text; keep the path only.
    const r = parsed.data;
    logger.error("client.crash", { where: r.where, path: r.url.split("?")[0], name: r.name, message: r.message, digest: r.digest ?? null, stack: r.stack, userAgent: userAgent?.slice(0, 200) ?? null });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err, { route: "client_errors.create" });
  }
}
