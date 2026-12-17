import type { TenantContext } from "@rio-gps/core";
import { getDb, schema } from "@rio-gps/db";
import { and, asc, desc, eq, gt, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import { purgeCutoff, type DeleteReason } from "@rio-gps/core/document-trash";
import { loadDriverPhones } from "@rio-gps/core/loads";
import { stopDocTime } from "@rio-gps/core/stop-time";
import { dateFormatter } from "@rio-gps/core/timezones";
import { displayPhone } from "@rio-gps/core/phone";
import { inPacketByDefault, packetDocuments, packetShowsStop, PACKET_PART_META, type PacketPart } from "@rio-gps/core/packet";
import { z } from "zod";
import { carrierIds, FUEL_RECEIPT } from "./fuel-receipts";
import { writeAudit } from "./audit";
import { getDocument, MAX_DOCUMENT_BYTES, putDocument, sniffType } from "./document-store";
import { trashRow, type TrashItemDto } from "./document-trash";
import { notifyDriverPhone } from "./driver-loads";
import { isEmailEnabled, loadPacketEmail, sendEmail } from "./email";
import { getServerEnv } from "./env";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { LOAD_STATUS_META } from "./load-meta";
import { renderLoadPacket, type PacketData } from "./load-packet-pdf";
import { logger } from "./logger";
import { claimOnce } from "./rate-limit";
import { createHash } from "node:crypto";

/**
 * Load paperwork (A39–A41): what the driver sends at pickup and delivery, kept with the load,
 * and the load packet (one PDF) emailed when the load is done.
 *
 * Rules the owner set: a missing required item never blocks the load; it flags the load and
 * reminds the driver. Each company chooses its list; a load can change it. A broker sees only
 * the paperwork of its own load (documents belong to the load's organization).
 */

export type PaperworkMode = "off" | "optional" | "required";
export type PaperworkStop = "pickup" | "delivery";
export interface PaperworkItem {
  key: string;
  stop: PaperworkStop;
  label: string;
  /** doc: the scanner opens first; photo: the camera opens first. */
  kind: "doc" | "photo";
  mode: PaperworkMode;
}

export const DEFAULT_PAPERWORK: PaperworkItem[] = [
  { key: "pickup_bol", stop: "pickup", label: "Bill of lading (BOL)", kind: "doc", mode: "required" },
  { key: "pickup_seal", stop: "pickup", label: "Seal photo", kind: "photo", mode: "optional" },
  { key: "pickup_freight", stop: "pickup", label: "Freight photo", kind: "photo", mode: "optional" },
  { key: "pickup_other", stop: "pickup", label: "Other document", kind: "doc", mode: "off" },
  { key: "delivery_pod", stop: "delivery", label: "Signed BOL / POD", kind: "doc", mode: "required" },
  { key: "delivery_docs", stop: "delivery", label: "Delivery documents", kind: "doc", mode: "optional" },
  { key: "delivery_empty", stop: "delivery", label: "Empty trailer photo", kind: "photo", mode: "optional" },
  { key: "delivery_freight", stop: "delivery", label: "Freight photo", kind: "photo", mode: "off" }
];

/**
 * Company documents: files the office keeps with a load (rate confirmation, invoice...). The driver
 * never sees them, in the app or anywhere else. Each file can be added to the load packet.
 */
export const OFFICE_STOP = "office";
export const OFFICE_DOCUMENT_TYPES = [
  { key: "office_rate_con", label: "Rate confirmation" },
  { key: "office_carrier_packet", label: "Carrier packet" },
  { key: "office_invoice", label: "Invoice" },
  { key: "office_other", label: "Other company document" }
] as const;
const OFFICE_LABEL: Record<string, string> = Object.fromEntries(OFFICE_DOCUMENT_TYPES.map((t) => [t.key, t.label]));
export const isOfficeKey = (key: string) => key in OFFICE_LABEL;
/** Driver paperwork and company documents never mix in one list. */
const NOT_SHIPMENT = ["fuel", OFFICE_STOP];

export const SEND_WHEN = ["delivered", "complete", "manual"] as const;

const ItemSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]{2,40}$/).refine(key => key !== FUEL_RECEIPT, "Fuel receipts are separate from shipment paperwork"),
  stop: z.enum(["pickup", "delivery"]),
  label: z.string().trim().min(2).max(60),
  kind: z.enum(["doc", "photo"]),
  mode: z.enum(["off", "optional", "required"])
});

export const PaperworkSettingsSchema = z.object({
  items: z
    .array(ItemSchema)
    .min(1)
    .max(20)
    .refine((a) => new Set(a.map((i) => i.key)).size === a.length, "Each item needs its own name"),
  recipients: z.array(z.string().trim().toLowerCase().email("Enter emails like billing@company.com")).max(10).default([]),
  toCreator: z.boolean().default(true),
  loadAlertEmail: z.enum(["once", "off", "every"]).optional(),
  sendWhen: z.enum(SEND_WHEN).default("delivered")
});
export type PaperworkSettings = z.infer<typeof PaperworkSettingsSchema>;

/** A load's own list: the company's items with this load's Off/Optional/Required. */
export const LoadPaperworkSchema = z.object({ items: z.array(z.object({ key: z.string().regex(/^[a-z0-9_]{2,40}$/), mode: z.enum(["off", "optional", "required"]) })).max(20) });

