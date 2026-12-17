import type { TenantContext } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { purgeCutoff, type DeleteReason } from "@rio-gps/core/document-trash";
import { z } from "zod";
import { writeAudit } from "./audit";
import { trashRow, type TrashItemDto } from "./document-trash";
import { deleteDocument, getDocument, MAX_DOCUMENT_BYTES, putDocument, sniffType } from "./document-store";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";

import { DRIVER_DOC_KINDS, DRIVER_DOC_LABEL, type DriverDocKind } from "./driver-document-kinds";
import { dateOnly } from "./date-input";

export { DRIVER_DOC_KINDS, DRIVER_DOC_LABEL, type DriverDocKind };

export interface DriverDocumentDto {
  id: string;
  kind: DriverDocKind;
  title: string;
  fileName: string;
  contentType: string;
  bytes: number;
  expiresOn: string | null;
  createdAt: string;
  /** The driver added it from the app (else the company did). */
  addedByDriver: boolean;
  /**
   * Kept on the driver's own record and shared with every company the driver accepted. The
   * company sees it but can't remove it; the driver can replace or remove it.
   */
  shared: boolean;
}

export const DriverDocumentFieldsSchema = z.object({
  kind: z.enum(DRIVER_DOC_KINDS, { message: "Choose what this document is" }),
  title: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(80).optional()),
  expiresOn: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), dateOnly().optional())
});

/**
 * Driver paperwork belongs to carriers: the company that hired the driver keeps it. Brokers
 * (loads-only companies) follow other carriers' drivers and never see or add these.
 */
function assertCarrier(ctx: TenantContext) {
  if (ctx.modules && !ctx.modules.includes("gps")) throw new ForbiddenError("Driver documents are for carriers with their own drivers.");
}

async function driverOf(organizationId: string, driverId: string) {
  if (!z.string().uuid().safeParse(driverId).success) throw new NotFoundError("Driver not found");
  const [d] = await getDb()
    .select({ id: schema.drivers.id, name: schema.drivers.name })
    .from(schema.drivers)
    .where(and(eq(schema.drivers.id, driverId), eq(schema.drivers.organizationId, organizationId)));
  if (!d) throw new NotFoundError("Driver not found");
  return d;
}

type DocRow = typeof schema.driverDocuments.$inferSelect;
const toDto = (r: DocRow, shared = false): DriverDocumentDto => ({
  id: r.id,
  kind: (DRIVER_DOC_KINDS as readonly string[]).includes(r.kind) ? (r.kind as DriverDocKind) : "other",
  title: r.title || DRIVER_DOC_LABEL[(r.kind as DriverDocKind) ?? "other"] || "Document",
  fileName: r.fileName ?? "document",
  contentType: r.contentType,
  bytes: r.bytes,
  expiresOn: r.expiresOn,
  createdAt: r.createdAt.toISOString(),
  addedByDriver: r.userId === null,
  shared
});

/**
 * The driver's own record rows (link "self") for the phone of this company's driver, when the
 * driver accepted the company. Documents the driver adds in the app live there and every accepted
 * company sees them; a company that only asked (pending), was declined or left sees none.
 */
async function sharedRowIds(organizationId: string, driverId: string): Promise<string[]> {
  const db = getDb();
  const [d] = await db.select({ phone: schema.drivers.phone, appLink: schema.drivers.appLink }).from(schema.drivers).where(and(eq(schema.drivers.id, driverId), eq(schema.drivers.organizationId, organizationId)));
  if (!d?.phone || d.appLink !== "active") return [];
  const rows = await db.select({ id: schema.drivers.id }).from(schema.drivers).where(and(eq(schema.drivers.phone, d.phone), eq(schema.drivers.appLink, "self")));
  return rows.map((r) => r.id);
}

/** Driver-added documents on the driver's own record (shared ones). */
async function sharedDocs(rowIds: string[]): Promise<DocRow[]> {
  if (!rowIds.length) return [];
  return getDb()
    .select()
    .from(schema.driverDocuments)
    .where(and(inArray(schema.driverDocuments.driverId, rowIds), isNull(schema.driverDocuments.userId), isNull(schema.driverDocuments.deletedAt)))
    .orderBy(desc(schema.driverDocuments.createdAt));
}

