import { latinDigits } from "@rio-gps/core/digits";
import { driverCanDeleteServiceRecord, parseServiceCost, SERVICE_KINDS, serviceTotals } from "@rio-gps/core/vehicle-service";
import { getDb, schema } from "@rio-gps/db";
import { purgeCutoff, type DeleteReason } from "@rio-gps/core/document-trash";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { dateOnly } from "./date-input";
import { deleteDocument, DOCUMENT_TYPES, getDocument, putDocument, sniffType } from "./document-store";
import { writeAudit } from "./audit";
import { trashRow, type TrashItemDto } from "./document-trash";
import { NotFoundError, ValidationError } from "./errors";

/**
 * Service and repair history of a vehicle, with what each job cost and its invoice or receipt.
 *
 * Who does what (core vehicle-service): the company adds and removes any record (web, owner
 * app); the vehicle's driver adds records from the driver app and can remove only their own,
 * for a day. Official documents (registration, insurance…) stay in vehicle-documents: company
 * only, the driver reads them.
 */
const r = schema.vehicleServiceRecords;
const uuid = z.string().uuid();

export const ServiceRecordInput = z.object({
  kind: z.enum(SERVICE_KINDS).default("repair"),
  title: z.string().trim().min(1, "Say what was done").max(100),
  servicedOn: dateOnly(),
  /** As typed: "1,240.50", "$80"; empty = no amount. */
  cost: z.string().trim().max(20).optional(),
  currency: z.enum(["CAD", "USD"]).default("CAD"),
  vendor: z.string().trim().max(100).optional(),
  odometerKm: z
    .string()
    .trim()
    .max(9)
    .optional()
    .transform((v) => (v ? latinDigits(v) : v))
    .refine((v) => !v || /^\d{1,7}$/.test(v), "Enter the odometer as a whole number"),
  note: z.string().trim().max(500).optional()
});
export type ServiceRecordInput = z.infer<typeof ServiceRecordInput>;

export interface ServiceRecordDto {
  id: string;
  kind: string;
  title: string;
  servicedOn: string;
  costCents: number | null;
  currency: string;
  vendor: string | null;
  odometerKm: number | null;
  note: string | null;
  hasFile: boolean;
  contentType: string | null;
  /** Who added it: "driver" with their name, or "team". */
  addedBy: { kind: "driver" | "team"; name: string | null };
  createdAt: string;
  /** Driver app only: this driver can still remove it (their own, within a day). */
  canDelete?: boolean;
  /** Driver app only: this driver added it (for "2 from you" on the driver's home page). */
  mine?: boolean;
}

export async function listServiceRecords(organizationId: string, vehicleId: string, forDriverId?: string, now = new Date()): Promise<{ records: ServiceRecordDto[]; totals: Record<string, number> }> {
  const rows = await getDb()
    .select({ rec: r, driverName: schema.drivers.name, userName: schema.users.name })
    .from(r)
    .leftJoin(schema.drivers, eq(schema.drivers.id, r.driverId))
    .leftJoin(schema.users, eq(schema.users.id, r.userId))
    .where(and(eq(r.organizationId, organizationId), eq(r.vehicleId, vehicleId), isNull(r.deletedAt)))
    .orderBy(desc(r.servicedOn), desc(r.createdAt))
    .limit(500);
  const records = rows.map(({ rec, driverName, userName }) => ({
    id: rec.id,
    kind: rec.kind,
    title: rec.title,
    servicedOn: rec.servicedOn,
    costCents: rec.costCents,
    currency: rec.currency,
    vendor: rec.vendor,
    odometerKm: rec.odometerKm,
    note: rec.note,
    hasFile: rec.fileKey !== null,
    contentType: rec.contentType,
    addedBy: rec.driverId ? { kind: "driver" as const, name: driverName } : { kind: "team" as const, name: userName },
    createdAt: rec.createdAt.toISOString(),
    ...(forDriverId ? { canDelete: driverCanDeleteServiceRecord(rec, forDriverId, now), mine: rec.driverId === forDriverId } : {})
  }));
  return { records, totals: serviceTotals(records) };
}

