/**
 * Email packet sheet (F4P, F4Q): which files a load has for the packet, what each choice sends,
 * the words on the sheet and the recipient list. Which files go in is the shared rule in
 * @rio-gps/core/packet, so the app sends exactly what the website sends.
 */
import { packetDocuments, PACKET_PART_META, type PacketPart } from "@rio-gps/core/packet";
import type { LoadPaperwork } from "./api";

export type { PacketPart };

/** One file that can go into the packet. */
export interface PacketFile {
  id: string;
  /** "pickup", "delivery" or "office" (company document). */
  stop: string;
  includeInPacket?: boolean;
  label: string;
  at: string;
}

/** Every file on the load that can go in a packet: company documents first, then pickup and delivery paperwork. */
export function packetFiles(pw: LoadPaperwork | null | undefined): PacketFile[] {
  if (!pw) return [];
  const office: PacketFile[] = (pw.office ?? []).map((d) => ({ id: d.id, stop: "office", includeInPacket: d.includeInPacket === true, label: d.label ?? "Company document", at: d.at }));
  const items: PacketFile[] = pw.items.flatMap((i) => i.docs.map((d, n) => ({ id: d.id, stop: i.stop, label: i.docs.length > 1 ? `${i.label} · ${n + 1}` : i.label, at: d.at })));
  const other: PacketFile[] = pw.other
    .filter((d) => d.stop === "pickup" || d.stop === "delivery")
    .map((d) => ({ id: d.id, stop: d.stop!, label: "Other document", at: d.at }));
  return [...office, ...items, ...other];
}

/** How many files each choice sends (Choose: every file on the load can be picked). */
export function packetCounts(files: readonly PacketFile[]): Record<PacketPart, number> {
  return {
    all: packetDocuments(files, "all").length,
    pickup: packetDocuments(files, "pickup").length,
    delivery: packetDocuments(files, "delivery").length,
    custom: files.length
  };
}

/** The segmented control: Whole / Pickup · 2 / Delivery · 1 / Choose. A choice with nothing to send is off. */
export function packetOptions(counts: Record<PacketPart, number>): { value: PacketPart; label: string; disabled: boolean }[] {
  return [
    { value: "all", label: "Whole", disabled: false },
    { value: "pickup", label: counts.pickup ? `Pickup · ${counts.pickup}` : "Pickup", disabled: !counts.pickup },
    { value: "delivery", label: counts.delivery ? `Delivery · ${counts.delivery}` : "Delivery", disabled: !counts.delivery },
    { value: "custom", label: "Choose", disabled: !counts.custom }
  ];
}

const names = (files: readonly PacketFile[]) => {
  const labels = [...new Set(files.map((f) => f.label.replace(/ · \d+$/, "")))];
  return labels.length <= 1 ? (labels[0] ?? "") : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One line under the choice: what goes in. */
export function packetSummary(part: PacketPart, files: readonly PacketFile[], chosen: readonly string[]): string {
  const docs = packetDocuments(files, part, chosen);
  if (part === "all") {
    const office = docs.filter((d) => d.stop === "office").length;
    return `Shipment details, every pickup and delivery file${office ? ` and ${plural(office, "company document")} marked In packet` : ""}.`;
  }
  if (part === "custom") return docs.length ? `Only the files you tick, in one PDF. ${docs.length} of ${files.length} chosen.` : "Tick the files to send.";
  return docs.length ? `Only the ${part} paperwork: ${names(docs)}. No company documents.` : `No ${part} paperwork on this load yet.`;
}

/** "L-2062-pickup.pdf", the same name the website and the email use. */
export const packetFileName = (reference: string, part: PacketPart) => `${reference.replace(/[^\w.-]+/g, "-")}-${PACKET_PART_META[part].file}.pdf`;

/** "2 files + summary page" next to the file name. */
export function packetSize(part: PacketPart, files: readonly PacketFile[], chosen: readonly string[]): string {
  return `${plural(packetDocuments(files, part, chosen).length, "file")} + summary page`;
}

/** The main button: "Send pickup paperwork", "Send 2 files", "Send packet" / "Send packet again". */
export function sendLabel(part: PacketPart, chosenCount: number, sentBefore: boolean): string {
  if (part === "custom") return chosenCount === 1 ? "Send 1 file" : `Send ${chosenCount} files`;
  if (part === "all") return sentBefore ? "Send packet again" : "Send packet";
  return `Send ${PACKET_PART_META[part].label.toLowerCase()}`;
}

/** Can this choice be sent (or previewed)? The whole packet always can; a part needs at least one file. */
export const canSendPart = (part: PacketPart, files: readonly PacketFile[], chosen: readonly string[]) => part === "all" || packetDocuments(files, part, chosen).length > 0;

/** The POST body for /api/loads/:id/packet. */
export function packetBody(part: PacketPart, chosen: readonly string[], to: readonly string[]): { to: string[]; part: PacketPart; documentIds?: string[] } {
  return { to: [...to], part, ...(part === "custom" ? { documentIds: [...chosen] } : {}) };
}

/** Query for the PDF preview: ?part=pickup, or ?part=custom&docs=a,b. Nothing for the whole packet. */
export function packetQuery(part: PacketPart, chosen: readonly string[]): Record<string, string> {
  if (part === "all") return {};
  return part === "custom" ? { part, docs: chosen.join(",") } : { part };
}

/** The server takes 1 to 11 addresses. */
export const MAX_RECIPIENTS = 11;
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/**
 * Adds what was typed (one address, or several separated by commas, semicolons or spaces) to the list.
 * Returns the new list, or the reason it can't be added, in words.
 */
export function addRecipients(list: readonly string[], typed: string): { list: string[]; error: string | null } {
  const parts = typed.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!parts.length) return { list: [...list], error: "Type an email address." };
  const bad = parts.find((e) => !EMAIL.test(e));
  if (bad) return { list: [...list], error: `"${bad}" isn't an email address.` };
  const next = [...new Set([...list, ...parts])];
  if (next.length > MAX_RECIPIENTS) return { list: [...list], error: `Up to ${MAX_RECIPIENTS} addresses.` };
  return { list: next, error: null };
}