export async function getPaperworkSettings(organizationId: string): Promise<PaperworkSettings> {
  const [r] = await getDb().select().from(schema.paperworkSettings).where(eq(schema.paperworkSettings.organizationId, organizationId));
  const items = PaperworkSettingsSchema.shape.items.safeParse(r?.items);
  return {
    items: items.success ? items.data : DEFAULT_PAPERWORK,
    recipients: Array.isArray(r?.recipients) ? (r!.recipients as string[]) : [],
    loadAlertEmail: r?.loadAlertEmail === "off" || r?.loadAlertEmail === "every" ? r.loadAlertEmail : "once",
    toCreator: r?.toCreator ?? true,
    sendWhen: (SEND_WHEN as readonly string[]).includes(r?.sendWhen ?? "") ? (r!.sendWhen as PaperworkSettings["sendWhen"]) : "delivered"
  };
}

export async function savePaperworkSettings(ctx: TenantContext, input: PaperworkSettings, meta: { ipAddress: string | null; userAgent: string | null }): Promise<PaperworkSettings> {
  const now = new Date();
  await getDb()
    .insert(schema.paperworkSettings)
    .values({ organizationId: ctx.organizationId, items: input.items, recipients: input.recipients, toCreator: input.toCreator, sendWhen: input.sendWhen, loadAlertEmail: input.loadAlertEmail, updatedAt: now })
    .onConflictDoUpdate({ target: schema.paperworkSettings.organizationId, set: { items: input.items, recipients: input.recipients, toCreator: input.toCreator, sendWhen: input.sendWhen, loadAlertEmail: input.loadAlertEmail, updatedAt: now } });
  await writeAudit({ action: "paperwork.settings_updated", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "organization", targetId: ctx.organizationId, metadata: { items: input.items.length }, ...meta });
  return input;
}

/** Every item for a load (Off included), with this load's own modes applied. */
export function itemsForLoad(company: PaperworkItem[], override: unknown): PaperworkItem[] {
  const own = LoadPaperworkSchema.shape.items.safeParse(override);
  if (!own.success) return company;
  const mode = new Map(own.data.map((i) => [i.key, i.mode]));
  return company.map((i) => (mode.has(i.key) ? { ...i, mode: mode.get(i.key)! } : i));
}

const REACHED: Record<PaperworkStop, string[]> = { pickup: ["at_pickup", "in_transit", "at_delivery", "delivered"], delivery: ["at_delivery", "delivered"] };