/** Adds a record; `data` is the invoice or receipt (optional). Exactly one of userId / driverId says who added it. */
export async function addServiceRecord(organizationId: string, vehicleId: string, input: ServiceRecordInput, file: { data: Buffer; fileName: string | null } | null, by: { userId: string } | { driverId: string }): Promise<string> {
  const costCents = parseServiceCost(input.cost);
  if (Number.isNaN(costCents)) throw new ValidationError("Enter the cost as an amount, like 1240.50");
  let stored: { fileKey: string; contentType: string; bytes: number; fileName: string | null } | null = null;
  if (file) {
    const contentType = sniffType(file.data);
    if (!contentType || !DOCUMENT_TYPES.includes(contentType)) throw new ValidationError("Choose a PDF or a photo (JPG, PNG, WebP or HEIC).");
    stored = { fileKey: await putDocument(organizationId, vehicleId, contentType, file.data), contentType, bytes: file.data.length, fileName: file.fileName?.slice(0, 120) ?? null };
  }
  try {
    const [row] = await getDb()
      .insert(r)
      .values({
        organizationId,
        vehicleId,
        kind: input.kind,
        title: input.title,
        servicedOn: input.servicedOn,
        costCents,
        currency: input.currency,
        vendor: input.vendor || null,
        odometerKm: input.odometerKm ? Number(input.odometerKm) : null,
        note: input.note || null,
        ...(stored ?? {}),
        ...("driverId" in by ? { driverId: by.driverId } : { userId: by.userId })
      })
      .returning({ id: r.id });
    return row!.id;
  } catch (error) {
    if (stored) await deleteDocument(stored.fileKey).catch(() => undefined);
    throw error;
  }
}

async function findRecord(organizationId: string, vehicleId: string, recordId: string, trash = false, now = new Date()) {
  if (!uuid.safeParse(recordId).success) throw new NotFoundError("Record unavailable");
  const [rec] = await getDb()
    .select()
    .from(r)
    .where(and(eq(r.organizationId, organizationId), eq(r.vehicleId, vehicleId), eq(r.id, recordId), trash ? and(gt(r.deletedAt, purgeCutoff(now)), isNull(r.purgedAt)) : isNull(r.deletedAt)));
  if (!rec) throw new NotFoundError("Record unavailable");
  return rec;
}

/**
 * Moves a record (and its invoice or receipt) to the 30-day trash; the file is kept until the purge.
 * With `by.driverId`, only that driver's own record within a day (core rule).
 */
export async function removeServiceRecord(organizationId: string, vehicleId: string, recordId: string, by: { userId: string } | { driverId: string }, reason: DeleteReason | null = null, now = new Date()): Promise<void> {
  const rec = await findRecord(organizationId, vehicleId, recordId);
  const driverId = "driverId" in by ? by.driverId : null;
  if (driverId && !driverCanDeleteServiceRecord(rec, driverId, now)) throw new ValidationError("You can remove a record you added for one day. After that, ask your company to remove it.");
  await getDb()
    .update(r)
    .set({ deletedAt: now, deletedByUserId: "userId" in by ? by.userId : null, deletedByDriverId: driverId, deleteReason: reason })
    .where(and(eq(r.id, rec.id), isNull(r.deletedAt)));
  await writeAudit({ action: driverId ? "vehicle.service_record_removed_by_driver" : "vehicle.service_record_removed", actorUserId: "userId" in by ? by.userId : null, organizationId, targetType: "vehicle", targetId: vehicleId, metadata: { recordId, reason, trash: true, ...(driverId ? { driverId } : {}) } });
}

