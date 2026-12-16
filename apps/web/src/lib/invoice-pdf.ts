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
const C = { ink: hex("#0f172a"), body: hex("#334155"), muted: hex("#64748b"), line: hex("#d5dbe5"), soft: hex("#f3f5f9"), paid: hex("#15803d"), void: hex("#b91c1c") };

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

  // ---------- top: logo (or the company name) on the left, INVOICE on the right ----------
  const topY = y;
  let leftBottom = topY;
  if (logo) {
    const scale = Math.min(190 / logo.width, 64 / logo.height, 1.5);
    const lw = logo.width * scale;
    const lh = logo.height * scale;
    page.drawImage(logo, { x: M, y: topY - lh, width: lw, height: lh });
    leftBottom = topY - lh - 14;
  }
  text("INVOICE", W - M, topY - 22, { f: bold, size: 26, right: true });
  text(wrapText(d.number, font, 11, 220, 1)[0] ?? "", W - M, topY - 40, { size: 11, color: C.muted, right: true });
  if (d.status !== "unpaid") {
    const label = d.status === "paid" ? "PAID" : "VOID";
    const color = d.status === "paid" ? C.paid : C.void;
    const w = bold.widthOfTextAtSize(label, 10) + 18;
    page.drawRectangle({ x: W - M - w, y: topY - 66, width: w, height: 19, borderColor: color, borderWidth: 1.2 });
    text(label, W - M - w + 9, topY - 60, { f: bold, size: 10, color });
  }

  // The company's details.
  y = leftBottom;
  const nameLines = wrapText(d.from.name, bold, 12.5, 300, 2);
  for (const ln of nameLines) {
    y -= 13;
    text(ln, M, y, { f: bold, size: 12.5 });
    y -= 3;
  }
  const fromLines = [...wrapBlock(d.from.address, font, 9.5, 280, 4).filter(Boolean), ...(d.from.phone ? wrapText(`Phone: ${d.from.phone}`, font, 9.5, 280, 1) : []), ...(d.from.email ? wrapText(`Email: ${d.from.email}`, font, 9.5, 280, 1) : [])];
  for (const ln of fromLines) {
    y -= 12.5;
    text(ln, M, y, { size: 9.5, color: C.body });
  }
  y = Math.min(y, topY - 78) - 20;
  rule(y);
  y -= 24;

  // ---------- bill to (left) and the invoice's own facts (right) ----------
  const blockTop = y;
  text("BILL TO", M, y, { f: bold, size: 8, color: C.muted });
  y -= 15;
  for (const ln of wrapText(d.billTo.name, bold, 11, 280, 2)) {
    text(ln, M, y, { f: bold, size: 11 });
    y -= 14;
  }
  for (const ln of [...wrapBlock(d.billTo.address, font, 9.5, 280, 5).filter(Boolean), ...(d.billTo.email ? wrapText(d.billTo.email, font, 9.5, 280, 1) : [])]) {
    text(ln, M, y, { size: 9.5, color: C.body });
    y -= 12.5;
  }
  const facts: [string, string][] = [
    ["Invoice no.", d.number],
    ["Invoice date", invoiceDateText(d.issueDate)],
    ...(d.dueDate ? ([["Due date", invoiceDateText(d.dueDate)]] as [string, string][]) : [])
  ];
  let fy = blockTop;
  for (const [label, value] of facts) {
    text(label, W - M - 200, fy, { size: 9.5, color: C.muted });
    text(wrapText(value, bold, 10, 120, 1)[0] ?? "", W - M, fy, { f: bold, size: 10, right: true });
    fy -= 17;
  }
  y = Math.min(y, fy) - 16;

  // ---------- the table ----------
  const col = { desc: M + 8, ref: M + 262, date: M + 366, amountRight: W - M - 8 };
  const descW = col.ref - col.desc - 12;
  const refW = col.date - col.ref - 10;
  const tableHead = () => {
    page.drawRectangle({ x: M, y: y - 8, width: W - M * 2, height: 23, color: C.soft });
    text("DESCRIPTION OF SERVICE", col.desc, y, { f: bold, size: 7.5, color: C.muted });
    text("LOAD / TRIP NO.", col.ref, y, { f: bold, size: 7.5, color: C.muted });
    text("DATE", col.date, y, { f: bold, size: 7.5, color: C.muted });
    text("AMOUNT", col.amountRight, y, { f: bold, size: 7.5, color: C.muted, right: true });
    y -= 26;
  };
  const newPage = (withTable: boolean) => {
    page = pdf.addPage([W, H]);
    y = H - M;
    text(`Invoice ${d.number}`, M, y, { f: bold, size: 10 });
    text(wrapText(d.from.name, font, 9.5, 280, 1)[0] ?? "", W - M, y, { size: 9.5, color: C.muted, right: true });
    y -= 12;
    rule(y);
    y -= 26;
    if (withTable) tableHead();
  };
  const need = (h: number, inTable = false) => {
    if (y - h < BOTTOM) newPage(inTable);
  };

  tableHead();
  for (const l of d.lines) {
    const desc = wrapText(l.description, font, 10, descW, 4);
    const ref = wrapText(l.reference ?? "", font, 10, refW, 2);
    // Only a line that isn't "one of something" shows how the amount was reached.
    const detail = l.quantity !== 1 ? `${Number(l.quantity.toFixed(3))} × ${formatMoney(l.unitCents)}` : null;
    const rows = Math.max(desc.length + (detail ? 1 : 0), ref.length, 1);
    const rowH = rows * 13 + 9;
    need(rowH + 2, true);
    desc.forEach((ln, i) => text(ln, col.desc, y - i * 13, { size: 10 }));
    if (detail) text(detail, col.desc, y - desc.length * 13, { size: 9, color: C.muted });
    ref.forEach((ln, i) => text(ln, col.ref, y - i * 13, { size: 10, color: C.body }));
    text(invoiceDateText(l.date), col.date, y, { size: 10, color: C.body });
    text(formatMoney(l.amountCents ?? lineAmountCents(l)), col.amountRight, y, { size: 10, right: true });
    y -= rowH;
    rule(y + 9);
    y -= 4;
  }

  // ---------- totals ----------
  y -= 6;
  need(78);
  const totalRow = (label: string, value: string, strong = false) => {
    text(label, W - M - 210, y, strong ? { f: bold, size: 11.5 } : { size: 10, color: C.body });
    text(value, col.amountRight, y, strong ? { f: bold, size: 11.5, right: true } : { size: 10, right: true });
    y -= strong ? 20 : 17;
  };
  totalRow("Subtotal", formatMoney(d.subtotalCents));
  totalRow(d.taxRateMilli > 0 ? `${d.taxLabel} (${formatTaxRate(d.taxRateMilli)})` : d.taxLabel, formatMoney(d.taxCents));
  page.drawRectangle({ x: W - M - 218, y: y + 3, width: 218, height: 24, color: C.soft });
  y -= 5;
  totalRow("Total amount due", `${formatMoney(d.totalCents)} ${d.currency}`, true);
  y -= 12;

  // ---------- notes, payment instructions, thanks ----------
  const block = (title: string, body: string | null, max: number) => {
    const lines = wrapBlock(body, font, 9.5, W - M * 2, max);
    if (!lines.length) return;
    need(30 + Math.min(lines.length, 3) * 12.5);
    text(title, M, y, { f: bold, size: 8, color: C.muted });
    y -= 15;
    for (const ln of lines) {
      need(13);
      if (ln) text(ln, M, y, { size: 9.5, color: C.body });
      y -= ln ? 12.5 : 6;
    }
    y -= 14;
  };
  block("NOTES", d.notes, 30);
  block("PAYMENT INSTRUCTIONS", d.paymentInstructions, 50);
  need(24);
  rule(y + 6);
  y -= 12;
  text(INVOICE_THANKS, M, y, { size: 9.5, color: C.body });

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