export interface LoadDocumentDto {
  id: string;
  itemKey: string;
  stop: PaperworkStop | "fuel" | "office";
  /** Company documents only: what it is ("Rate confirmation") and whether it goes into the packet. */
  label?: string;
  includeInPacket?: boolean;
  contentType: string;
  bytes: number;
  fileName: string | null;
  method: string | null;
  at: string;
  by: "driver" | "team";
  byName: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface LoadPaperworkDto {
  items: (PaperworkItem & { docs: LoadDocumentDto[]; due: boolean; missing: boolean })[];
  /** Documents for items no longer on the list (kept, still shown). */
  other: LoadDocumentDto[];
  fuelReceipts?: LoadDocumentDto[];
  /** Company documents (rate confirmation...). Only ever sent to the load's own team, never to a driver. */
  office?: LoadDocumentDto[];
  requiredCount: number;
  requiredDone: number;
  /** Required items whose stop was reached and that nothing was sent for. */
  missing: number;
  packet: { sentAt: string | null; sendWhen: PaperworkSettings["sendWhen"]; recipients: string[] };
  /** The company's own list differs for this load. */
  customized: boolean;
}

type LoadForPaperwork = Pick<typeof schema.loads.$inferSelect, "id" | "organizationId" | "status" | "paperwork" | "packetSentAt" | "createdBy">;

async function loadFor(organizationId: string, loadId: string): Promise<LoadForPaperwork> {
  if (!z.string().uuid().safeParse(loadId).success) throw new NotFoundError("Load not found");
  const [l] = await getDb()
    .select({ id: schema.loads.id, organizationId: schema.loads.organizationId, status: schema.loads.status, paperwork: schema.loads.paperwork, packetSentAt: schema.loads.packetSentAt, createdBy: schema.loads.createdBy })
    .from(schema.loads)
    .where(and(eq(schema.loads.id, loadId), eq(schema.loads.organizationId, organizationId)));
  if (!l) throw new NotFoundError("Load not found");
  return l;
}

async function documentsOf(organizationId: string, loadIds: string[], only: false | true | "office" = false, driverId?: string): Promise<(LoadDocumentDto & { loadId: string; fileKey: string })[]> {
  if (!loadIds.length) return [];
  const d = schema.loadDocuments;
  const rows = await getDb()
    .select({ doc: d, driverName: schema.drivers.name, userName: schema.users.name })
    .from(d)
    .leftJoin(schema.drivers, eq(schema.drivers.id, d.driverId))
    .leftJoin(schema.users, eq(schema.users.id, d.userId))
    .where(and(eq(d.organizationId, organizationId), inArray(d.loadId, loadIds), only === "office" ? eq(d.stop, OFFICE_STOP) : only ? eq(d.stop, "fuel") : notInArray(d.stop, NOT_SHIPMENT), driverId ? eq(d.driverId, driverId) : undefined, isNull(d.deletedAt)))
    .orderBy(asc(d.createdAt));
  return rows.map(({ doc, driverName, userName }) => ({
    id: doc.id,
    loadId: doc.loadId,
    fileKey: doc.fileKey,
    itemKey: doc.itemKey,
    stop: doc.stop as LoadDocumentDto["stop"],
    ...(doc.stop === OFFICE_STOP ? { label: OFFICE_LABEL[doc.itemKey] ?? "Company document", includeInPacket: doc.includeInPacket } : {}),
    contentType: doc.contentType,
    bytes: doc.bytes,
    fileName: doc.fileName,
    method: doc.method,
    at: (doc.capturedAt ?? doc.createdAt).toISOString(),
    by: doc.driverId ? "driver" : "team",
    byName: driverName ?? userName ?? null,
    latitude: doc.latitude,
    longitude: doc.longitude
  }));
}

/** What clients see: never the storage key. */
function publicDoc<T extends LoadDocumentDto & { fileKey?: string; loadId?: string }>(d: T): LoadDocumentDto {
  const { fileKey: _k, loadId: _l, ...rest } = d;
  void _k;
  void _l;
  return rest;
}

function summarize(load: LoadForPaperwork, settings: PaperworkSettings, docs: LoadDocumentDto[]): LoadPaperworkDto {
  const all = itemsForLoad(settings.items, load.paperwork);
  const active = all.filter((i) => i.mode !== "off");
  const keys = new Set(active.map((i) => i.key));
  const items = active.map((i) => {
    const mine = docs.filter((d) => d.itemKey === i.key);
    const due = REACHED[i.stop].includes(load.status);
    return { ...i, docs: mine, due, missing: i.mode === "required" && due && mine.length === 0 };
  });
  const required = items.filter((i) => i.mode === "required");
  return {
    items,
    other: docs.filter((d) => !keys.has(d.itemKey)),
    requiredCount: required.length,
    requiredDone: required.filter((i) => i.docs.length > 0).length,
    missing: items.filter((i) => i.missing).length,
    packet: { sentAt: load.packetSentAt?.toISOString() ?? null, sendWhen: settings.sendWhen, recipients: settings.recipients },
    customized: Boolean(load.paperwork)
  };
}

export async function loadPaperwork(organizationId: string, loadId: string, receiptDriverId?: string): Promise<LoadPaperworkDto> {
  const load = await loadFor(organizationId, loadId);
  const [settings, docs] = await Promise.all([getPaperworkSettings(organizationId), documentsOf(organizationId, [loadId])]);
  const result = summarize(load, settings, docs.map(publicDoc));
  if ((await carrierIds([organizationId])).has(organizationId)) {
    result.fuelReceipts = (await documentsOf(organizationId, [loadId], true, receiptDriverId)).map(publicDoc);
  }
  // The driver app calls this with receiptDriverId: company documents are for the team only.
  if (!receiptDriverId) result.office = (await documentsOf(organizationId, [loadId], "office")).map(publicDoc);
  if (!receiptDriverId && settings.toCreator) result.packet.recipients = await packetRecipients(organizationId, load.createdBy, settings);
  return result;
}

/** Paperwork counts for many loads at once (lists, map cards): done / required and missing. */
export async function paperworkCounts(organizationId: string, loads: { id: string; status: string; paperwork?: unknown }[]): Promise<Map<string, { requiredDone: number; requiredCount: number; missing: number; docs: number; fuelCount?: number }>> {
  const out = new Map<string, { requiredDone: number; requiredCount: number; missing: number; docs: number; fuelCount?: number }>();
  if (!loads.length) return out;
  const [settings, docs] = await Promise.all([getPaperworkSettings(organizationId), documentsOf(organizationId, loads.map((l) => l.id))]);
  const carrier = (await carrierIds([organizationId])).has(organizationId);
  const d = schema.loadDocuments;
  const fuel = new Map(carrier ? (await getDb().select({ id: d.loadId, count: sql<number>`count(*)::int` })
    .from(d).where(and(eq(d.organizationId, organizationId), inArray(d.loadId, loads.map(l => l.id)),
      eq(d.stop, "fuel"), isNull(d.deletedAt))).groupBy(d.loadId)).map(r => [r.id, r.count] as const) : []);
  for (const l of loads) {
    const s = summarize({ id: l.id, organizationId, status: l.status as LoadForPaperwork["status"], paperwork: l.paperwork ?? null, packetSentAt: null, createdBy: null }, settings, docs.filter((d) => d.loadId === l.id));
    out.set(l.id, { ...(carrier ? { fuelCount: fuel.get(l.id) ?? 0 } : {}), requiredDone: s.requiredDone, requiredCount: s.requiredCount, missing: s.missing, docs: docs.filter((d) => d.loadId === l.id).length });
  }
  return out;
}

/**
 * Required paperwork sent / asked for, per load, for the driver app's load cards ("Docs 1/2").
 * Loads come from the driver's own list (already checked as theirs); counted per company.
 */
export async function driverDocCounts(loads: { id: string; status: string; from: { id: string } }[]): Promise<Map<string, { done: number; total: number }>> {
  const out = new Map<string, { done: number; total: number }>();
  if (!loads.length) return out;
  const rows = await getDb().select({ id: schema.loads.id, paperwork: schema.loads.paperwork }).from(schema.loads).where(inArray(schema.loads.id, loads.map((l) => l.id)));
  const paper = new Map(rows.map((r) => [r.id, r.paperwork] as const));
  const byOrg = new Map<string, { id: string; status: string; paperwork: unknown }[]>();
  for (const l of loads) byOrg.set(l.from.id, [...(byOrg.get(l.from.id) ?? []), { id: l.id, status: l.status, paperwork: paper.get(l.id) ?? null }]);
  for (const [org, list] of byOrg) {
    for (const [id, c] of await paperworkCounts(org, list)) out.set(id, { done: c.requiredDone, total: c.requiredCount });
  }
  return out;
}

export async function setLoadPaperwork(ctx: TenantContext, loadId: string, input: z.infer<typeof LoadPaperworkSchema>): Promise<LoadPaperworkDto> {
  await loadFor(ctx.organizationId, loadId);
  await getDb()
    .update(schema.loads)
    .set({ paperwork: input.items.length ? input.items : null, updatedAt: new Date() })
    .where(and(eq(schema.loads.id, loadId), eq(schema.loads.organizationId, ctx.organizationId)));
  return loadPaperwork(ctx.organizationId, loadId);
}

export interface NewDocument {
  organizationId: string;
  loadId: string;
  itemKey: string;
  data: Buffer;
  fileName?: string | null;
  method?: "scan" | "camera" | "upload" | null;
  latitude?: number | null;
  longitude?: number | null;
  capturedAt?: Date | null;
  driverId?: string | null;
  userId?: string | null;
  /** Company documents only. Left out = the default for that kind (core inPacketByDefault: a rate confirmation is in). */
  includeInPacket?: boolean;
}

export async function addLoadDocument(input: NewDocument): Promise<LoadDocumentDto> {
  const load = await loadFor(input.organizationId, input.loadId);
  if (input.data.length === 0) throw new ValidationError("The file is empty");
  if (input.data.length > MAX_DOCUMENT_BYTES) throw new ValidationError("That file is over 15 MB. Take a photo or scan instead.");
  const type = sniffType(input.data);
  if (!type) throw new ValidationError("Send a photo (JPG, PNG, HEIC) or a PDF");
  const settings = await getPaperworkSettings(input.organizationId);
  const fuel = input.itemKey === FUEL_RECEIPT;
  const office = isOfficeKey(input.itemKey);
  // Only a signed-in team member adds company documents; a driver's upload can never become one.
  if (office && (input.driverId || !input.userId)) throw new ValidationError("That paperwork item isn't on this load");
  if (fuel && (!input.driverId || !(await carrierIds([input.organizationId])).has(input.organizationId)))
    throw new NotFoundError("Fuel receipts are only available for your carrier loads");
  const item = itemsForLoad(settings.items, load.paperwork).find((i) => i.key === input.itemKey);
  const stop: PaperworkStop = item?.stop ?? (input.itemKey.startsWith("pickup") ? "pickup" : "delivery");
  if (!fuel && !office && !item && input.itemKey !== "other") throw new ValidationError("That paperwork item isn't on this load");
  const count = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.loadDocuments)
    .where(and(eq(schema.loadDocuments.loadId, input.loadId), isNull(schema.loadDocuments.deletedAt)));
  if ((count[0]?.n ?? 0) >= 60) throw new ValidationError("This load already has 60 files. Remove some first.");
  const key = await putDocument(input.organizationId, input.loadId, type, input.data);
  const ext = type === "application/pdf" ? "pdf" : type.split("/")[1];
  const [row] = await getDb()
    .insert(schema.loadDocuments)
    .values({
      organizationId: input.organizationId,
      loadId: input.loadId,
      itemKey: input.itemKey,
      stop: fuel ? "fuel" : office ? OFFICE_STOP : stop,
      includeInPacket: office && (input.includeInPacket ?? inPacketByDefault(input.itemKey)),
      fileKey: key,
      fileName: (input.fileName?.replace(/[^\w .()-]/g, "").slice(0, 80) || `${item?.label ?? OFFICE_LABEL[input.itemKey] ?? "Document"}.${ext}`).trim(),
      contentType: type,
      bytes: input.data.length,
      method: input.method ?? null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      capturedAt: input.capturedAt ?? null,
      driverId: input.driverId ?? null,
      userId: input.userId ?? null
    })
    .returning();
  // A private expense must never trigger a packet or appear in the shipment timeline.
  if (fuel) return publicDoc((await documentsOf(input.organizationId, [input.loadId], true)).find(d => d.id === row!.id)!);
  // Company documents stay out of the shipment timeline (drivers and shippers read it) and don't trigger a packet.
  if (office) return publicDoc((await documentsOf(input.organizationId, [input.loadId], "office")).find((d) => d.id === row!.id)!);
  await getDb()
    .insert(schema.loadEvents)
    .values({ organizationId: input.organizationId, loadId: input.loadId, type: "paperwork_added", actorUserId: input.userId ?? null, latitude: input.latitude ?? null, longitude: input.longitude ?? null, detail: { item: input.itemKey, label: item?.label ?? "Other document", by: input.driverId ? "driver" : "team" } });
  // "When all required paperwork is in": send the packet as soon as the last required item arrives.
  if (settings.sendWhen === "complete") void maybeSendPacket(input.organizationId, input.loadId, "complete");
  return publicDoc((await documentsOf(input.organizationId, [input.loadId])).find((d) => d.id === row!.id)!);
}