export async function listDriverDocuments(ctx: TenantContext, driverId: string): Promise<DriverDocumentDto[]> {
  assertCarrier(ctx);
  await driverOf(ctx.organizationId, driverId);
  const rows = await getDb()
    .select()
    .from(schema.driverDocuments)
    .where(and(eq(schema.driverDocuments.organizationId, ctx.organizationId), eq(schema.driverDocuments.driverId, driverId), isNull(schema.driverDocuments.deletedAt)))
    .orderBy(desc(schema.driverDocuments.createdAt));
  const shared = await sharedDocs(await sharedRowIds(ctx.organizationId, driverId));
  return [...rows.map((r) => toDto(r)), ...shared.map((r) => toDto(r, true))].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function addDriverDocument(ctx: TenantContext, driverId: string, input: { data: Buffer; fileName: string | null; fields: z.infer<typeof DriverDocumentFieldsSchema> }, meta: { ipAddress: string | null; userAgent: string | null }): Promise<DriverDocumentDto> {
  assertCarrier(ctx);
  const driver = await driverOf(ctx.organizationId, driverId);
  if (input.data.length === 0) throw new ValidationError("The file is empty");
  if (input.data.length > MAX_DOCUMENT_BYTES) throw new ValidationError("That file is over 15 MB. Take a photo or scan instead.");
  const type = sniffType(input.data);
  if (!type) throw new ValidationError("Add a photo (JPG, PNG, HEIC) or a PDF");
  const existing = (await listDriverDocuments(ctx, driverId)).filter((d) => !d.shared);
  if (existing.length >= 50) throw new ValidationError("This driver already has 50 documents. Remove old ones first.");
  const key = await putDocument(ctx.organizationId, driverId, type, input.data);
  const ext = type === "application/pdf" ? "pdf" : type.split("/")[1];
  const label = input.fields.title || DRIVER_DOC_LABEL[input.fields.kind];
  const [row] = await getDb()
    .insert(schema.driverDocuments)
    .values({
      organizationId: ctx.organizationId,
      driverId,
      kind: input.fields.kind,
      title: input.fields.title ?? null,
      fileKey: key,
      fileName: (input.fileName?.replace(/[^\w .()-]/g, "").slice(0, 80) || `${label}.${ext}`).trim(),
      contentType: type,
      bytes: input.data.length,
      expiresOn: input.fields.expiresOn ?? null,
      userId: ctx.userId
    })
    .returning();
  await writeAudit({ action: "driver.document_added", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "driver", targetId: driverId, metadata: { kind: input.fields.kind, driver: driver.name }, ...meta });
  return toDto(row!);
}

export async function driverDocumentFile(ctx: TenantContext, driverId: string, docId: string): Promise<{ data: Buffer; contentType: string; fileName: string }> {
  assertCarrier(ctx);
  if (!z.string().uuid().safeParse(docId).success) throw new NotFoundError("Document not found");
  const [own] = await getDb()
    .select()
    .from(schema.driverDocuments)
    .where(and(eq(schema.driverDocuments.id, docId), eq(schema.driverDocuments.driverId, driverId), eq(schema.driverDocuments.organizationId, ctx.organizationId), isNull(schema.driverDocuments.deletedAt)));
  const row = own ?? (await sharedDocs(await sharedRowIds(ctx.organizationId, driverId))).find((r) => r.id === docId);
  if (!row) throw new NotFoundError("Document not found");
  return { data: await getDocument(row.fileKey), contentType: row.contentType, fileName: row.fileName ?? "document" };
}

/** Moves a driver document the company keeps to the 30-day trash (documents.delete). The file is kept until the purge. */
export async function removeDriverDocument(ctx: TenantContext, driverId: string, docId: string, meta: { ipAddress: string | null; userAgent: string | null }, reason: DeleteReason | null = null, now = new Date()): Promise<void> {
  assertCarrier(ctx);
  if (!z.string().uuid().safeParse(docId).success) throw new NotFoundError("Document not found");
  const t = schema.driverDocuments;
  const [row] = await getDb()
    .update(t)
    .set({ deletedAt: now, deletedByUserId: ctx.userId, deletedByDriverId: null, deleteReason: reason })
    .where(and(eq(t.id, docId), eq(t.driverId, driverId), eq(t.organizationId, ctx.organizationId), isNull(t.deletedAt)))
    .returning({ kind: t.kind });
  if (!row) throw new NotFoundError("Document not found");
  await writeAudit({ action: "driver.document_removed", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "driver", targetId: driverId, metadata: { kind: row.kind, documentId: docId, reason, trash: true }, ...meta });
}

/** The company's documents for this driver in the trash (last 30 days), newest first. */
export async function driverDocumentTrash(ctx: TenantContext, driverId: string, now = new Date()): Promise<TrashItemDto[]> {
  assertCarrier(ctx);
  await driverOf(ctx.organizationId, driverId);
  const t = schema.driverDocuments;
  const rows = await getDb()
    .select({ doc: t, userName: schema.users.name })
    .from(t)
    .leftJoin(schema.users, eq(schema.users.id, t.deletedByUserId))
    .where(and(eq(t.organizationId, ctx.organizationId), eq(t.driverId, driverId), gt(t.deletedAt, purgeCutoff(now)), isNull(t.purgedAt)))
    .orderBy(desc(t.deletedAt))
    .limit(100);
  return rows.map(({ doc, userName }) => trashRow({ id: doc.id, label: toDto(doc).title, contentType: doc.contentType, fileName: doc.fileName, deletedAt: doc.deletedAt, by: userName, reason: doc.deleteReason }, now));
}

export async function restoreDriverDocument(ctx: TenantContext, driverId: string, docId: string, meta: { ipAddress: string | null; userAgent: string | null }, now = new Date()): Promise<void> {
  assertCarrier(ctx);
  if (!z.string().uuid().safeParse(docId).success) throw new NotFoundError("Document not found");
  const t = schema.driverDocuments;
  const [row] = await getDb()
    .update(t)
    .set({ deletedAt: null, deletedByUserId: null, deletedByDriverId: null, deleteReason: null })
    .where(and(eq(t.id, docId), eq(t.driverId, driverId), eq(t.organizationId, ctx.organizationId), gt(t.deletedAt, purgeCutoff(now)), isNull(t.purgedAt)))
    .returning({ kind: t.kind });
  if (!row) throw new NotFoundError("This file is no longer in the trash");
  await writeAudit({ action: "driver.document_restored", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "driver", targetId: driverId, metadata: { kind: row.kind, documentId: docId }, ...meta });
}

/** A company-kept driver document in the trash, for the Recently deleted preview. */
export async function trashedDriverDocumentFile(ctx: TenantContext, driverId: string, docId: string, now = new Date()): Promise<{ data: Buffer; contentType: string; fileName: string }> {
  assertCarrier(ctx);
  if (!z.string().uuid().safeParse(docId).success) throw new NotFoundError("Document not found");
  const t = schema.driverDocuments;
  const [row] = await getDb()
    .select()
    .from(t)
    .where(and(eq(t.id, docId), eq(t.driverId, driverId), eq(t.organizationId, ctx.organizationId), gt(t.deletedAt, purgeCutoff(now)), isNull(t.purgedAt)));
  if (!row) throw new NotFoundError("Document not found");
  return { data: await getDocument(row.fileKey), contentType: row.contentType, fileName: row.fileName ?? "document" };
}

// ---------- the driver's own documents (driver app, U4/U5) ----------

type DriverAuthLike = { driverId: string; organizationId: string };
type DriverRowLite = { id: string; organizationId: string; appLink: string; name: string; orgName: string };

/** Every driver row for the signed-in driver's phone (or just the sign-in's row without a phone). */
async function myRows(auth: DriverAuthLike): Promise<{ phone: string | null; rows: DriverRowLite[] }> {
  const db = getDb();
  const [me] = await db.select({ phone: schema.drivers.phone }).from(schema.drivers).where(eq(schema.drivers.id, auth.driverId));
  if (!me) throw new NotFoundError("Document not found");
  const rows = await db
    .select({ id: schema.drivers.id, organizationId: schema.drivers.organizationId, appLink: schema.drivers.appLink, name: schema.drivers.name, orgName: schema.organizations.name })
    .from(schema.drivers)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.drivers.organizationId))
    .where(me.phone ? and(eq(schema.drivers.phone, me.phone), eq(schema.drivers.status, "active")) : eq(schema.drivers.id, auth.driverId));
  return { phone: me.phone, rows };
}

