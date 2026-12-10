import { describe, expect, it } from "vitest";
import type { LoadPaperwork, PaperworkDoc } from "./api";
import { addRecipients, canSendPart, packetBody, packetCounts, packetFileName, packetFiles, packetOptions, packetQuery, packetSize, packetSummary, sendLabel } from "./packet";

const doc = (id: string, over: Partial<PaperworkDoc> = {}): PaperworkDoc => ({ id, itemKey: "x", at: "2026-12-10T14:41:00Z", by: "driver", byName: "Harjit", contentType: "image/jpeg", ...over });
const item = (key: string, stop: "pickup" | "delivery", label: string, docs: PaperworkDoc[]) => ({ key, stop, label, kind: "doc" as const, mode: "optional" as const, docs, due: false, missing: false });
const paper = (over: Partial<LoadPaperwork> = {}): LoadPaperwork => ({
  items: [
    item("pickup_bol", "pickup", "Bill of lading (BOL)", [doc("bol")]),
    item("pickup_seal", "pickup", "Seal photo", [doc("seal")]),
    item("delivery_pod", "delivery", "Signed BOL / POD", [doc("pod")])
  ],
  other: [],
  office: [doc("rate", { stop: "office", label: "Rate confirmation", includeInPacket: false, by: "team" }), doc("carrier", { stop: "office", label: "Carrier packet", includeInPacket: true, by: "team" })],
  requiredCount: 0,
  requiredDone: 0,
  missing: 0,
  packet: { sentAt: null, recipients: ["dispatch@metrofoods.ca"] },
  ...over
});

describe("packet files and counts", () => {
  const files = packetFiles(paper());
  it("lists company documents first, then each stop's files", () => {
    expect(files.map((f) => [f.id, f.stop, f.label])).toEqual([
      ["rate", "office", "Rate confirmation"],
      ["carrier", "office", "Carrier packet"],
      ["bol", "pickup", "Bill of lading (BOL)"],
      ["seal", "pickup", "Seal photo"],
      ["pod", "delivery", "Signed BOL / POD"]
    ]);
  });
  it("counts with the shared rule: whole packet leaves out company documents not marked In packet", () => {
    expect(packetCounts(files)).toEqual({ all: 4, pickup: 2, delivery: 1, custom: 5 });
  });
  it("numbers several files of one item and keeps leftover pickup/delivery files", () => {
    const f = packetFiles(paper({ items: [item("pickup_bol", "pickup", "BOL", [doc("a"), doc("b")])], other: [doc("o", { stop: "delivery" }), doc("fuel", { stop: "fuel" })], office: undefined }));
    expect(f.map((x) => x.label)).toEqual(["BOL · 1", "BOL · 2", "Other document"]);
  });
  it("is empty without paperwork", () => expect(packetFiles(null)).toEqual([]));
});

describe("the choice", () => {
  const files = packetFiles(paper());
  it("labels the segments with counts and turns off empty ones", () => {
    expect(packetOptions(packetCounts(files)).map((o) => `${o.label}${o.disabled ? " (off)" : ""}`)).toEqual(["Whole", "Pickup · 2", "Delivery · 1", "Choose"]);
    expect(packetOptions({ all: 0, pickup: 0, delivery: 0, custom: 0 }).map((o) => o.disabled)).toEqual([false, true, true, true]);
  });
  it("says what goes in", () => {
    expect(packetSummary("pickup", files, [])).toBe("Only the pickup paperwork: Bill of lading (BOL) and Seal photo. No company documents.");
    expect(packetSummary("delivery", files, [])).toBe("Only the delivery paperwork: Signed BOL / POD. No company documents.");
    expect(packetSummary("all", files, [])).toBe("Shipment details, every pickup and delivery file and 1 company document marked In packet.");
    expect(packetSummary("custom", files, ["bol", "pod"])).toBe("Only the files you tick, in one PDF. 2 of 5 chosen.");
    expect(packetSummary("custom", files, [])).toBe("Tick the files to send.");
    expect(packetSummary("pickup", [], [])).toBe("No pickup paperwork on this load yet.");
  });
  it("names the file like the website", () => {
    expect(packetFileName("L-2062", "pickup")).toBe("L-2062-pickup.pdf");
    expect(packetFileName("PO 88/213", "all")).toBe("PO-88-213-packet.pdf");
    expect(packetFileName("L-2062", "custom")).toBe("L-2062-paperwork.pdf");
    expect(packetSize("custom", files, ["bol"])).toBe("1 file + summary page");
  });
  it("labels the send button after the choice", () => {
    expect(sendLabel("pickup", 0, false)).toBe("Send pickup paperwork");
    expect(sendLabel("delivery", 0, true)).toBe("Send delivery paperwork");
    expect(sendLabel("custom", 2, false)).toBe("Send 2 files");
    expect(sendLabel("custom", 1, false)).toBe("Send 1 file");
    expect(sendLabel("all", 0, false)).toBe("Send packet");
    expect(sendLabel("all", 0, true)).toBe("Send packet again");
  });
  it("can't send an empty part; the whole packet always can", () => {
    expect(canSendPart("custom", files, [])).toBe(false);
    expect(canSendPart("custom", files, ["nope"])).toBe(false);
    expect(canSendPart("custom", files, ["seal"])).toBe(true);
    expect(canSendPart("delivery", files.filter((f) => f.stop !== "delivery"), [])).toBe(false);
    expect(canSendPart("all", [], [])).toBe(true);
  });
  it("builds the request and the preview query", () => {
    expect(packetBody("custom", ["bol", "pod"], ["a@b.co"])).toEqual({ to: ["a@b.co"], part: "custom", documentIds: ["bol", "pod"] });
    expect(packetBody("pickup", ["bol"], ["a@b.co"])).toEqual({ to: ["a@b.co"], part: "pickup" });
    expect(packetQuery("all", [])).toEqual({});
    expect(packetQuery("delivery", ["x"])).toEqual({ part: "delivery" });
    expect(packetQuery("custom", ["a", "b"])).toEqual({ part: "custom", docs: "a,b" });
  });
});

describe("recipients", () => {
  it("adds one or several, lower case, no repeats", () => {
    expect(addRecipients(["a@b.co"], " Billing@X.ca; a@b.co ,ops@x.ca")).toEqual({ list: ["a@b.co", "billing@x.ca", "ops@x.ca"], error: null });
  });
  it("says what's wrong in words", () => {
    expect(addRecipients([], "  ").error).toBe("Type an email address.");
    expect(addRecipients(["a@b.co"], "nope").error).toBe('"nope" isn\'t an email address.');
    expect(addRecipients(Array.from({ length: 11 }, (_, i) => `p${i}@x.ca`), "new@x.ca").error).toBe("Up to 11 addresses.");
  });
});