/** What a load document is called: its paperwork item, company document type, or fuel receipt. */
function loadDocLabel(doc: { stop: string; itemKey: string }, items: PaperworkItem[]): string {
  if (doc.stop === "fuel") return "Fuel receipt";
  if (doc.stop === OFFICE_STOP) return OFFICE_LABEL[doc.itemKey] ?? "Company document";
  return items.find((i) => i.key === doc.itemKey)?.label ?? "Other document";
}

/**
 * Moves a load document to the 30-day trash (documents.delete). The file is kept so the office can
 * restore it; the daily purge erases it after 30 days. Shipment paperwork gets a timeline line.
 */
export async function removeLoadDocument(ctx: TenantContext, loadId: string, documentId: string, meta: { ipAddress: string | null; userAgent: string | null }, reason: DeleteReason | null = null, now = new Date()): Promise<void> {
  const load = await loadFor(ctx.organizationId, loadId);
  if (!z.string().uuid().safeParse(documentId).success) throw new NotFoundError("Document not found");
  const carrier = (await carrierIds([ctx.organizationId])).has(ctx.organizationId);
  const d = schema.loadDocuments;
  const [row] = await getDb()
    .update(d)
    .set({ deletedAt: now, deletedByUserId: ctx.userId, deletedByDriverId: null, deleteReason: reason })
    .where(and(eq(d.id, documentId), eq(d.loadId, loadId), eq(d.organizationId, ctx.organizationId), carrier ? undefined : ne(d.stop, "fuel"), isNull(d.deletedAt)))
    .returning({ stop: d.stop, itemKey: d.itemKey });
  if (!row) throw new NotFoundError("Document not found");
  const label = loadDocLabel(row, itemsForLoad((await getPaperworkSettings(ctx.organizationId)).items, load.paperwork));
  if (!NOT_SHIPMENT.includes(row.stop)) {
    await getDb().insert(schema.loadEvents).values({ organizationId: ctx.organizationId, loadId, type: "paperwork_removed", actorUserId: ctx.userId, at: now, detail: { item: row.itemKey, label, by: "team", documentId, ...(reason ? { reason } : {}) } });
  }
  await writeAudit({ action: "paperwork.document_removed", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: loadId, metadata: { documentId, item: row.itemKey, reason, trash: true }, ...meta });
}

