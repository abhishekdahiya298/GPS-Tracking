import { getDb, schema } from "@rio-gps/db";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import type { DeleteReason } from "@rio-gps/core/document-trash";
import { writeAudit } from "./audit";
import { driverLoads, type DriverAuth } from "./driver-app";
import { NotFoundError, ValidationError } from "./errors";
import { FUEL_RECEIPT } from "./fuel-receipts";
import { getReadyRedisPublisher } from "./redis";
import { DRIVER_DONE_DAYS } from "./driver-load-list";

export async function receiptSession(ticket: string | undefined, id: string, docId: string, scope = "fuel-view"): Promise<DriverAuth> {
  if (!ticket) throw new NotFoundError("Receipt unavailable");
  const redis = await getReadyRedisPublisher();
  const grant = JSON.parse(await redis.get(`${scope}:${ticket}`) ?? "null");
  if (grant?.id !== id || grant.docId !== docId) throw new NotFoundError("Receipt unavailable");
  const s = schema.driverAppSessions;
  const d = schema.drivers;
  const [session] = await getDb().select({ sessionId: s.id, driverId: s.driverId, organizationId: s.organizationId })
    .from(s).innerJoin(d, eq(s.driverId, d.id))
    .where(and(eq(s.id, grant.sessionId), isNull(s.revokedAt), eq(d.status, "active")));
  if (!session) throw new NotFoundError("Receipt unavailable");
  return session;
}

export async function receiptForDriver(auth: DriverAuth, id: string, docId: string) {
  if (![id, docId].every(v => z.string().uuid().safeParse(v).success)) throw new NotFoundError("Receipt unavailable");
  const load = (await driverLoads(auth, { doneDays: DRIVER_DONE_DAYS })).find(l => l.id === id && l.canAddFuelReceipt);
  if (!load) throw new NotFoundError("Receipt unavailable");
  const d = schema.loadDocuments;
  const [file] = await getDb().select({ fileKey: d.fileKey, contentType: d.contentType }).from(d)
    .where(and(eq(d.organizationId, load.from.id), eq(d.loadId, id), eq(d.id, docId),
      eq(d.driverId, auth.driverId), eq(d.stop, "fuel"), eq(d.itemKey, FUEL_RECEIPT), isNull(d.deletedAt)));
  if (!file) throw new NotFoundError("Receipt unavailable");
  return file;
}

/**
 * A shipment document (BOL, POD, photo) of one of the driver's loads, for the driver app: any
 * driver on the load opens what was sent from the road (a team load has two equal drivers).
 * Company documents (rate confirmation…) and other drivers' fuel receipts are never here.
 */
export async function paperworkDocForDriver(auth: DriverAuth, id: string, docId: string) {
  if (![id, docId].every(v => z.string().uuid().safeParse(v).success)) throw new NotFoundError("Document unavailable");
  const load = (await driverLoads(auth, { doneDays: DRIVER_DONE_DAYS })).find(l => l.id === id);
  if (!load) throw new NotFoundError("Document unavailable");
  const d = schema.loadDocuments;
  const [file] = await getDb().select({ id: d.id, fileKey: d.fileKey, contentType: d.contentType, driverId: d.driverId }).from(d)
    .where(and(eq(d.organizationId, load.from.id), eq(d.loadId, id), eq(d.id, docId), inArray(d.stop, ["pickup", "delivery"]), isNotNull(d.driverId), isNull(d.deletedAt)));
  if (!file) throw new NotFoundError("Document unavailable");
  return { ...file, load };
}

/**
 * The driver takes back a document they sent (a wrong or blurry photo), while the load is still
 * open. After delivery the paperwork is the company's record: the company removes it if needed.
 * It goes to the same 30-day trash as the office's removals, so the office can restore it.
 */
export async function removeOwnPaperworkDoc(auth: DriverAuth, id: string, docId: string, now = new Date(), reason: DeleteReason | null = null): Promise<void> {
  const file = await paperworkDocForDriver(auth, id, docId);
  if (file.driverId !== auth.driverId) throw new ValidationError("Only the driver who sent this can remove it. Ask your dispatcher.");
  if (file.load.status === "delivered") throw new ValidationError("This load is delivered. Ask your dispatcher to remove or replace the document.");
  const d = schema.loadDocuments;
  const [row] = await getDb()
    .update(d)
    .set({ deletedAt: now, deletedByDriverId: auth.driverId, deletedByUserId: null, deleteReason: reason })
    .where(and(eq(d.id, file.id), isNull(d.deletedAt)))
    .returning({ itemKey: d.itemKey });
  if (!row) throw new NotFoundError("Document unavailable");
  await getDb().insert(schema.loadEvents).values({ organizationId: file.load.from.id, loadId: id, type: "paperwork_removed", at: now, detail: { item: row.itemKey, by: "driver", removedByDriver: true, documentId: docId, ...(reason ? { reason } : {}) } });
  await writeAudit({ action: "paperwork.document_removed_by_driver", actorUserId: null, organizationId: file.load.from.id, targetType: "load", targetId: id, metadata: { documentId: docId, driverId: auth.driverId, reason, trash: true } });
}

/** What drivers sent for a load (shipment documents only), per paperwork item, for the driver app's "View" and "Remove". */
export async function driverSentDocs(organizationId: string, loadId: string, driverId: string): Promise<Record<string, { id: string; at: string; contentType: string; mine: boolean }[]>> {
  const d = schema.loadDocuments;
  const rows = await getDb().select({ id: d.id, itemKey: d.itemKey, contentType: d.contentType, capturedAt: d.capturedAt, createdAt: d.createdAt, driverId: d.driverId }).from(d)
    .where(and(eq(d.organizationId, organizationId), eq(d.loadId, loadId), inArray(d.stop, ["pickup", "delivery"]), isNotNull(d.driverId), isNull(d.deletedAt)))
    .orderBy(d.createdAt);
  const out: Record<string, { id: string; at: string; contentType: string; mine: boolean }[]> = {};
  for (const r of rows) (out[r.itemKey] ??= []).push({ id: r.id, at: (r.capturedAt ?? r.createdAt).toISOString(), contentType: r.contentType, mine: r.driverId === driverId });
  return out;
}
