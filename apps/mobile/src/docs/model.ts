/**
 * Documents in the owner app (O4B driver documents, M9B vehicle documents, F4 load documents).
 * Pure: words, pills and grouping only. The screens and the API calls live next to this file.
 */
import { TRASH_DAYS, trashTitle, type TrashThing } from "@rio-gps/core/document-trash";
import { expiryLabel } from "../driver/model";
import type { Tone } from "../loads/model";

export interface Pill {
  label: string;
  tone: Tone;
}

/** A file the company keeps with an expiry date (driver or vehicle paperwork). */
export interface ExpiringDoc {
  id: string;
  title: string;
  expiresOn: string | null;
  createdAt?: string | null;
}

/** Driver paperwork kinds, as the website names them. */
export const DRIVER_DOC_LABEL: Record<string, string> = {
  licence: "Driver's licence",
  license: "Driver's licence",
  medical: "Medical card",
  contract: "Contract / hire papers",
  id: "ID / work permit",
  insurance: "Insurance",
  other: "Other"
};

/** Vehicle paperwork categories, as the website stores them ("Inspection" reads as "Safety inspection"). */
export const VEHICLE_DOC_LABEL: Record<string, string> = {
  Registration: "Registration",
  Insurance: "Insurance",
  Inspection: "Safety inspection",
  Permit: "Permit",
  Other: "Other"
};

/** The expiry pill: Expired, Expires in N days (30 days or less), Valid until Mon YYYY, or No expiry. */
export function expiryPill(expiresOn: string | null, now = new Date()): Pill {
  if (!expiresOn) return { label: "No expiry", tone: "neutral" };
  const e = expiryLabel(expiresOn, now);
  return { label: e.tone === "good" ? e.label.replace("Valid · until", "Valid until") : e.label, tone: e.tone };
}

function days(expiresOn: string, now: Date): number {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - today) / 86_400_000);
}

/** How many have run out and how many run out within 30 days. */
export function expiryCounts(docs: Pick<ExpiringDoc, "expiresOn">[], now = new Date()): { expired: number; soon: number } {
  let expired = 0;
  let soon = 0;
  for (const d of docs) {
    if (!d.expiresOn) continue;
    const n = days(d.expiresOn, now);
    if (n < 0) expired++;
    else if (n <= 30) soon++;
  }
  return { expired, soon };
}

/** The one pill for a "Documents · 5" row: expired beats expiring soon; nothing due means no pill. */
export function attentionPill(docs: Pick<ExpiringDoc, "expiresOn">[], now = new Date()): Pill | null {
  const { expired, soon } = expiryCounts(docs, now);
  if (expired) return { label: `${expired} expired`, tone: "bad" };
  if (soon) return { label: `${soon} ${soon === 1 ? "expires" : "expire"} soon`, tone: "warn" };
  return null;
}