/** Load documents in the trash (deleted in the last 30 days, file still kept), newest first. */
export async function loadTrash(ctx: TenantContext, loadId: string, now = new Date()): Promise<TrashItemDto[]> {
  const load = await loadFor(ctx.organizationId, loadId);
  const carrier = (await carrierIds([ctx.organizationId])).has(ctx.organizationId);
  const items = itemsForLoad((await getPaperworkSettings(ctx.organizationId)).items, load.paperwork);
  const d = schema.loadDocuments;
  const rows = await getDb()
    .select({ doc: d, userName: schema.users.name, driverName: schema.drivers.name })
    .from(d)
    .leftJoin(schema.users, eq(schema.users.id, d.deletedByUserId))
    .leftJoin(schema.drivers, eq(schema.drivers.id, d.deletedByDriverId))
    .where(and(eq(d.organizationId, ctx.organizationId), eq(d.loadId, loadId), gt(d.deletedAt, purgeCutoff(now)), isNull(d.purgedAt), carrier ? undefined : ne(d.stop, "fuel")))
    .orderBy(desc(d.deletedAt))
    .limit(100);
  return rows.map(({ doc, userName, driverName }) =>
    trashRow({ id: doc.id, label: loadDocLabel(doc, items), contentType: doc.contentType, fileName: doc.fileName, deletedAt: doc.deletedAt, by: userName ?? driverName ?? null, reason: doc.deleteReason }, now)
  );
}

/** Brings a load document back from the trash (documents.delete). Gone for good after 30 days. */
export async function restoreLoadDocument(ctx: TenantContext, loadId: string, documentId: string, meta: { ipAddress: string | null; userAgent: string | null }, now = new Date()): Promise<void> {
  const load = await loadFor(ctx.organizationId, loadId);
  if (!z.string().uuid().safeParse(documentId).success) throw new NotFoundError("Document not found");
  const carrier = (await carrierIds([ctx.organizationId])).has(ctx.organizationId);
  const d = schema.loadDocuments;
  const [row] = await getDb()
    .update(d)
    .set({ deletedAt: null, deletedByUserId: null, deletedByDriverId: null, deleteReason: null })
    .where(and(eq(d.id, documentId), eq(d.loadId, loadId), eq(d.organizationId, ctx.organizationId), carrier ? undefined : ne(d.stop, "fuel"), gt(d.deletedAt, purgeCutoff(now)), isNull(d.purgedAt)))
    .returning({ stop: d.stop, itemKey: d.itemKey });
  if (!row) throw new NotFoundError("This file is no longer in the trash");
  if (!NOT_SHIPMENT.includes(row.stop)) {
    const label = loadDocLabel(row, itemsForLoad((await getPaperworkSettings(ctx.organizationId)).items, load.paperwork));
    await getDb().insert(schema.loadEvents).values({ organizationId: ctx.organizationId, loadId, type: "paperwork_restored", actorUserId: ctx.userId, at: now, detail: { item: row.itemKey, label, by: "team", documentId } });
  }
  await writeAudit({ action: "paperwork.document_restored", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: loadId, metadata: { documentId, item: row.itemKey }, ...meta });
}

/** A file in the trash, for the Recently deleted preview (documents.delete). */
export async function trashedDocumentFile(organizationId: string, loadId: string, documentId: string, now = new Date()): Promise<{ data: Buffer; contentType: string; fileName: string }> {
  if (!z.string().uuid().safeParse(documentId).success) throw new NotFoundError("Document not found");
  const d = schema.loadDocuments;
  const [row] = await getDb()
    .select()
    .from(d)
    .where(and(eq(d.id, documentId), eq(d.loadId, loadId), eq(d.organizationId, organizationId), gt(d.deletedAt, purgeCutoff(now)), isNull(d.purgedAt)));
  if (!row || (row.stop === "fuel" && !(await carrierIds([organizationId])).has(organizationId))) throw new NotFoundError("Document not found");
  return { data: await getDocument(row.fileKey), contentType: row.contentType, fileName: row.fileName ?? "document" };
}

/** Company documents: put this file in the load packet, or keep it out. */
export async function setDocumentInPacket(ctx: TenantContext, loadId: string, documentId: string, include: boolean, meta: { ipAddress: string | null; userAgent: string | null }): Promise<void> {
  await loadFor(ctx.organizationId, loadId);
  if (!z.string().uuid().safeParse(documentId).success) throw new NotFoundError("Document not found");
  const [row] = await getDb()
    .update(schema.loadDocuments)
    .set({ includeInPacket: include })
    .where(and(eq(schema.loadDocuments.id, documentId), eq(schema.loadDocuments.loadId, loadId), eq(schema.loadDocuments.organizationId, ctx.organizationId), eq(schema.loadDocuments.stop, OFFICE_STOP), isNull(schema.loadDocuments.deletedAt)))
    .returning({ id: schema.loadDocuments.id });
  if (!row) throw new NotFoundError("Document not found");
  await writeAudit({ action: "paperwork.document_in_packet", actorUserId: ctx.userId, organizationId: ctx.organizationId, targetType: "load", targetId: loadId, metadata: { documentId, include }, ...meta });
}

