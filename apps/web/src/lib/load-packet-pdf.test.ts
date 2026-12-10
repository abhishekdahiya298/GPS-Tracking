import { PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { pdfText, renderLoadPacket, scriptRuns, wrapText, type PacketData } from "./load-packet-pdf";

const base: PacketData = {
  org: "Demo Carrier",
  reference: "PO-1",
  status: { label: "Delivered", tone: "success", detail: "Completed Nov 21" },
  details: [{ label: "Driver", value: "Alex Chen" }, { label: "Truck", value: null }],
  notes: null,
  stops: [
    { kind: "pickup", name: "Hamilton Port", address: "600 James St N, Hamilton, ON", appointment: "Nov 20, 2:53 PM EST", number: "PU-1" },
    { kind: "delivery", name: null, address: "200 Coventry Rd, Ottawa, ON", appointment: null, number: null }
  ],
  paperwork: [{ stop: "Pickup", label: "Bill of lading", required: true, status: "missing", files: 0 }],
  documents: [],
  generatedAt: "Dec 9, 2026"
};

describe("load packet PDF", () => {
  it("simplifies typography; letters no font has show as ? instead of vanishing (bugs-edge E-16)", () => {
    expect(pdfText("A → B · “ok” – 完了")).toBe('A -> B - "ok" - ??');
    expect(pdfText("Łukasz Wiśniewski · Dvořák · Nguyễn · Андрій · Ελένη")).toBe("Łukasz Wiśniewski - Dvořák - Nguyễn - Андрій - Ελένη");
    expect(pdfText("ਹਰਜੀਤ ਸਿੰਘ / राजेश कुमार")).toBe("ਹਰਜੀਤ ਸਿੰਘ / राजेश कुमार");
    // Invisible controls go; an emoji with its variation selector is one "?".
    expect(pdfText("a\u202eb\u200bc 🚛️ d")).toBe("abc ? d");
  });

  it("draws each script with a face that has it", () => {
    expect(scriptRuns("Harjit ਹਰਜੀਤ ਸਿੰਘ (राजेश)")).toEqual([
      { script: "latin", text: "Harjit " },
      { script: "gurmukhi", text: "ਹਰਜੀਤ ਸਿੰਘ " },
      { script: "latin", text: "(" },
      { script: "devanagari", text: "राजेश" },
      { script: "latin", text: ")" }
    ]);
  });

  it("embeds the fonts subset: Polish and Punjabi names survive, the file stays small", async () => {
    const pdf = await renderLoadPacket({ ...base, details: [{ label: "Driver", value: "Łukasz Wiśniewski" }, { label: "Co-driver", value: "ਹਰਜੀਤ ਸਿੰਘ" }] });
    expect(pdf.byteLength).toBeLessThan(150_000);
    const doc = await PDFDocument.load(pdf);
    expect(doc.getPageCount()).toBe(1);
    const fonts = doc.context
      .enumerateIndirectObjects()
      .map(([, o]) => (o instanceof PDFDict && o.get(PDFName.of("Type")) === PDFName.of("Font") ? String(o.get(PDFName.of("BaseFont"))) : null))
      .filter(Boolean)
      .join(" ");
    expect(fonts).toMatch(/NotoSans-Regular/);
    expect(fonts).toMatch(/NotoSans-Bold/);
    expect(fonts).toMatch(/NotoSansGurmukhi/);
    expect(fonts).not.toMatch(/Helvetica/);
  });

  it("wraps to the width and marks cut text", async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const lines = wrapText("one two three four five six seven eight nine ten", font, 10, 60);
    expect(lines.length).toBeGreaterThan(2);
    for (const l of lines) expect(font.widthOfTextAtSize(l, 10)).toBeLessThanOrEqual(60);
    expect(wrapText("one two three four five six seven", font, 10, 60, 1)[0]).toMatch(/\.\.\.$/);
  });

  it("is one summary page without documents, plus a page per photo and a page for an unreadable file", async () => {
    expect((await PDFDocument.load(await renderLoadPacket(base))).getPageCount()).toBe(1);
    const withFiles = await renderLoadPacket({ ...base, documents: [{ title: "Bill of lading", meta: "Pickup", contentType: "image/heic", data: new Uint8Array([1]) }, { title: "POD", meta: "Delivery", contentType: "image/png", data: null }] });
    const doc = await PDFDocument.load(withFiles, { updateMetadata: false });
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getProducer()).toBe("RIO GPS");
  });

  it("moves to a second page when there are many stops", async () => {
    const many = { ...base, stops: Array.from({ length: 14 }, (_, i) => ({ kind: i ? ("delivery" as const) : ("pickup" as const), name: `Stop ${i}`, address: "1 Main St, Toronto, ON", appointment: null, number: "N-1" })) };
    expect((await PDFDocument.load(await renderLoadPacket(many))).getPageCount()).toBeGreaterThan(1);
  });
});
