import { formatMoney, formatTaxRate, invoiceDateText, lineAmountCents, type InvoiceLineWithAmount, type InvoiceStatus } from "@rio-gps/core";
import { PDFDocument, rgb, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import { packetFaces, pdfText, wrapText, type PacketFace } from "./load-packet-pdf";

/**
 * The invoice PDF a company sends its customer: the company's logo and details, invoice number
 * and dates, who it is billed to, the table of services, totals, the company's payment
 * instructions and a thank-you line. One Letter page for a normal invoice; a long one carries on
 * to more pages with the table header repeated. Pure drawing with the load packet's fonts (so
 * Polish, Punjabi or Hindi names print): the caller passes plain values, no database here.
 * It carries the company's own brand only, not RIO's.
 */
export interface InvoicePdfData {
  number: string;
  status: InvoiceStatus;
  issueDate: string;
  dueDate: string | null;
  currency: string;
  from: { name: string; address: string | null; phone: string | null; email: string | null };
  logo: { contentType: "image/png" | "image/jpeg"; data: Uint8Array } | null;
  billTo: { name: string; address: string | null; email: string | null };
  lines: InvoiceLineWithAmount[];
  subtotalCents: number;
  taxLabel: string;
  taxRateMilli: number;
  taxCents: number;
  totalCents: number;
  notes: string | null;
  paymentInstructions: string | null;
}

export const INVOICE_THANKS = "Thank you for your business. Please include the invoice number with your payment.";

const W = 612;
const H = 792;
const M = 54;
const BOTTOM = 62;
const hex = (h: string): RGB => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const C = { ink: hex("#111111"), body: hex("#1f1f1f"), muted: hex("#64748b"), line: hex("#d5dbe5"), soft: hex("#f3f5f9"), paid: hex("#15803d"), void: hex("#b91c1c") };

/** Lines as typed (addresses, payment details), each wrapped to the width. Blank lines are kept as small gaps. */
export function wrapBlock(text: string | null | undefined, font: Pick<PacketFace, "widthOfTextAtSize">, size: number, width: number, maxLines = 60): string[] {
  const out: string[] = [];
  for (const raw of (text ?? "").replace(/\r/g, "").split("\n")) {
    if (out.length >= maxLines) break;
    if (!raw.trim()) {
      if (out.length && out[out.length - 1] !== "") out.push("");
      continue;
    }
    out.push(...wrapText(raw, font, size, width, Math.max(1, maxLines - out.length)));
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

/** `trace` is told every piece of text as it is drawn (with its page, from 1): the tests read the invoice through it. */
export async function renderInvoicePdf(d: InvoicePdfData, opts: { trace?: (text: string, page: number) => void } = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Invoice ${d.number}`);
  pdf.setAuthor(d.from.name);
  pdf.setSubject(`Invoice ${d.number} for ${d.billTo.name}`);
  pdf.setProducer("RIO GPS");
  pdf.setCreator("RIO GPS");
  const { font, bold } = await packetFaces(pdf);
  let logo: PDFImage | null = null;
  if (d.logo) {
    // A logo that can't be read never stops the invoice: the company name stands in.
    logo = await (d.logo.contentType === "image/png" ? pdf.embedPng(d.logo.data) : pdf.embedJpg(d.logo.data)).catch(() => null);
  }

  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;
  const text = (s: string, x: number, yy: number, o: { f?: PacketFace; size?: number; color?: RGB; right?: boolean } = {}) => {
    const t = pdfText(s);
    const f = o.f ?? font;
    const size = o.size ?? 10;
    opts.trace?.(t, pdf.getPages().indexOf(page) + 1);
    f.draw(page, t, { x: o.right ? x - f.widthOfTextAtSize(t, size) : x, y: yy, size, color: o.color ?? C.ink });
  };
  const rule = (yy: number, color = C.line, x = M, w = W - M * 2) => page.drawRectangle({ x, y: yy, width: w, height: 0.8, color });

  // Laid out like the paper invoices carriers already send (owner's sample): logo top left,
  // INVOICE centred, the company's details, the invoice's facts, Bill To, a ruled table, then
  // totals and how to pay on the left.
  const topY = y;
  let afterTop = topY - 40;
  if (logo) {
    const scale = Math.min(170 / logo.width, 70 / logo.height, 1.5);
    const lw = logo.width * scale;
    const lh = logo.height * scale;
    page.drawImage(logo, { x: M - 6, y: topY - lh + 14, width: lw, height: lh });
    afterTop = Math.min(afterTop, topY - lh + 4);
  }
  const titleW = bold.widthOfTextAtSize("INVOICE", 20);
  text("INVOICE", (W - titleW) / 2, topY - 34, { f: bold, size: 20 });
  if (d.status !== "unpaid") {
    const label = d.status === "paid" ? "PAID" : "VOID";
    const color = d.status === "paid" ? C.paid : C.void;
    const w = bold.widthOfTextAtSize(label, 10) + 18;
    page.drawRectangle({ x: W - M - w, y: topY - 40, width: w, height: 19, borderColor: color, borderWidth: 1.2 });
    text(label, W - M - w + 9, topY - 34, { f: bold, size: 10, color });
  }

  // The company's details.
  y = afterTop - 10;
  for (const ln of wrapText(d.from.name, bold, 10.5, 320, 2)) {
    text(ln, M, y, { f: bold, size: 10.5 });
    y -= 13;
  }
  const fromLines = [...wrapBlock(d.from.address, font, 10, 320, 4).filter(Boolean), ...(d.from.phone ? wrapText(`Phone: ${d.from.phone}`, font, 10, 320, 1) : []), ...(d.from.email ? wrapText(`Email: ${d.from.email}`, font, 10, 320, 1) : [])];
  for (const ln of fromLines) {
    text(ln, M, y, { size: 10, color: C.body });
    y -= 12.5;
  }
  y -= 10;

  // The invoice's own facts: bold label, plain value, as on the sample.
  const facts: [string, string][] = [
    ["Invoice No:", d.number],
    ["Invoice Date:", invoiceDateText(d.issueDate)],
    ...(d.dueDate ? ([["Due Date:", invoiceDateText(d.dueDate)]] as [string, string][]) : [])
  ];
  for (const [label, value] of facts) {
    text(label, M, y, { f: bold, size: 10.5 });
    const lx = M + bold.widthOfTextAtSize(label, 10.5) + 4;
    text(wrapText(value, font, 10.5, W - M - lx, 1)[0] ?? "", lx, y, { size: 10.5, color: C.body });
    y -= 13.5;
  }
  y -= 10;

  // Bill to.
  text("Bill To:", M, y, { f: bold, size: 9 });
  y -= 12;
  for (const ln of [...wrapText(d.billTo.name, font, 9, 320, 2), ...wrapBlock(d.billTo.address, font, 9, 320, 5).filter(Boolean), ...(d.billTo.email ? wrapText(d.billTo.email, font, 9, 320, 1) : [])]) {
    text(ln, M, y, { size: 9, color: C.body });
    y -= 11.5;
  }
  y -= 22;

  // ---------- the table: every cell ruled, grey header ----------
  const TL = M - 8;
  const TR = W - M + 8;
  const cRef = TL + 176;
  const cDate = TL + 252;
  const cAmount = TL + 316;
  const xs = [cRef, cDate, cAmount];
  const cx = { desc: TL + 5, ref: cRef + 4, date: cDate + 4, amountRight: TR - 4 };
  const descW = cRef - TL - 9;
  const refW = cDate - cRef - 8;
  const border = hex("#3f3f46");
  const box = (top: number, h: number, fill?: RGB) => {
    if (fill) page.drawRectangle({ x: TL, y: top - h, width: TR - TL, height: h, color: fill });
    page.drawRectangle({ x: TL, y: top - h, width: TR - TL, height: h, borderColor: border, borderWidth: 0.8 });
    for (const x of xs) page.drawLine({ start: { x, y: top }, end: { x, y: top - h }, thickness: 0.8, color: border });
  };
  const tableHead = () => {
    box(y, 18, hex("#e5e7eb"));
    const by = y - 12.5;
    text("Description of Service", cx.desc, by, { size: 9.5 });
    text("Load / Trip No.", cx.ref, by, { size: 9.5 });
    text("Date", cx.date, by, { size: 9.5 });
    text("Amount", cAmount + 4, by, { size: 9.5 });
    y -= 18;
  };
  const newPage = (withTable: boolean) => {
    page = pdf.addPage([W, H]);
    y = H - M;
    text(`Invoice ${d.number}`, M, y, { f: bold, size: 10 });
    text(wrapText(d.from.name, font, 9.5, 280, 1)[0] ?? "", W - M, y, { size: 9.5, color: C.muted, right: true });
    y -= 12;
    rule(y);
    y -= 20;
    if (withTable) tableHead();
  };
  const need = (h: number, inTable = false) => {
    if (y - h < BOTTOM) newPage(inTable);
  };

  tableHead();
  for (const l of d.lines) {
    const desc = wrapText(l.description, font, 9.5, descW, 4);
    const ref = wrapText(l.reference ?? "", font, 9.5, refW, 2);
    // Only a line that isn't "one of something" shows how the amount was reached.
    const detail = l.quantity !== 1 ? `${Number(l.quantity.toFixed(3))} × ${formatMoney(l.unitCents)}` : null;
    const rows = Math.max(desc.length + (detail ? 1 : 0), ref.length, 1);
    const rowH = rows * 12 + 6;
    need(rowH + 2, true);
    box(y, rowH);
    const by = y - 12.5;
    desc.forEach((ln, i) => text(ln, cx.desc, by - i * 12, { size: 9.5 }));
    if (detail) text(detail, cx.desc, by - desc.length * 12, { size: 8.5, color: C.muted });
    ref.forEach((ln, i) => text(ln, cx.ref, by - i * 12, { size: 9.5 }));
    text(invoiceDateText(l.date), cx.date, by, { size: 9.5 });
    text(formatMoney(l.amountCents ?? lineAmountCents(l)), cx.amountRight, by, { size: 9.5, right: true });
    y -= rowH;
  }

  // ---------- totals, on the left as on the sample ----------
  y -= 18;
  need(70);
  const pair = (label: string, value: string, size = 9) => {
    text(label, M, y, { f: bold, size });
    text(value, M + bold.widthOfTextAtSize(label, size) + 4, y, { size, color: C.body });
  };
  pair("Subtotal:", formatMoney(d.subtotalCents));
  y -= 22;
  pair(d.taxRateMilli > 0 ? `${d.taxLabel} (${formatTaxRate(d.taxRateMilli)}):` : `${d.taxLabel}:`, formatMoney(d.taxCents));
  y -= 13;
  text("Total Amount Due:", M, y, { f: bold, size: 9.5 });
  text(`${formatMoney(d.totalCents)} ${d.currency}`, M + bold.widthOfTextAtSize("Total Amount Due:", 9.5) + 4, y, { f: bold, size: 9.5 });
  y -= 13;

  // ---------- payment method, notes, thanks ----------
  const block = (title: string, body: string | null, max: number) => {
    const lines = wrapBlock(body, font, 9, W - M * 2, max);
    if (!lines.length) return;
    need(16 + Math.min(lines.length, 3) * 11.5);
    text(title, M, y, { f: bold, size: 9 });
    y -= 12;
    for (const ln of lines) {
      need(12);
      if (ln) text(ln, M, y, { size: 9, color: C.body });
      y -= ln ? 11.5 : 5;
    }
    y -= 6;
  };
  block("Payment Method", d.paymentInstructions, 50);
  block("Notes", d.notes, 30);
  y -= 8;
  need(20);
  text(INVOICE_THANKS, M, y, { size: 10, color: C.body });

  // ---------- page numbers (only when there is more than one page) ----------
  const pages = pdf.getPages();
  if (pages.length > 1) {
    pages.forEach((p, i) => {
      page = p;
      text(`Invoice ${d.number} - Page ${i + 1} of ${pages.length}`, W - M, 32, { size: 8, color: C.muted, right: true });
    });
  }
  return pdf.save();
}

/** A safe file name: "Invoice-INV-0007.pdf". */
export function invoiceFileName(number: string): string {
  return `Invoice-${number.replace(/[^A-Za-z0-9_-]/g, "") || "invoice"}.pdf`;
}
