import { driverSentDocs } from "@/lib/driver-receipts";
import { NextResponse } from "next/server";
import { z } from "zod";
import { assertSameOrigin } from "@/lib/csrf";
import { FUEL_RECEIPT } from "@/lib/fuel-receipts";
import { authenticateDriver, driverLoads } from "@/lib/driver-app";
import { DRIVER_DONE_DAYS, PAPERWORK_OPEN_DAYS } from "@/lib/driver-load-list";
import { errorResponse, NotFoundError, ValidationError } from "@/lib/errors";
import { addLoadDocument, loadPaperwork } from "@/lib/paperwork";
import { assertRateLimit } from "@/lib/rate-limit";
import { readUpload } from "@/lib/upload";
import { NO_STORE } from "../../../_shared";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/**
 * The driver may only see and add paperwork for loads that are theirs in the app. Seeing works for
 * every load on the Done list (7 days); adding closes 24 hours after delivery.
 */
async function myLoad(request: Request, id: string, mode: "view" | "add") {
  const auth = await authenticateDriver(request);
  if (!z.string().uuid().safeParse(id).success) throw new NotFoundError("That load isn't yours");
  const load = (await driverLoads(auth, { doneDays: DRIVER_DONE_DAYS })).find((l) => l.id === id);
  if (!load) throw new NotFoundError("That load isn't yours");
  if (mode === "add" && !paperworkOpen(load)) throw new ValidationError("Paperwork for this load closed 24 hours after delivery. Ask your company to add anything missing.");
  return { auth, organizationId: load.from.id, canAddFuelReceipt: load.canAddFuelReceipt };
}

const paperworkOpen = (l: { status: string; deliveredAt: string | null }) => l.status !== "delivered" || !l.deliveredAt || Date.now() - new Date(l.deliveredAt).getTime() <= PAPERWORK_OPEN_DAYS * 86_400_000;

function driverView(pw: Awaited<ReturnType<typeof loadPaperwork>>, allowed: boolean, sent: Awaited<ReturnType<typeof driverSentDocs>> = {}) {
  const docs = allowed ? pw.fuelReceipts : undefined;
  return {
    // `files`: what drivers sent for the item (to open, and to take back their own before delivery).
    items: pw.items.map(i => ({ key: i.key, stop: i.stop, label: i.label, kind: i.kind, mode: i.mode, due: i.due, missing: i.missing, count: i.docs.length, last: i.docs.at(-1)?.at ?? null, files: sent[i.key] ?? [] })),
    missing: pw.missing,
    fuel: docs ? {
      count: docs.length,
      last: docs.at(-1)?.at ?? null,
      receipts: docs.map(({ id, at, contentType }) => ({ id, at, contentType })).reverse()
    } : undefined
  };
}

/** GET (driver app): what to send for this load, what's already in, what's missing. */
export async function GET(request: Request, { params }: Params) {
  try {
    const { auth, organizationId, canAddFuelReceipt } = await myLoad(request, (await params).id, "view");
    const pw = await loadPaperwork(organizationId, (await params).id, auth.driverId);
    // The driver sees the list and their counts, not who on the team uploaded what.
    return NextResponse.json(driverView(pw, canAddFuelReceipt, await driverSentDocs(organizationId, (await params).id, auth.driverId)), { headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.paperwork" });
  }
}

/** POST multipart {file, itemKey, method, lat, lon, capturedAt} (driver app): a scan, photo or file. */
export async function POST(request: Request, { params }: Params) {
  try {
    const { id } = await params;
    assertSameOrigin(request);
    const { auth, organizationId, canAddFuelReceipt } = await myLoad(request, id, "add");
    await assertRateLimit("paperwork_upload", auth.driverId, 120, 3600, "Too many uploads. Try again in a while.");
    const up = await readUpload(request);
    if (up.itemKey === FUEL_RECEIPT && !canAddFuelReceipt) throw new NotFoundError("Fuel receipts are unavailable for this load");
    if (!up.itemKey) throw new ValidationError("Choose what this file is");
    const num = (v: string | undefined, lo: number, hi: number) => {
      const n = v === undefined || v === "" ? NaN : Number(v);
      return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
    };
    const at = up.fields.capturedAt ? new Date(up.fields.capturedAt) : null;
    const method = ["scan", "camera", "upload"].includes(up.fields.method ?? "") ? (up.fields.method as "scan" | "camera" | "upload") : "upload";
    await addLoadDocument({
      organizationId,
      loadId: id,
      itemKey: up.itemKey,
      data: up.data,
      fileName: up.fileName,
      method,
      latitude: num(up.fields.lat, -90, 90),
      longitude: num(up.fields.lon, -180, 180),
      capturedAt: at && !Number.isNaN(at.getTime()) && at.getTime() < Date.now() + 120_000 ? at : null,
      driverId: auth.driverId
    });
    const pw = await loadPaperwork(organizationId, id, auth.driverId);
    // With the files, like GET: the app shows this answer straight away, and the driver must see
    // (and be able to open or take back) what they have just sent without pulling to refresh.
    return NextResponse.json(driverView(pw, canAddFuelReceipt, await driverSentDocs(organizationId, id, auth.driverId)), { status: 201, headers: NO_STORE });
  } catch (err) {
    return errorResponse(err, { route: "driver_app.paperwork_upload" });
  }
}