/** Expired first, then the soonest to expire, then no expiry; the newest upload first within each. */
export function sortByUrgency<T extends ExpiringDoc>(docs: T[]): T[] {
  const rank = (d: T) => (d.expiresOn ? Date.parse(`${d.expiresOn}T00:00:00Z`) : Number.POSITIVE_INFINITY);
  return [...docs].sort((a, b) => rank(a) - rank(b) || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

/** "Uploaded Aug 4, 2026" in the company's time zone, or null when the server didn't say. */
export function uploadedText(createdAt: string | null | undefined, timeZone?: string): string | null {
  if (!createdAt) return null;
  const t = new Date(createdAt);
  if (Number.isNaN(t.getTime())) return null;
  return `Uploaded ${t.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", ...(timeZone ? { timeZone } : {}) })}`;
}

/** The second line of a vehicle document: its category (when the title doesn't say it) and the upload date. */
export function vehicleDocSub(doc: { title: string; category: string; createdAt?: string | null }, timeZone?: string): string {
  const category = VEHICLE_DOC_LABEL[doc.category] ?? doc.category;
  const parts = [category.toLowerCase() === doc.title.trim().toLowerCase() ? null : category, uploadedText(doc.createdAt, timeZone)];
  return parts.filter(Boolean).join(" · ") || category;
}

/* ---------- The driver's truck paperwork (Today card, Truck documents screen) ---------- */

/** One truck the driver drives, with the documents its company keeps for it (/driver-app/vehicle-documents). */
export interface TruckPaperwork {
  id: string;
  name: string;
  company: string;
  documents: { id: string; category: string; title: string; expiresOn: string | null; createdAt?: string | null }[];
}

/** The icon of a company document, by what it is. */
export function vehicleDocIcon(category: string): "document-text-outline" | "shield-checkmark-outline" | "clipboard-outline" | "ribbon-outline" | "document-outline" {
  switch (category) {
    case "Registration":
      return "document-text-outline";
    case "Insurance":
      return "shield-checkmark-outline";
    case "Inspection":
      return "clipboard-outline";
    case "Permit":
      return "ribbon-outline";
    default:
      return "document-outline";
  }
}

/** "4 documents" / "1 document" / "No documents yet". */
const countWords = (n: number, one: string, many: string, none: string) => (n === 0 ? none : `${n} ${n === 1 ? one : many}`);

/**
 * What is in the truck's paperwork at a glance, for the driver's home page: how many company
 * documents, whether any ran out or run out within 30 days, and how many receipts, invoices and
 * repairs are on file (and how many of those the driver added, when the server says).
 * `records` null = not known yet (still loading, or the list didn't come): the line leaves it out.
 */
export function truckPaperworkSummary(
  documents: Pick<ExpiringDoc, "expiresOn">[],
  records: readonly { mine?: boolean }[] | null,
  now = new Date()
): { documents: number; expired: number; soon: number; receipts: number | null; mine: number | null; line: string; pill: Pill | null; spoken: string } {
  const { expired, soon } = expiryCounts(documents, now);
  const receipts = records ? records.length : null;
  // Older servers don't say whose a record is: then only the total is shown.
  const mine = records && records.some((r) => r.mine !== undefined) ? records.filter((r) => r.mine === true).length : null;
  const docsText = countWords(documents.length, "company document", "company documents", "No company documents yet");
  const receiptsText = receipts === null ? null : `${countWords(receipts, "receipt or invoice", "receipts and invoices", "No receipts yet")}${receipts && mine ? `, ${mine} from you` : ""}`;
  const line = [docsText, receiptsText].filter(Boolean).join(" · ");
  const pill = attentionPill(documents, now);
  return { documents: documents.length, expired, soon, receipts, mine, line, pill, spoken: [line, pill?.label].filter(Boolean).join(". ") };
}

/** The truck the driver is on today among the trucks they can see paperwork for (null: none, or no vehicle paperwork on the plan). */
export function myTruckPaperwork(assignments: TruckPaperwork[] | null, vehicleId: string | null | undefined): TruckPaperwork | null {
  if (!assignments || !vehicleId) return null;
  return assignments.find((a) => a.id === vehicleId) ?? null;
}

/** Trucks with documents first, then by company name (the order of the Truck documents screen). */
export function sortTruckPaperwork(assignments: TruckPaperwork[]): TruckPaperwork[] {
  return [...assignments].sort((a, b) => Number(b.documents.length > 0) - Number(a.documents.length > 0) || a.company.localeCompare(b.company));
}

/* ---------- Load documents (F4) ---------- */

export interface LoadDocFile {
  id: string;
  itemKey: string;
  at: string;
  by: "driver" | "team";
  byName: string | null;
  contentType: string;
  stop?: string;
  label?: string;
  includeInPacket?: boolean;
}

export interface LoadPaperworkLike {
  items: { key: string; stop: "pickup" | "delivery"; label: string; kind: "doc" | "photo"; mode: "off" | "optional" | "required"; docs: LoadDocFile[]; missing: boolean }[];
  other: LoadDocFile[];
  office?: LoadDocFile[];
  fuelReceipts?: LoadDocFile[];
}

export interface LoadDocRow {
  key: string;
  label: string;
  /** The file to open, or null for an item nothing was sent for yet. */
  docId: string | null;
  photo: boolean;
  at: string | null;
  by: string | null;
  pill: Pill | null;
  /** Company documents only: the "In packet" info chip. */
  inPacket: boolean;
}

export interface LoadDocGroup {
  key: "pickup" | "delivery" | "company" | "fuel";
  title: string;
  note: string | null;
  rows: LoadDocRow[];
}

const who = (d: LoadDocFile) => (d.by === "driver" ? `From ${d.byName ?? "the driver"} in the app` : `Added by ${d.byName ?? "your team"}`);

/** Pickup, delivery, company documents (and fuel receipts), each row with its file or what is still to come. */
export function loadDocumentGroups(pw: LoadPaperworkLike): LoadDocGroup[] {
  const stopRows = (stop: "pickup" | "delivery"): LoadDocRow[] => {
    const rows: LoadDocRow[] = [];
    for (const item of pw.items.filter((i) => i.stop === stop && (i.mode !== "off" || i.docs.length > 0))) {
      if (!item.docs.length) {
        rows.push({
          key: item.key,
          label: item.label,
          docId: null,
          photo: item.kind === "photo",
          at: null,
          by: null,
          pill: item.mode === "required" ? (item.missing ? { label: "Missing", tone: "bad" } : { label: "To come", tone: "warn" }) : { label: "Optional", tone: "neutral" },
          inPacket: false
        });
        continue;
      }
      item.docs.forEach((d, i) =>
        rows.push({
          key: d.id,
          label: item.docs.length > 1 ? `${item.label} (${i + 1})` : item.label,
          docId: d.id,
          photo: item.kind === "photo" || d.contentType.startsWith("image/"),
          at: d.at,
          by: who(d),
          pill: { label: "Received", tone: "good" },
          inPacket: false
        })
      );
    }
    for (const d of pw.other.filter((o) => (o.stop ?? (o.itemKey.startsWith("pickup") ? "pickup" : "delivery")) === stop)) {
      rows.push({ key: d.id, label: "Other document", docId: d.id, photo: d.contentType.startsWith("image/"), at: d.at, by: who(d), pill: { label: "Received", tone: "good" }, inPacket: false });
    }
    return rows;
  };
  const groups: LoadDocGroup[] = [
    { key: "pickup", title: "Pickup", note: null, rows: stopRows("pickup") },
    { key: "delivery", title: "Delivery", note: null, rows: stopRows("delivery") }
  ];
  if (pw.office?.length) {
    groups.push({
      key: "company",
      title: "Company documents",
      note: "Only your team sees company documents. Drivers never do.",
      rows: pw.office.map((d) => ({ key: d.id, label: d.label ?? "Company document", docId: d.id, photo: d.contentType.startsWith("image/"), at: d.at, by: who(d), pill: null, inPacket: d.includeInPacket === true }))
    });
  }
  if (pw.fuelReceipts?.length) {
    groups.push({
      key: "fuel",
      title: "Fuel receipts · Carrier only",
      note: "Fuel receipts stay out of the shipment packet.",
      rows: pw.fuelReceipts.map((d, i) => ({ key: d.id, label: `Receipt ${i + 1}`, docId: d.id, photo: d.contentType.startsWith("image/"), at: d.at, by: who(d), pill: null, inPacket: false }))
    });
  }
  return groups.filter((g) => g.rows.length > 0);
}

/** How many files a load has (shipment paperwork and company documents; fuel receipts too). */
export function loadFileCount(pw: LoadPaperworkLike): number {
  return pw.items.reduce((n, i) => n + i.docs.length, 0) + pw.other.length + (pw.office?.length ?? 0) + (pw.fuelReceipts?.length ?? 0);
}

/** The pill next to "Documents · N" on a load: what still needs attention, missing first. */
export function loadAttentionPill(pw: LoadPaperworkLike): Pill | null {
  const required = pw.items.filter((i) => i.mode === "required" && i.docs.length === 0);
  const short = (label: string) => /\(([^)]+)\)/.exec(label)?.[1] ?? label.split(" / ").pop() ?? label;
  const missing = required.filter((i) => i.missing);
  if (missing.length) return { label: `${missing.map((i) => short(i.label)).join(", ")} missing`, tone: "bad" };
  if (required.length) return { label: `${required.map((i) => short(i.label)).join(", ")} to come`, tone: "warn" };
  return null;
}

/** The kinds of company document a team member can add to a vehicle (the website's categories). */
export const VEHICLE_DOC_CATEGORIES = ["Registration", "Insurance", "Inspection", "Permit", "Other"] as const;
export type VehicleDocCategory = (typeof VEHICLE_DOC_CATEGORIES)[number];

export interface VehicleDocForm {
  category: VehicleDocCategory;
  title: string;
  /** YYYY-MM-DD, or empty for a document that does not expire. */
  expiresOn: string;
}

/** What is wrong with the Add company document form, in plain words; null when it can be sent. */
export function checkVehicleDocForm(f: VehicleDocForm, hasFile: boolean): string | null {
  if (!f.title.trim()) return "Give the document a name, like \"Insurance 2027\".";
  if (f.expiresOn.trim() && !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(f.expiresOn.trim())) return "Choose the expiry date again, or leave it empty.";
  if (!hasFile) return "Add the file: scan it, take a photo or choose a PDF.";
  return null;
}

/** The text fields the server reads. */
export function vehicleDocFields(f: VehicleDocForm): Record<string, string> {
  return { category: f.category, title: f.title.trim(), expiresOn: f.expiresOn.trim() };
}

/**
 * The document buttons on the owner's and broker's load screen, in order: "View documents (n)",
 * "Fuel receipts (n)" on a carrier's load (the server leaves fuel receipts out for brokers), and
 * "Add a document" for people who can change loads. Empty until the paperwork has loaded.
 */
export function loadDocActions(pw: LoadPaperworkLike | null | undefined, canWrite: boolean): { key: "documents" | "fuel_list" | "add_document"; count: number | null }[] {
  if (!pw) return [];
  const out: { key: "documents" | "fuel_list" | "add_document"; count: number | null }[] = [{ key: "documents", count: loadFileCount(pw) }];
  if (pw.fuelReceipts) out.push({ key: "fuel_list", count: pw.fuelReceipts.length });
  if (canWrite) out.push({ key: "add_document", count: null });
  return out;
}

/** Said under "Fuel receipts" on a carrier's load that has none yet; null when it has some, or for a broker. */
export function fuelReceiptsNote(pw: LoadPaperworkLike): string | null {
  if (!pw.fuelReceipts || pw.fuelReceipts.length > 0) return null;
  return "None yet. The driver adds them in the RIO GPS app with Add fuel receipt. They stay out of the shipment packet.";
}

/**
 * Safe removal (all apps): a file goes to the company's 30-day trash, never erased at once. The
 * confirmation shown before "Move to trash", in the same words as the website.
 * `who`: "office" (owner app; restore from Recently deleted on the website) or "driver".
 */
export function trashConfirm(who: "office" | "driver", thing: TrashThing): { title: string; message: string; confirm: string } {
  const it = thing === "record" ? "the record" : "it";
  return {
    title: trashTitle(thing),
    message:
      who === "driver"
        ? `It goes to your company's trash, and they can restore ${it} for ${TRASH_DAYS} days. You can send a new one.`
        : `Your team can restore ${it} for ${TRASH_DAYS} days from Recently deleted on the RIO GPS website. After that it's erased for good.`,
    confirm: "Move to trash"
  };
}

/** The "⋯" menu on a kept file or record: View file when there is one, Move to trash when allowed. */
export function fileMenuOptions(hasFile: boolean, canTrash: boolean): { value: "view" | "trash"; label: string; icon: "document-text-outline" | "trash-outline"; danger?: boolean }[] {
  return [
    ...(hasFile ? [{ value: "view" as const, label: "View file", icon: "document-text-outline" as const }] : []),
    ...(canTrash ? [{ value: "trash" as const, label: "Move to trash", icon: "trash-outline" as const, danger: true }] : [])
  ];
}