export async function documentFile(organizationId: string, loadId: string, documentId: string): Promise<{ data: Buffer; contentType: string; fileName: string }> {
  if (!z.string().uuid().safeParse(documentId).success) throw new NotFoundError("Document not found");
  const [row] = await getDb()
    .select()
    .from(schema.loadDocuments)
    .where(and(eq(schema.loadDocuments.id, documentId), eq(schema.loadDocuments.loadId, loadId), eq(schema.loadDocuments.organizationId, organizationId), isNull(schema.loadDocuments.deletedAt)));
  if (!row || (row.stop === "fuel" && !(await carrierIds([organizationId])).has(organizationId))) throw new NotFoundError("Document not found");
  return { data: await getDocument(row.fileKey), contentType: row.contentType, fileName: row.fileName ?? "document" };
}

// ---------- the load packet ----------

/** Gathers one load's facts and files; the layout lives in load-packet-pdf.ts. */
/** Which part of the packet: the whole packet, one stop's paperwork, or files chosen one by one. */
export interface PacketChoice {
  part?: PacketPart;
  /** For part "custom": the document ids to include (others on the load are left out). */
  documentIds?: string[];
}

export async function buildLoadPacket(organizationId: string, loadId: string, choice: PacketChoice = {}): Promise<{ pdf: Buffer; filename: string; reference: string; part: PacketPart; documents: number }> {
  const part = choice.part ?? "all";
  // Not a load id at all (bugs-edge E-01): "not found" like every other load route, not a database error.
  if (!z.string().uuid().safeParse(loadId).success) throw new NotFoundError("Load not found");
  const db = getDb();
  const [l] = await db
    .select({ l: schema.loads, org: schema.organizations.name, tz: schema.organizations.timeZone, timeFormat: schema.organizations.timeFormat, units: schema.organizations.unitSystem, vehicle: schema.vehicles.name })
    .from(schema.loads)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.loads.organizationId))
    .leftJoin(schema.vehicles, eq(schema.vehicles.id, schema.loads.vehicleId))
    .where(and(eq(schema.loads.id, loadId), eq(schema.loads.organizationId, organizationId)));
  if (!l) throw new NotFoundError("Load not found");
  const pw = await loadPaperwork(organizationId, loadId);
  // Company documents come first, then what the driver sent; the part decides which ones go in.
  const docs = packetDocuments([...(await documentsOf(organizationId, [loadId], "office")), ...(await documentsOf(organizationId, [loadId]))], part, choice.documentIds);
  if (part !== "all" && !docs.length)
    throw new ValidationError(part === "custom" ? "Choose at least one file for the packet." : `No ${part} paperwork on this load yet.`);
  const officeDocs = docs.filter((d) => d.stop === OFFICE_STOP);
  const tz = l.tz ?? "America/Toronto";
  const company = dateFormatter(tz, l.timeFormat);
  const when = (d: Date | string) => `${company.dateTime(d)} ${company.abbr(d)}`;
  /**
   * Appointments read in the stop's own local time, as on the load page, with the full date: the PDF
   * is kept and read days later, so never "Today" (bugs-edge E-05).
   */
  const appt = (place: { latitude: number; longitude: number; timeZone?: string | null }, at: Date | string | null) => (at ? stopDocTime({ ...place, timeZone: place.timeZone ?? undefined }, at, l.timeFormat, tz) : null);
  const load = l.l;
  /** The final delivery, whose zone the load's end is told in (as on the load page: bugs-edge E-06). */
  const deliveryPlace = { latitude: load.deliveryLat, longitude: load.deliveryLon, timeZone: load.deliveryTimeZone ?? undefined };
  const stops: PacketData["stops"] = [
    { kind: "pickup", name: load.pickupName, address: load.pickupAddress, appointment: appt({ latitude: load.pickupLat, longitude: load.pickupLon, timeZone: load.pickupTimeZone }, load.pickupAppointmentAt), number: load.pickupNumber },
    ...load.intermediateStops.map((s) => ({ kind: s.kind, name: s.name, address: s.address, appointment: appt(s, s.appointmentAt), number: s.number ?? null })),
    { kind: "delivery", name: load.deliveryName, address: load.deliveryAddress, appointment: appt({ latitude: load.deliveryLat, longitude: load.deliveryLon, timeZone: load.deliveryTimeZone }, load.deliveryAppointmentAt), number: load.deliveryNumber }
  ];
  const meta = LOAD_STATUS_META[load.status];
  const distance = load.routeDistanceM ? (l.units === "metric" ? `${Math.round(load.routeDistanceM / 1000).toLocaleString("en-US")} km` : `${Math.round(load.routeDistanceM / 1609.344).toLocaleString("en-US")} mi`) : null;
  const files: PacketData["documents"] = [];
  for (const d of docs) {
    const title = d.label ?? pw.items.find((i) => i.key === d.itemKey)?.label ?? "Other document";
    const metaLine = [d.stop === "pickup" ? "Pickup" : d.stop === "delivery" ? "Delivery" : d.stop === OFFICE_STOP ? "Company document" : null, when(d.at), d.byName ? `by ${d.byName}` : null, d.latitude != null && d.longitude != null ? `at ${d.latitude.toFixed(4)}, ${d.longitude.toFixed(4)}` : null].filter(Boolean).join(" - ");
    let data: Uint8Array | null = null;
    try {
      data = await getDocument(d.fileKey);
    } catch (err) {
      logger.error("paperwork.packet_file_failed", { loadId, documentId: d.id }, err);
    }
    files.push({ title, meta: metaLine, contentType: d.contentType, data });
  }
  const pdf = await renderLoadPacket({
    title: PACKET_PART_META[part].title,
    org: l.org,
    reference: load.reference,
    status: {
      label: meta?.label ?? load.status,
      tone: load.status === "cancelled" ? "neutral" : load.status === "delivered" || load.status === "in_transit" ? "success" : "info",
      detail: load.endedAt ? `${load.status === "cancelled" ? "Cancelled" : "Completed"} ${stopDocTime(deliveryPlace, load.endedAt, l.timeFormat, tz)}` : null
    },
    details: [
      { label: "Customer", value: load.customerName },
      { label: "Carrier", value: load.carrierName },
      { label: "Driver", value: load.driverName },
      { label: "Driver phone", value: load.driverPhone ? displayPhone(load.driverPhone) : null },
      { label: "Truck", value: l.vehicle },
      { label: "Route distance", value: distance }
    ],
    notes: load.notes,
    stops,
    paperwork: pw.items.filter((i) => packetShowsStop(part, i.stop)).map((i) => ({
      stop: i.stop === "pickup" ? "Pickup" : "Delivery",
      label: i.label,
      required: i.mode === "required",
      status: i.docs.length ? "received" : i.missing ? "missing" : i.mode === "required" ? "waiting" : "not_sent",
      files: i.docs.length
    })),
    companyDocuments: officeDocs.map((d) => ({ label: d.label ?? "Company document", fileName: d.fileName, added: when(d.at) })),
    documents: files,
    generatedAt: when(new Date())
  });
  const safeRef = load.reference.replace(/[^\w.-]+/g, "-");
  return { pdf: Buffer.from(pdf), filename: `${safeRef}-${PACKET_PART_META[part].file}.pdf`, reference: load.reference, part, documents: docs.length };
}