/**
 * The documents the driver sees: their own record's (added in the app, shared with accepted
 * companies) and those each accepted company keeps for them. A company that only asked, or that
 * the driver left or declined, is not shown.
 */
async function visibleDocs(auth: DriverAuthLike): Promise<{ row: DocRow; shared: boolean; mine: boolean }[]> {
  const { rows } = await myRows(auth);
  const selfIds = new Set(rows.filter((r) => r.appLink === "self").map((r) => r.id));
  const companyIds = rows.filter((r) => r.appLink === "active" || (r.id === auth.driverId && r.appLink !== "pending" && r.appLink !== "self")).map((r) => r.id);
  const ids = [...selfIds, ...companyIds];
  if (!ids.length) return [];
  const docs = await getDb()
    .select()
    .from(schema.driverDocuments)
    .where(and(inArray(schema.driverDocuments.driverId, ids), isNull(schema.driverDocuments.deletedAt)))
    .orderBy(desc(schema.driverDocuments.createdAt));
  return docs.filter((d) => selfIds.has(d.driverId) ? d.userId === null : true).map((d) => ({ row: d, shared: selfIds.has(d.driverId), mine: d.userId === null }));
}

/** The signed-in driver's documents: their own (shared with every accepted company) and the ones their companies keep. */
export async function listOwnDocuments(auth: DriverAuthLike): Promise<DriverDocumentDto[]> {
  return (await visibleDocs(auth)).map((d) => toDto(d.row, d.shared));
}

