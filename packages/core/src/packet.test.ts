import { describe, expect, it } from "vitest";
import { inPacketByDefault, packetDocuments, packetShowsStop, PACKET_PART_META } from "./packet.js";

const docs = [
  { id: "rc", stop: "office", includeInPacket: true },
  { id: "inv", stop: "office", includeInPacket: false },
  { id: "bol", stop: "pickup" },
  { id: "seal", stop: "pickup" },
  { id: "pod", stop: "delivery" }
];
const ids = (x: { id: string }[]) => x.map((d) => d.id);

describe("packetDocuments", () => {
  it("whole packet: company documents marked In packet, then every stop document", () => {
    expect(ids(packetDocuments(docs, "all"))).toEqual(["rc", "bol", "seal", "pod"]);
  });
  it("pickup only and delivery only leave company documents out", () => {
    expect(ids(packetDocuments(docs, "pickup"))).toEqual(["bol", "seal"]);
    expect(ids(packetDocuments(docs, "delivery"))).toEqual(["pod"]);
  });
  it("chosen files: exactly those of this load, even a company document not marked In packet", () => {
    expect(ids(packetDocuments(docs, "custom", ["pod", "inv", "not-on-this-load"]))).toEqual(["inv", "pod"]);
    expect(packetDocuments(docs, "custom", [])).toEqual([]);
  });
});

describe("inPacketByDefault", () => {
  it("a new rate confirmation is in the packet; other company documents and driver paperwork are not", () => {
    expect(inPacketByDefault("office_rate_con")).toBe(true);
    expect(inPacketByDefault("office_carrier_packet")).toBe(false);
    expect(inPacketByDefault("office_invoice")).toBe(false);
    expect(inPacketByDefault("office_other")).toBe(false);
    expect(inPacketByDefault("pickup_bol")).toBe(false);
  });
});

describe("packetShowsStop", () => {
  it("the checklist follows the part", () => {
    expect(packetShowsStop("pickup", "delivery")).toBe(false);
    expect(packetShowsStop("pickup", "pickup")).toBe(true);
    expect(packetShowsStop("all", "delivery")).toBe(true);
    expect(packetShowsStop("custom", "pickup")).toBe(true);
  });
  it("names for the PDF, file and email", () => {
    expect(PACKET_PART_META.pickup).toMatchObject({ title: "Pickup paperwork", file: "pickup", subject: "pickup paperwork" });
  });
});