/** Who gets the packet: the company's list, plus the person who created the load when chosen. */
async function packetRecipients(organizationId: string, createdBy: string | null, settings: PaperworkSettings): Promise<string[]> {
  const to = new Set(settings.recipients.map((e) => e.toLowerCase()));
  if (settings.toCreator && createdBy) {
    const [u] = await getDb().select({ email: schema.users.email }).from(schema.users).innerJoin(schema.memberships, eq(schema.memberships.userId, schema.users.id)).where(and(eq(schema.memberships.organizationId, organizationId), eq(schema.users.id, createdBy)));
    if (u?.email) to.add(u.email.toLowerCase());
  }
  return [...to];
}

/** Identical manual sends (same part, files and addresses) within this many seconds are refused as duplicates. */
export const PACKET_DEDUPE_SECONDS = 30;

export async function sendLoadPacket(organizationId: string, loadId: string, actorUserId: string | null, reason: "manual" | "delivered" | "complete", override?: string[], choice: PacketChoice = {}): Promise<{ sentTo: string[] }> {
  const load = await loadFor(organizationId, loadId);
  const settings = await getPaperworkSettings(organizationId);
  const to = override ? [...new Set(override.map(e => e.trim().toLowerCase()))] : await packetRecipients(organizationId, load.createdBy, settings);
  if (!to.length) throw new ValidationError("Add who gets the load packet in Settings → Load paperwork");
  if (!isEmailEnabled()) throw new ValidationError("Email isn't set up on this server yet");
  // Automatic sends are always the whole packet; a person can send one part.
  const { pdf, filename, reference, part, documents } = await buildLoadPacket(organizationId, loadId, reason === "manual" ? choice : {});
  const what = PACKET_PART_META[part].subject;
  const link = `${getServerEnv().AUTH_URL}/loads/${loadId}`;
  const big = pdf.length > 18 * 1024 * 1024;
  if (big && override) throw new ValidationError("This packet is too large to attach. Download the PDF to share it separately.");
  const scope = and(eq(schema.loads.organizationId, organizationId), eq(schema.loads.id, loadId));
  // Claim before sending so overlapping delivery and document events cannot both email.
  if (reason !== "manual") {
    if (settings.sendWhen !== reason) return { sentTo: [] };
    const claimed = await getDb().update(schema.loads).set({ packetSentAt: new Date() })
      .where(and(scope, isNull(schema.loads.packetSentAt))).returning({ id: schema.loads.id });
    if (!claimed.length) return { sentTo: [] };
  }
  // A double click or a retried request with the same choice and addresses sends once (bug: two packets per click).
  let releaseManual: (() => Promise<void>) | null = null;
  if (reason === "manual") {
    const sig = createHash("sha256").update(JSON.stringify([part, [...(choice.documentIds ?? [])].sort(), [...to].sort()])).digest("hex").slice(0, 32);
    const once = await claimOnce("packet_send", `${organizationId}:${loadId}:${sig}`, PACKET_DEDUPE_SECONDS);
    if (!once.claimed) throw new ConflictError("This was just sent to the same people. Wait a moment before sending it again.");
    releaseManual = once.release;
  }
  let sent = 0;
  try {
    for (const email of to) {
      // The branded layout, like every other RIO GPS email; the reference and link are escaped there.
      await sendEmail({ ...loadPacketEmail(email, { reference, what, loadUrl: link, attached: !big }), ...(big ? {} : { attachments: [{ filename, content: pdf }] }) });
      sent++;
    }
  } catch (error) {
    if (reason !== "manual" && !sent) await getDb().update(schema.loads).set({ packetSentAt: null }).where(scope);
    if (!sent) await releaseManual?.();
    throw error;
  }
  // Only the whole packet counts as "the packet was sent" (it stops the automatic send); a part is logged only.
  if (part === "all") await getDb().update(schema.loads).set({ packetSentAt: new Date() }).where(scope);
  await getDb().insert(schema.loadEvents).values({ organizationId, loadId, type: "packet_sent", actorUserId, detail: { to: to.length, reason, part, documents } });
  return { sentTo: to };
}

