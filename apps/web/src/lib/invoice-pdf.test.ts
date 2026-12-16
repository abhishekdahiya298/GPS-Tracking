import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { PACKET_LOGO_PNG } from "./load-packet-logo";
import { invoiceFileName, INVOICE_THANKS, renderInvoicePdf, wrapBlock, type InvoicePdfData } from "./invoice-pdf";

const base: InvoicePdfData = {
  number: "DEMO-0007",
  status: "unpaid",
  issueDate: "2026-12-16",
  dueDate: "2027-01-15",
  currency: "USD",
  from: { name: "Demo Freight Lines Inc.", address: "100 Example Road\nSpringfield, ON N0N 0N0", phone: "555-0100", email: "billing@demo-freight.example" },
  logo: null,
  billTo: { name: "Sample Logistics Ltd.", address: "PO Box 1\nExampleville, OH 00000", email: "ap@sample-logistics.example" },
  lines: [{ description: "Freight: Hamilton, ON → Ottawa, ON", reference: "PO-1042", date: "2026-12-10", quantity: 1, unitCents: 800_000, amountCents: 800_000 }],
  subtotalCents: 800_000,
  taxLabel: "Tax",
  taxRateMilli: 0,
  taxCents: 0,
  totalCents: 800_000,
  notes: null,
  paymentInstructions: "E-transfer: pay@demo-freight.example\nBank: Example Bank, account 000-000 (demo)"
};

async function render(d: InvoicePdfData) {
  const drawn: { text: string; page: number }[] = [];
  const bytes = await renderInvoicePdf(d, { trace: (text, page) => drawn.push({ text, page }) });
  const doc = await PDFDocument.load(bytes);
  return { bytes, doc, drawn, all: drawn.map((x) => x.text).join("\n") };
}

// Font embedding is slow on a busy CI machine: every test here gets 30 s.
describe("invoice PDF", () => {
  it("is a valid one-page Letter PDF with everything a customer needs to pay", async () => {
    const { bytes, doc, all } = await render(base);
    expect(Buffer.from(bytes.subarray(0, 5)).toString("ascii")).toBe("%PDF-");
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    expect(doc.getTitle()).toBe("Invoice DEMO-0007");
    expect(doc.getAuthor()).toBe("Demo Freight Lines Inc.");
    for (const s of [
      "INVOICE",
      "DEMO-0007",
      "Demo Freight Lines Inc.",
      "100 Example Road",
      "Phone: 555-0100",
      "Email: billing@demo-freight.example",
      "Invoice date",
      "12/16/2026",
      "Due date",
      "01/15/2027",
      "BILL TO",
      "Sample Logistics Ltd.",
      "Exampleville, OH 00000",
      "DESCRIPTION OF SERVICE",
      "LOAD / TRIP NO.",
      "Freight: Hamilton, ON -> Ottawa, ON",
      "PO-1042",
      "12/10/2026",
      "Subtotal",
      "$8,000.00",
      "Total amount due",
      "$8,000.00 USD",
      "PAYMENT INSTRUCTIONS",
      "E-transfer: pay@demo-freight.example",
      INVOICE_THANKS
    ])
      expect(all).toContain(s);
    // An unpaid invoice has no stamp, and nothing of RIO's is printed on a customer's invoice.
    expect(all).not.toMatch(/PAID|VOID|RIO GPS/);
    expect(bytes.byteLength).toBeLessThan(150_000);
  }, 30_000);

  it("prints tax with its rate, quantities, notes and a PAID stamp", async () => {
    const { all } = await render({
      ...base,
      status: "paid",
      currency: "CAD",
      lines: [{ description: "Detention", reference: null, date: null, quantity: 2.5, unitCents: 10_000, amountCents: 25_000 }],
      subtotalCents: 25_000,
      taxLabel: "HST",
      taxRateMilli: 13_000,
      taxCents: 3_250,
      totalCents: 28_250,
      notes: "Net 30. Late fee applies."
    });
    expect(all).toContain("PAID");
    expect(all).toContain("2.5 × $100.00");
    expect(all).toContain("HST (13%)");
    expect(all).toContain("$32.50");
    expect(all).toContain("$282.50 CAD");
    expect(all).toContain("Net 30. Late fee applies.");
  }, 30_000);

  it("embeds the company logo and survives a broken one", async () => {
    const withLogo = await render({ ...base, logo: { contentType: "image/png", data: new Uint8Array(Buffer.from(PACKET_LOGO_PNG, "base64")) } });
    expect(withLogo.bytes.byteLength).toBeGreaterThan((await render(base)).bytes.byteLength + 5_000);
    const broken = await render({ ...base, logo: { contentType: "image/png", data: new Uint8Array([1, 2, 3]) } });
    expect(broken.doc.getPageCount()).toBe(1);
    expect(broken.all).toContain("Demo Freight Lines Inc.");
  }, 30_000);

  it("carries a long invoice onto more pages, table header repeated and pages numbered", async () => {
    const lines = Array.from({ length: 40 }, (_, i) => ({ description: `Freight run ${i + 1}: a long description of the service that needs wrapping over more than one line of the table`, reference: `PO-${1000 + i}`, date: "2026-12-10", quantity: 1, unitCents: 10_000, amountCents: 10_000 }));
    const { doc, drawn, all } = await render({ ...base, lines, subtotalCents: 400_000, totalCents: 400_000 });
    expect(doc.getPageCount()).toBeGreaterThan(1);
    // Every page that holds lines starts with the table header.
    const linePages = new Set(drawn.filter((x) => /^PO-\d+$/.test(x.text)).map((x) => x.page));
    expect(linePages.size).toBeGreaterThan(1);
    expect(new Set(drawn.filter((x) => x.text === "DESCRIPTION OF SERVICE").map((x) => x.page))).toEqual(linePages);
    expect(all).toContain("PO-1039");
    expect(all).toContain(`Page ${doc.getPageCount()} of ${doc.getPageCount()}`);
    // The totals come after the last line, the thank-you line closes the last page.
    expect(drawn.find((x) => x.text === "Total amount due")!.page).toBeGreaterThanOrEqual(Math.max(...linePages));
    expect(drawn.find((x) => x.text === INVOICE_THANKS)!.page).toBe(doc.getPageCount());
  }, 30_000);

  it("handles very long text, other scripts and empty optional parts", async () => {
    const { doc, all } = await render({
      ...base,
      from: { name: "ਹਰਜੀਤ ਟਰਾਂਸਪੋਰਟ " + "X".repeat(100), address: null, phone: null, email: null },
      billTo: { name: "Łukasz Wiśniewski Spedycja " + "Y".repeat(100), address: "A".repeat(400), email: null },
      dueDate: null,
      paymentInstructions: null,
      notes: "word ".repeat(200)
    });
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(all).toContain("ਹਰਜੀਤ");
    expect(all).toContain("Łukasz");
    expect(all).not.toContain("Due date");
    expect(all).not.toContain("PAYMENT INSTRUCTIONS");
  }, 30_000);

  it("keeps typed line breaks and names the file safely", async () => {
    const font = { widthOfTextAtSize: (t: string, size: number) => t.length * size * 0.5 };
    expect(wrapBlock("Line one\n\n\nLine two\r\n", font, 10, 500)).toEqual(["Line one", "", "Line two"]);
    expect(wrapBlock(null, font, 10, 500)).toEqual([]);
    expect(invoiceFileName("INV-0007")).toBe("Invoice-INV-0007.pdf");
    expect(invoiceFileName('../a"b\r\n')).toBe("Invoice-ab.pdf");
  }, 30_000);
});