/**
 * The driver's own record: the "self" row of their phone (created when missing). Documents added
 * in the app are kept there, so they don't depend on which company the sign-in belongs to.
 */
async function ownRecord(auth: DriverAuthLike): Promise<{ id: string; organizationId: string }> {
  const { phone, rows } = await myRows(auth);
  const self = rows.filter((r) => r.appLink === "self").sort((a, b) => (a.id < b.id ? -1 : 1))[0];
  if (self) return self;
  if (!phone) return { id: auth.driverId, organizationId: auth.organizationId };
  const { createSelfDriver } = await import("./driver-loads");
  const name = rows.find((r) => r.id === auth.driverId)?.name ?? "Driver";
  const id = await createSelfDriver(phone, name);
  const [row] = await getDb().select({ id: schema.drivers.id, organizationId: schema.drivers.organizationId }).from(schema.drivers).where(eq(schema.drivers.id, id));
  return row!;
}

function checkFile(data: Buffer) {
  if (data.length === 0) throw new ValidationError("The file is empty");
  if (data.length > MAX_DOCUMENT_BYTES) throw new ValidationError("That file is over 15 MB. Take a photo or scan instead.");
  const type = sniffType(data);
  if (!type) throw new ValidationError("Add a photo (JPG, PNG, HEIC) or a PDF");
  return type;
}

const cleanName = (fileName: string | null, label: string, type: string) => (fileName?.replace(/[^\w .()-]/g, "").slice(0, 80) || `${label}.${type === "application/pdf" ? "pdf" : type.split("/")[1]}`).trim();

/**
 * The driver adds their own licence, medical card and so on (scan or file). It goes on their own
 * record, and every company they accepted sees it. Contracts are the company's to add.
 */
export async function addOwnDocument(auth: DriverAuthLike, input: { data: Buffer; fileName: string | null; fields: z.infer<typeof DriverDocumentFieldsSchema> }): Promise<DriverDocumentDto> {
  if (input.fields.kind === "contract") throw new ValidationError("Contracts are added by your company.");
  const type = checkFile(input.data);
  if ((await visibleDocs(auth)).filter((d) => d.mine).length >= 50) throw new ValidationError("You already have 50 documents. Remove old ones first.");
  const home = await ownRecord(auth);
  const key = await putDocument(home.organizationId, home.id, type, input.data);
  const label = input.fields.title || DRIVER_DOC_LABEL[input.fields.kind];
  const [row] = await getDb()
    .insert(schema.driverDocuments)
    .values({ organizationId: home.organizationId, driverId: home.id, kind: input.fields.kind, title: input.fields.title ?? null, fileKey: key, fileName: cleanName(input.fileName, label, type), contentType: type, bytes: input.data.length, expiresOn: input.fields.expiresOn ?? null, userId: null })
    .returning();
  await writeAudit({ action: "driver.document_added_by_driver", actorUserId: null, organizationId: auth.organizationId, targetType: "driver", targetId: auth.driverId, metadata: { kind: input.fields.kind }, ipAddress: null, userAgent: null });
  return toDto(row!, true);
}

