import { isDeleteReason, purgeCutoff, trashDaysLeft, type DeleteReason } from "@rio-gps/core/document-trash";
import { getDb, schema } from "@rio-gps/db";
import { and, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { deleteDocument } from "./document-store";
import { logger } from "./logger";
import { readJson } from "./request-meta";

/**
 * The 30-day document trash (server side). Removing a load, driver or vehicle document or a
 * service record only marks the row (deleted_at, who, why); the file stays in the document store.
 * The office restores it from "Recently deleted" for 30 days; then the daily purge erases the file
 * and sets purged_at. Rules and copy: @rio-gps/core/document-trash.
 */

export interface TrashItemDto {
  id: string;
  /** "Seal photo", "Insurance", "Oil change". */
  label: string;
  contentType: string | null;
  fileName: string | null;
  deletedAt: string;
  /** Who moved it to the trash (team member or driver), when known. */
  by: string | null;
  reason: DeleteReason | null;
  daysLeft: number;
}

export interface TrashBy {
  userId?: string | null;
  driverId?: string | null;
  reason?: DeleteReason | null;
}

export function trashRow(r: { id: string; label: string; contentType: string | null; fileName: string | null; deletedAt: Date | null; by: string | null; reason: string | null }, now = new Date()): TrashItemDto {
  const deletedAt = r.deletedAt ?? now;
  return {
    id: r.id,
    label: r.label,
    contentType: r.contentType,
    fileName: r.fileName,
    deletedAt: deletedAt.toISOString(),
    by: r.by,
    reason: isDeleteReason(r.reason) ? r.reason : null,
    daysLeft: trashDaysLeft(deletedAt, now)
  };
}

/** The optional reason chip from a DELETE request: JSON body {reason} or ?reason=. Unknown values are dropped. */
export async function deleteReasonOf(request: Request): Promise<DeleteReason | null> {
  const q = new URL(request.url).searchParams.get("reason");
  if (isDeleteReason(q)) return q;
  const body = (await readJson(request).catch(() => null)) as { reason?: unknown } | null;
  return isDeleteReason(body?.reason) ? body.reason : null;
}

/** `?trash=1`: open a file that's in the trash (Recently deleted preview). Needs documents.delete. */
export function wantsTrash(request: Request): boolean {
  return new URL(request.url).searchParams.get("trash") === "1";
}

type TrashTable = typeof schema.loadDocuments | typeof schema.driverDocuments | typeof schema.vehicleDocuments | typeof schema.vehicleServiceRecords;
const TABLES: { name: string; table: TrashTable }[] = [
  { name: "load_documents", table: schema.loadDocuments },
  { name: "driver_documents", table: schema.driverDocuments },
  { name: "vehicle_documents", table: schema.vehicleDocuments },
  { name: "vehicle_service_records", table: schema.vehicleServiceRecords }
];

/**
 * Erases the files of everything deleted more than 30 days ago and marks those rows purged.
 * Batched and idempotent: a row is marked only after its file is gone (a missing file counts as
 * gone), so a failed erase is simply tried again on the next run.
 */
export async function purgeDeletedDocuments(now = new Date(), batch = 200, maxRounds = 50): Promise<number> {
  const cutoff = purgeCutoff(now);
  let purged = 0;
  for (const { name, table } of TABLES) {
    for (let round = 0; round < maxRounds; round++) {
      const rows = await getDb()
        .select({ id: table.id, fileKey: table.fileKey })
        .from(table)
        .where(and(isNotNull(table.deletedAt), lt(table.deletedAt, cutoff), isNull(table.purgedAt)))
        .orderBy(table.deletedAt)
        .limit(batch);
      if (!rows.length) break;
      const done: string[] = [];
      for (const r of rows) {
        try {
          if (r.fileKey) await deleteDocument(r.fileKey);
          done.push(r.id);
        } catch (err) {
          logger.error("documents.purge_file_failed", { table: name, id: r.id }, err);
        }
      }
      if (done.length) {
        await getDb()
          .update(table)
          .set({ purgedAt: now })
          .where(and(inArray(table.id, done), isNull(table.purgedAt), sql`${table.deletedAt} is not null`));
        purged += done.length;
      }
      // Every row failed: stop this table for now rather than loop on the same rows.
      if (!done.length || rows.length < batch) break;
    }
  }
  return purged;
}

const g = globalThis as unknown as { __rioDocumentPurge?: NodeJS.Timeout };

/** Once a day (and shortly after start): erase files that have been in the trash for 30 days. */
export function startDocumentPurgeScheduler(intervalMs = 24 * 3_600_000) {
  if (g.__rioDocumentPurge) return;
  const tick = () =>
    purgeDeletedDocuments().then(
      (n) => n > 0 && logger.info("documents.purged", { files: n }),
      (err) => logger.error("documents.purge_failed", {}, err)
    );
  setTimeout(tick, 90_000).unref?.();
  g.__rioDocumentPurge = setInterval(tick, intervalMs);
  g.__rioDocumentPurge.unref?.();
  logger.info("documents.purge_scheduler_started", { intervalHours: intervalMs / 3_600_000 });
}