export async function serviceRecordTrash(organizationId: string, vehicleId: string, now = new Date()): Promise<TrashItemDto[]> {
  const rows = await getDb()
    .select({ rec: r, userName: schema.users.name, driverName: schema.drivers.name })
    .from(r)
    .leftJoin(schema.users, eq(schema.users.id, r.deletedByUserId))
    .leftJoin(schema.drivers, eq(schema.drivers.id, r.deletedByDriverId))
    .where(and(eq(r.organizationId, organizationId), eq(r.vehicleId, vehicleId), gt(r.deletedAt, purgeCutoff(now)), isNull(r.purgedAt)))
    .orderBy(desc(r.deletedAt))
    .limit(100);
  return rows.map(({ rec, userName, driverName }) => trashRow({ id: rec.id, label: rec.title, contentType: rec.fileKey ? rec.contentType : null, fileName: rec.fileName, deletedAt: rec.deletedAt, by: userName ?? driverName ?? null, reason: rec.deleteReason }, now));
}

export async function restoreServiceRecord(organizationId: string, vehicleId: string, recordId: string, userId: string, meta: { ipAddress: string | null; userAgent: string | null }, now = new Date()): Promise<void> {
  if (!uuid.safeParse(recordId).success) throw new NotFoundError("Record unavailable");
  const [row] = await getDb()
    .update(r)
    .set({ deletedAt: null, deletedByUserId: null, deletedByDriverId: null, deleteReason: null })
    .where(and(eq(r.organizationId, organizationId), eq(r.vehicleId, vehicleId), eq(r.id, recordId), gt(r.deletedAt, purgeCutoff(now)), isNull(r.purgedAt)))
    .returning({ id: r.id });
  if (!row) throw new NotFoundError("This record is no longer in the trash");
  await writeAudit({ action: "vehicle.service_record_restored", actorUserId: userId, organizationId, targetType: "vehicle", targetId: vehicleId, metadata: { recordId }, ...meta });
}

export async function serviceRecordFile(organizationId: string, vehicleId: string, recordId: string, download = false, trash = false): Promise<Response> {
  const rec = await findRecord(organizationId, vehicleId, recordId, trash);
  if (!rec.fileKey || !rec.contentType) throw new NotFoundError("Record unavailable");
  const suffix = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[rec.contentType] ?? "bin";
  return new Response(new Uint8Array(await getDocument(rec.fileKey)), {
    headers: {
      "Content-Type": rec.contentType,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="service-record.${suffix}"`,
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

/**
 * The team edits a record's details (any record, also one a driver added); `file` replaces or adds
 * the invoice or receipt. A replaced file stays in the store (nothing is lost by an edit).
 */
export async function updateServiceRecord(organizationId: string, vehicleId: string, recordId: string, input: ServiceRecordInput, file: { data: Buffer; fileName: string | null } | null, userId: string, meta: { ipAddress: string | null; userAgent: string | null }): Promise<void> {
  const rec = await findRecord(organizationId, vehicleId, recordId);
  const costCents = parseServiceCost(input.cost);
  if (Number.isNaN(costCents)) throw new ValidationError("Enter the cost as an amount, like 1240.50");
  let stored: { fileKey: string; contentType: string; bytes: number; fileName: string | null } | null = null;
  if (file) {
    const contentType = sniffType(file.data);
    if (!contentType || !DOCUMENT_TYPES.includes(contentType)) throw new ValidationError("Choose a PDF or a photo (JPG, PNG, WebP or HEIC).");
    stored = { fileKey: await putDocument(organizationId, vehicleId, contentType, file.data), contentType, bytes: file.data.length, fileName: file.fileName?.slice(0, 120) ?? null };
  }
  const [row] = await getDb()
    .update(r)
    .set({
      kind: input.kind,
      title: input.title,
      servicedOn: input.servicedOn,
      costCents,
      currency: input.currency,
      vendor: input.vendor || null,
      odometerKm: input.odometerKm ? Number(input.odometerKm) : null,
      note: input.note || null,
      ...(stored ?? {})
    })
    .where(and(eq(r.id, rec.id), isNull(r.deletedAt)))
    .returning({ id: r.id });
  if (!row) {
    if (stored) await deleteDocument(stored.fileKey).catch(() => undefined);
    throw new NotFoundError("Record unavailable");
  }
  await writeAudit({ action: "vehicle.service_record_updated", actorUserId: userId, organizationId, targetType: "vehicle", targetId: vehicleId, metadata: { recordId, kind: input.kind, fileReplaced: !!stored }, ...meta });
}