/** One document the driver can see; `mine` when they added it (they can replace or remove it). */
async function visibleDoc(auth: DriverAuthLike, docId: string) {
  if (!z.string().uuid().safeParse(docId).success) throw new NotFoundError("Document not found");
  const d = (await visibleDocs(auth)).find((x) => x.row.id === docId);
  if (!d) throw new NotFoundError("Document not found");
  return d;
}

export async function ownDocumentFile(auth: DriverAuthLike, docId: string): Promise<{ data: Buffer; contentType: string; fileName: string }> {
  const { row } = await visibleDoc(auth, docId);
  return { data: await getDocument(row.fileKey), contentType: row.contentType, fileName: row.fileName ?? "document" };
}

const NOT_YOURS = "You can change only documents you added. Ask your company to change this one.";

/** The driver replaces a document they added: a new scan or file, and/or a new expiry. Companies see the new one. */
export async function replaceOwnDocument(auth: DriverAuthLike, docId: string, input: { data: Buffer | null; fileName: string | null; fields: z.infer<typeof DriverDocumentFieldsSchema> }): Promise<DriverDocumentDto> {
  const d = await visibleDoc(auth, docId);
  if (!d.mine) throw new NotFoundError(NOT_YOURS);
  if (input.fields.kind === "contract") throw new ValidationError("Contracts are added by your company.");
  const label = input.fields.title || DRIVER_DOC_LABEL[input.fields.kind];
  const set: Partial<DocRow> = { kind: input.fields.kind, title: input.fields.title ?? null, expiresOn: input.fields.expiresOn ?? null };
  if (input.data) {
    const type = checkFile(input.data);
    Object.assign(set, { fileKey: await putDocument(d.row.organizationId, d.row.driverId, type, input.data), contentType: type, bytes: input.data.length, fileName: cleanName(input.fileName, label, type), createdAt: new Date() });
  }
  const [row] = await getDb()
    .update(schema.driverDocuments)
    .set(set)
    .where(and(eq(schema.driverDocuments.id, d.row.id), isNull(schema.driverDocuments.userId), isNull(schema.driverDocuments.deletedAt)))
    .returning();
  if (!row) throw new NotFoundError("Document not found");
  if (input.data && row.fileKey !== d.row.fileKey) await deleteDocument(d.row.fileKey).catch(() => undefined);
  await writeAudit({ action: "driver.document_replaced_by_driver", actorUserId: null, organizationId: auth.organizationId, targetType: "driver", targetId: auth.driverId, metadata: { kind: row.kind, file: Boolean(input.data) }, ipAddress: null, userAgent: null });
  return toDto(row, d.shared);
}

/**
 * The driver removes a document they added; ones the company added stay. Like every removal it is
 * a soft delete: the file is kept 30 days, then the daily purge erases it.
 */
export async function removeOwnDocument(auth: DriverAuthLike, docId: string, now = new Date()): Promise<void> {
  const d = await visibleDoc(auth, docId).catch(() => null);
  if (!d || !d.mine) throw new NotFoundError("You can remove only documents you added. Ask your company to remove this one.");
  const t = schema.driverDocuments;
  const [row] = await getDb()
    .update(t)
    .set({ deletedAt: now, deletedByDriverId: auth.driverId, deletedByUserId: null })
    .where(and(eq(t.id, d.row.id), isNull(t.userId), isNull(t.deletedAt)))
    .returning({ kind: t.kind });
  if (!row) throw new NotFoundError("Document not found");
  await writeAudit({ action: "driver.document_removed_by_driver", actorUserId: null, organizationId: auth.organizationId, targetType: "driver", targetId: auth.driverId, metadata: { kind: row.kind, documentId: docId, trash: true }, ipAddress: null, userAgent: null });
}

/** Files of documents the driver added on these rows (account deletion removes them). */
export async function driverAddedFileKeys(rowIds: string[]): Promise<string[]> {
  if (!rowIds.length) return [];
  const rows = await getDb().select({ fileKey: schema.driverDocuments.fileKey }).from(schema.driverDocuments).where(and(inArray(schema.driverDocuments.driverId, rowIds), isNull(schema.driverDocuments.userId)));
  return rows.map((r) => r.fileKey);
}

export { deleteDocument as deleteDriverDocumentFile };