/** After delivery (or once all required paperwork is in), send the packet once, if the company wants that. Never throws. */
export async function maybeSendPacket(organizationId: string, loadId: string, trigger: "delivered" | "complete"): Promise<void> {
  try {
    const settings = await getPaperworkSettings(organizationId);
    if (settings.sendWhen !== trigger) return;
    const load = await loadFor(organizationId, loadId);
    if (load.packetSentAt) return;
    if (trigger === "complete") {
      const pw = await loadPaperwork(organizationId, loadId);
      if (pw.requiredCount === 0 || pw.requiredDone < pw.requiredCount) return;
    }
    await sendLoadPacket(organizationId, loadId, null, trigger);
  } catch (err) {
    logger.error("paperwork.auto_packet_failed", { loadId }, err);
  }
}

// ---------- reminders ----------

/**
 * Reminds the driver about missing required paperwork: 15 minutes after arriving at the stop,
 * then every hour for 4 hours. The load is never blocked.
 */
export async function runPaperworkReminders(now = new Date()): Promise<number> {
  const db = getDb();
  const rows = await db.execute<{ id: string; organization_id: string; reference: string; status: string; driver_phone: string | null; co_driver_phone: string | null; paperwork: unknown; arrived_at: Date | string; reminded_at: Date | string | null }>(sql`
    select l.id, l.organization_id, l.reference, l.status, l.driver_phone, l.co_driver_phone, l.paperwork, l.paperwork_reminded_at as reminded_at,
           (select max(e.at) from load_events e where e.load_id = l.id and e.type in ('arrived_pickup', 'arrived_delivery')) as arrived_at
    from loads l
    where l.status in ('at_pickup', 'in_transit', 'at_delivery', 'delivered') and (l.driver_phone is not null or l.co_driver_phone is not null)
      and coalesce(l.ended_at, now()) > now() - interval '6 hours'
      and exists (select 1 from load_events e where e.load_id = l.id and e.type in ('arrived_pickup', 'arrived_delivery') and e.at < now() - interval '15 minutes' and e.at > now() - interval '5 hours')
    limit 200`);
  let sent = 0;
  for (const r of rows) {
    const last = r.reminded_at ? new Date(r.reminded_at).getTime() : 0;
    const arrived = new Date(r.arrived_at).getTime();
    if (last > arrived && now.getTime() - last < 60 * 60_000) continue;
    const pw = await loadPaperwork(r.organization_id, r.id).catch(() => null);
    if (!pw || pw.missing === 0) continue;
    const first = pw.items.find((i) => i.missing)!;
    let n = 0;
    // A team load reminds both drivers.
    for (const phone of loadDriverPhones({ driverPhone: r.driver_phone, coDriverPhone: r.co_driver_phone })) n += await notifyDriverPhone(phone, `Load ${r.reference}: paperwork needed`, pw.missing === 1 ? `Add the ${first.label.toLowerCase()} in RIO GPS.` : `${pw.missing} items are still missing, starting with the ${first.label.toLowerCase()}.`, { type: "paperwork", loadId: r.id });
    await db.update(schema.loads).set({ paperworkRemindedAt: now }).where(eq(schema.loads.id, r.id));
    await db.insert(schema.loadEvents).values({ organizationId: r.organization_id, loadId: r.id, type: "paperwork_reminder", detail: { missing: pw.missing, pushed: n > 0 } });
    sent++;
  }
  return sent;
}

const g = globalThis as unknown as { __rioPaperworkScheduler?: NodeJS.Timeout };

export function startPaperworkScheduler(intervalMs = 5 * 60_000) {
  if (g.__rioPaperworkScheduler) return;
  const tick = () =>
    runPaperworkReminders().then(
      (n) => n > 0 && logger.info("paperwork.reminders", { sent: n }),
      (err) => logger.error("paperwork.reminders_failed", {}, err)
    );
  g.__rioPaperworkScheduler = setInterval(tick, intervalMs);
  g.__rioPaperworkScheduler.unref?.();
}

/** The newest documents a driver sent, across their loads in this company (driver page, A42). */
export async function driverDocuments(organizationId: string, driverId: string, limit = 24): Promise<(LoadDocumentDto & { loadId: string; reference: string })[]> {
  const d = schema.loadDocuments;
  const rows = await getDb()
    .select({ id: d.id, loadId: d.loadId, reference: schema.loads.reference })
    .from(d)
    .innerJoin(schema.loads, eq(schema.loads.id, d.loadId))
    .where(and(eq(d.organizationId, organizationId), eq(d.driverId, driverId), notInArray(d.stop, NOT_SHIPMENT), isNull(d.deletedAt)))
    .orderBy(desc(d.createdAt))
    .limit(limit);
  if (!rows.length) return [];
  const docs = await documentsOf(organizationId, [...new Set(rows.map((r) => r.loadId))]);
  const ref = new Map(rows.map((r) => [r.id, r.reference]));
  return docs
    .filter((x) => ref.has(x.id))
    .map((x) => ({ ...publicDoc(x), loadId: x.loadId, reference: ref.get(x.id)! }))
    .sort((a, b) => b.at.localeCompare(a.at));
}
