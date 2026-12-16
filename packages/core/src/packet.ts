/**
 * The load packet: which files go in it. The whole packet (company documents marked "In packet"
 * plus everything the driver or team sent), only the pickup paperwork, only the delivery paperwork,
 * or files picked one by one. Web and mobile both use this so they send the same thing.
 */
export const PACKET_PARTS = ["all", "pickup", "delivery", "custom"] as const;
export type PacketPart = (typeof PACKET_PARTS)[number];

/** A document as the packet sees it. `stop` is "pickup", "delivery" or "office" (company document). */
export interface PacketDoc {
  id: string;
  stop: string;
  includeInPacket?: boolean;
}

export const PACKET_PART_META: Record<PacketPart, { label: string; title: string; subject: string; file: string }> = {
  all: { label: "Whole packet", title: "Load packet", subject: "paperwork packet", file: "packet" },
  pickup: { label: "Pickup paperwork", title: "Pickup paperwork", subject: "pickup paperwork", file: "pickup" },
  delivery: { label: "Delivery paperwork", title: "Delivery paperwork", subject: "delivery paperwork", file: "delivery" },
  custom: { label: "Chosen files", title: "Paperwork", subject: "paperwork", file: "paperwork" }
};

/** The company document that is the rate confirmation (the server's OFFICE_DOCUMENT_TYPES key). */
export const RATE_CONFIRMATION_KEY = "office_rate_con";

/**
 * Is a newly added company document "In packet" from the start? The rate confirmation is: it goes
 * out with the load packet unless the team turns it off. Other company documents (carrier packet,
 * invoice...) stay out until someone turns them on.
 */
export const inPacketByDefault = (itemKey: string): boolean => itemKey === RATE_CONFIRMATION_KEY;

/**
 * The documents that go in, in the order given (company documents first is the caller's choice).
 * - all: company documents marked "In packet", and every pickup and delivery document.
 * - pickup / delivery: only that stop's documents (no company documents).
 * - custom: exactly the chosen ids that belong to this load, any kind.
 */
export function packetDocuments<T extends PacketDoc>(docs: readonly T[], part: PacketPart, chosen: readonly string[] = []): T[] {
  if (part === "custom") {
    const pick = new Set(chosen);
    return docs.filter((d) => pick.has(d.id));
  }
  if (part === "pickup" || part === "delivery") return docs.filter((d) => d.stop === part);
  return docs.filter((d) => (d.stop === "office" ? d.includeInPacket === true : d.stop === "pickup" || d.stop === "delivery"));
}

/** Does the packet's paperwork checklist show this stop's items? */
export const packetShowsStop = (part: PacketPart, stop: "pickup" | "delivery") => part === "all" || part === "custom" || part === stop;
