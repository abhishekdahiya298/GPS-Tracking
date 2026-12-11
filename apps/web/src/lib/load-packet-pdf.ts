// fontkit's Indic shaper (Punjabi, Hindi) was compiled with Babel's regenerator: it needs the global runtime.
import "regenerator-runtime/runtime";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import { gunzipSync } from "node:zlib";
import { NOTO_SANS_BOLD_TTF_GZ, NOTO_SANS_DEVANAGARI_TTF_GZ, NOTO_SANS_GURMUKHI_TTF_GZ, NOTO_SANS_REGULAR_TTF_GZ, PACKET_FONT_COVERAGE } from "./load-packet-fonts";
import { PACKET_LOGO_PNG } from "./load-packet-logo";

/**
 * The load packet PDF: one summary page (company, load, stops, details, paperwork checklist)
 * followed by every document on its own page. Pure drawing: the caller passes plain, already
 * formatted values, so this file knows nothing about the database.
 */
export type PacketTone = "success" | "info" | "neutral" | "danger";
export type PacketPaperStatus = "received" | "missing" | "waiting" | "not_sent";
export interface PacketData {
  /** What this PDF is: "Load packet", "Pickup paperwork", "Delivery paperwork" or "Paperwork". */
  title?: string;
  org: string;
  reference: string;
  status: { label: string; tone: PacketTone; detail?: string | null };
  /** Label / value pairs; empty values are skipped. */
  details: { label: string; value: string | null | undefined }[];
  notes?: string | null;
  stops: { kind: "pickup" | "delivery"; name: string | null; address: string; appointment: string | null; number: string | null }[];
  paperwork: { stop: string; label: string; required: boolean; status: PacketPaperStatus; files: number }[];
  /** Company documents the team chose to include (rate confirmation...). */
  companyDocuments?: { label: string; fileName: string | null; added: string }[];
  documents: { title: string; meta: string; contentType: string; data: Uint8Array | null }[];
  generatedAt: string;
}

const W = 612;
const H = 792;
const M = 40;
const hex = (h: string): RGB => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const C = {
  navy: hex("#0a2463"),
  navy2: hex("#12357f"),
  red: hex("#c8102e"),
  ink: hex("#0f172a"),
  muted: hex("#64748b"),
  line: hex("#e2e8f0"),
  soft: hex("#f5f7fb"),
  white: rgb(1, 1, 1),
  pickup: hex("#15803d"),
  delivery: hex("#b91c1c")
};
const TONE: Record<PacketTone, { fg: RGB; bg: RGB }> = {
  success: { fg: hex("#15803d"), bg: hex("#e4f4ea") },
  info: { fg: hex("#1d4ed8"), bg: hex("#e3ebfd") },
  neutral: { fg: hex("#475569"), bg: hex("#eef1f5") },
  danger: { fg: hex("#b91c1c"), bg: hex("#fbe6e6") }
};
const PAPER: Record<PacketPaperStatus, { label: string; tone: PacketTone }> = {
  received: { label: "Received", tone: "success" },
  missing: { label: "Missing", tone: "danger" },
  waiting: { label: "Not yet", tone: "info" },
  not_sent: { label: "Not sent", tone: "neutral" }
};

/*
 * Fonts (bugs-edge E-16): the packet embeds Noto Sans (Latin incl. Polish, Czech, Vietnamese; Greek;
 * Cyrillic) and Noto Sans Gurmukhi / Devanagari for Punjabi and Hindi names, subset to the letters used
 * so a packet stays small. Text is drawn in runs, each with the face that has its letters. Anything no
 * face has (Chinese, emoji) shows as "?" (letters with accents fall back to the plain letter), never vanishes.
 */
type Script = keyof typeof PACKET_FONT_COVERAGE;
const covers = (script: Script, cp: number) => PACKET_FONT_COVERAGE[script].some(([a, b]) => cp >= a && cp <= b);
/** Joiners and the dotted circle go with the letters around them. */
const JOINERS = new Set([0x200c, 0x200d, 0x25cc]);
function scriptOf(cp: number): Script | null {
  if (covers("gurmukhi", cp) && !JOINERS.has(cp) && cp !== 0x0964 && cp !== 0x0965) return "gurmukhi";
  if (covers("devanagari", cp) && !JOINERS.has(cp)) return "devanagari";
  if (covers("latin", cp)) return "latin";
  return null;
}
const drawable = (cp: number) => scriptOf(cp) !== null || JOINERS.has(cp);
/** Invisible: control characters, zero-width space / no-break, bidi controls, variation selectors (emoji). */
const invisible = (cp: number) =>
  cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || cp === 0x200b || cp === 0x200e || cp === 0x200f || cp === 0x2060 || cp === 0xfeff || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069) || (cp >= 0xfe00 && cp <= 0xfe0f);

/** Text the packet's fonts can draw: typography simplified, invisible controls removed, unknown letters "?". */
export function pdfText(s: string): string {
  const t = s
    .replace(/[→⟶]/g, "->")
    .replace(/[·•]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ");
  let out = "";
  for (const ch of t) {
    const cp = ch.codePointAt(0)!;
    if (invisible(cp)) continue;
    if (drawable(cp)) out += ch;
    else if (cp >= 0x1f3fb && cp <= 0x1f3ff) continue; // emoji skin tone: part of the emoji before it
    else {
      // "ǅ" → "Dž", "ﬁ" → "fi"; else the letter without its marks; else "?".
      const plain = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
      out += plain && [...plain].every((c) => drawable(c.codePointAt(0)!)) ? plain : "?";
    }
  }
  return out;
}

/** Splits drawable text into runs that one face draws (joiners and spaces stay with the run they are in). */
export function scriptRuns(s: string): { script: Script; text: string }[] {
  const runs: { script: Script; text: string }[] = [];
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    const own = scriptOf(cp);
    const last = runs[runs.length - 1];
    const keep = JOINERS.has(cp) || cp === 0x20 || cp === 0x0964 || cp === 0x0965 || own === null;
    if (last && (keep || own === last.script)) last.text += ch;
    else runs.push({ script: own ?? "latin", text: ch });
  }
  return runs;
}

/** A face as the layout uses it: measure and draw, picking the font per run. */
export interface PacketFace {
  widthOfTextAtSize(text: string, size: number): number;
  draw(page: PDFPage, text: string, o: { x: number; y: number; size: number; color: RGB }): void;
}

function face(fonts: Record<Script, PDFFont>): PacketFace {
  return {
    widthOfTextAtSize: (t, size) => scriptRuns(t).reduce((w, r) => w + fonts[r.script].widthOfTextAtSize(r.text, size), 0),
    draw(page, t, o) {
      let x = o.x;
      for (const r of scriptRuns(t)) {
        page.drawText(r.text, { x, y: o.y, size: o.size, font: fonts[r.script], color: o.color });
        x += fonts[r.script].widthOfTextAtSize(r.text, o.size);
      }
    }
  };
}

const fontBytes = new Map<string, Uint8Array>();
const ttf = (gz: string) => {
  let b = fontBytes.get(gz);
  if (!b) fontBytes.set(gz, (b = new Uint8Array(gunzipSync(Buffer.from(gz, "base64")))));
  return b;
};

/** Embeds the packet's fonts (subset: only the letters drawn end up in the file). */
export async function packetFaces(pdf: PDFDocument): Promise<{ font: PacketFace; bold: PacketFace }> {
  pdf.registerFontkit(fontkit);
  const embed = (gz: string) => pdf.embedFont(ttf(gz), { subset: true });
  const [regular, boldLatin, gurmukhi, devanagari] = await Promise.all([embed(NOTO_SANS_REGULAR_TTF_GZ), embed(NOTO_SANS_BOLD_TTF_GZ), embed(NOTO_SANS_GURMUKHI_TTF_GZ), embed(NOTO_SANS_DEVANAGARI_TTF_GZ)]);
  return { font: face({ latin: regular, gurmukhi, devanagari }), bold: face({ latin: boldLatin, gurmukhi, devanagari }) };
}

/** Break text into lines that fit `width` (long single words are cut). */
export function wrapText(text: string, font: Pick<PacketFace, "widthOfTextAtSize">, size: number, width: number, maxLines = 99): string[] {
  const lines: string[] = [];
  let cur = "";
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  for (let word of pdfText(text).split(" ").filter(Boolean)) {
    while (!fits(word) && word.length > 1) {
      let n = word.length - 1;
      while (n > 1 && !fits(word.slice(0, n))) n--;
      if (cur) lines.push(cur);
      lines.push(word.slice(0, n));
      cur = "";
      word = word.slice(n);
    }
    const next = cur ? `${cur} ${word}` : word;
    if (fits(next)) cur = next;
    else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1]!;
    while (last.length > 1 && !fits(`${last}...`)) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last}...`;
    return kept;
  }
  return lines;
}

function roundRect(page: PDFPage, x: number, y: number, w: number, h: number, r: number, opts: { color?: RGB; borderColor?: RGB; borderWidth?: number }) {
  // drawSvgPath draws downward from (x, y): start at the top-left corner of the box.
  const path = `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
  page.drawSvgPath(path, { x, y: y + h, ...opts });
}

export async function renderLoadPacket(d: PacketData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Load ${d.reference}${d.title && d.title !== "Load packet" ? ` - ${d.title}` : ""}`);
  pdf.setAuthor(d.org);
  pdf.setProducer("RIO GPS");
  pdf.setCreator("RIO GPS");
  const { font, bold } = await packetFaces(pdf);
  const logo: PDFImage = await pdf.embedPng(Buffer.from(PACKET_LOGO_PNG, "base64"));
  /** Pages we lay out ourselves (they get the footer); copied PDF pages keep their own layout. */
  const own: PDFPage[] = [];

  const text = (page: PDFPage, s: string, x: number, y: number, o: { f?: PacketFace; size?: number; color?: RGB; right?: boolean } = {}) => {
    const t = pdfText(s);
    const f = o.f ?? font;
    const size = o.size ?? 10;
    f.draw(page, t, { x: o.right ? x - f.widthOfTextAtSize(t, size) : x, y, size, color: o.color ?? C.ink });
  };
  const pill = (page: PDFPage, label: string, x: number, y: number, tone: PacketTone, right = false) => {
    const size = 8.5;
    const w = bold.widthOfTextAtSize(pdfText(label), size) + 16;
    const left = right ? x - w : x;
    roundRect(page, left, y - 5, w, 17, 8.5, { color: TONE[tone].bg });
    text(page, label, left + 8, y, { f: bold, size, color: TONE[tone].fg });
    return w;
  };

  // ---------- page 1: the summary ----------
  let page = pdf.addPage([W, H]);
  own.push(page);
  let y = 0;
  const header = (first: boolean) => {
    const bandH = first ? 92 : 44;
    page.drawRectangle({ x: 0, y: H - bandH, width: W, height: bandH, color: C.navy });
    page.drawRectangle({ x: 0, y: H - bandH - 3, width: W, height: 3, color: C.red });
    if (first) {
      text(page, (d.title ?? "Load packet").toUpperCase(), M, H - 34, { f: bold, size: 8, color: hex("#a9b8dc") });
      const name = wrapText(d.org, bold, 18, W - M * 2 - 200, 1)[0] ?? "";
      text(page, name, M, H - 58, { f: bold, size: 18, color: C.white });
      text(page, "LOAD", W - M, H - 34, { f: bold, size: 8, color: hex("#a9b8dc"), right: true });
      const ref = wrapText(d.reference, bold, 20, 190, 1)[0] ?? "";
      text(page, ref, W - M, H - 58, { f: bold, size: 20, color: C.white, right: true });
    } else {
      text(page, d.org, M, H - 28, { f: bold, size: 11, color: C.white });
      text(page, `Load ${d.reference}`, W - M, H - 28, { f: bold, size: 11, color: C.white, right: true });
    }
    y = H - bandH - 3 - 26;
  };
  const need = (h: number) => {
    if (y - h < 64) {
      page = pdf.addPage([W, H]);
      own.push(page);
      header(false);
    }
  };
  const section = (title: string) => {
    need(40);
    text(page, title.toUpperCase(), M, y, { f: bold, size: 8.5, color: C.navy2 });
    page.drawRectangle({ x: M, y: y - 6, width: W - M * 2, height: 0.8, color: C.line });
    y -= 22;
  };

  header(true);
  pill(page, d.status.label, M, y, d.status.tone);
  if (d.status.detail) text(page, d.status.detail, W - M, y, { size: 9.5, color: C.muted, right: true });
  y -= 30;

  // Stops: one row each, in order.
  section(d.stops.length > 2 ? `Stops (${d.stops.length})` : "Pickup and delivery");
  const counts = { pickup: 0, delivery: 0 };
  const totals = { pickup: d.stops.filter((s) => s.kind === "pickup").length, delivery: d.stops.filter((s) => s.kind === "delivery").length };
  const leftW = 330;
  for (const s of d.stops) {
    counts[s.kind]++;
    const color = s.kind === "pickup" ? C.pickup : C.delivery;
    const addr = wrapText(s.address, font, 9.5, leftW - 34, 2);
    const rowH = Math.max(16 + (s.name ? 14 : 0) + addr.length * 12 + 10, s.number ? 70 : 42);
    need(rowH + 6);
    const top = y + 8;
    roundRect(page, M, top - rowH, W - M * 2, rowH, 6, { color: C.soft });
    page.drawRectangle({ x: M, y: top - rowH + 6, width: 3, height: rowH - 12, color });
    page.drawCircle({ x: M + 20, y: top - 17, size: 8, color });
    text(page, s.kind === "pickup" ? "P" : "D", M + 20 - bold.widthOfTextAtSize(s.kind === "pickup" ? "P" : "D", 8.5) / 2, top - 20, { f: bold, size: 8.5, color: C.white });
    let ty = top - 19;
    text(page, `${s.kind === "pickup" ? "PICKUP" : "DELIVERY"}${totals[s.kind] > 1 ? ` ${counts[s.kind]}` : ""}`, M + 36, ty, { f: bold, size: 7.5, color });
    ty -= 14;
    if (s.name) {
      text(page, wrapText(s.name, bold, 11, leftW - 34, 1)[0] ?? "", M + 36, ty, { f: bold, size: 11 });
      ty -= 13;
    }
    for (const a of addr) {
      text(page, a, M + 36, ty, { size: 9.5, color: C.muted });
      ty -= 12;
    }
    // Right side: appointment and the stop's number.
    const rx = M + leftW + 20;
    let ry = top - 19;
    const pair = (label: string, value: string) => {
      text(page, label.toUpperCase(), rx, ry, { f: bold, size: 7, color: C.muted });
      text(page, wrapText(value, bold, 9.5, W - M - rx - 10, 1)[0] ?? "", rx, ry - 12, { f: bold, size: 9.5 });
      ry -= 28;
    };
    pair("Appointment", s.appointment ?? "Not set");
    if (s.number) pair(s.kind === "pickup" ? "Pickup #" : "Delivery #", s.number);
    y = top - rowH - 14;
  }
  y -= 14;

  // Details: a three-column grid of label over value.
  const details = d.details.filter((x) => x.value && x.value.trim());
  if (details.length || d.notes) {
    section("Load details");
    const colW = (W - M * 2) / 3;
    for (let i = 0; i < details.length; i += 3) {
      need(34);
      details.slice(i, i + 3).forEach((x, j) => {
        text(page, x.label.toUpperCase(), M + j * colW, y, { f: bold, size: 7, color: C.muted });
        text(page, wrapText(x.value!, bold, 10.5, colW - 14, 1)[0] ?? "", M + j * colW, y - 14, { f: bold, size: 10.5 });
      });
      y -= 36;
    }
    if (d.notes?.trim()) {
      const lines = wrapText(d.notes, font, 9.5, W - M * 2, 4);
      need(16 + lines.length * 12);
      text(page, "NOTES", M, y, { f: bold, size: 7, color: C.muted });
      y -= 13;
      for (const ln of lines) {
        text(page, ln, M, y, { size: 9.5 });
        y -= 12;
      }
      y -= 8;
    }
    y -= 6;
  }

  // Paperwork checklist.
  if (d.paperwork.length) {
    section("Paperwork");
    const cols = [M + 10, M + 110, M + 330, M + 420];
    need(24);
    roundRect(page, M, y - 7, W - M * 2, 20, 4, { color: C.soft });
    ["Stop", "Document", "Needed", "Status"].forEach((h, i) => text(page, h.toUpperCase(), cols[i]!, y, { f: bold, size: 7, color: C.muted }));
    y -= 24;
    for (const p of d.paperwork) {
      need(24);
      text(page, p.stop, cols[0]!, y, { size: 9.5, color: C.muted });
      text(page, wrapText(p.label, bold, 9.5, 210, 1)[0] ?? "", cols[1]!, y, { f: bold, size: 9.5 });
      text(page, p.required ? "Required" : "Optional", cols[2]!, y, { size: 9.5, color: C.muted });
      const st = PAPER[p.status];
      pill(page, p.status === "received" ? `${st.label} - ${p.files} file${p.files === 1 ? "" : "s"}` : st.label, cols[3]!, y, st.tone);
      page.drawRectangle({ x: M, y: y - 9, width: W - M * 2, height: 0.6, color: C.line });
      y -= 23;
    }
    const got = d.documents.length;
    y -= 2;
    need(16);
    text(page, got ? `${got} document${got === 1 ? "" : "s"} attached on the following page${got === 1 ? "" : "s"}.` : "No documents have been sent for this load yet.", M, y, { size: 9, color: C.muted });
  }

  // Company documents included in this packet.
  if (d.companyDocuments?.length) {
    y -= 18;
    section("Company documents");
    for (const c of d.companyDocuments) {
      need(22);
      text(page, wrapText(c.label, bold, 9.5, 200, 1)[0] ?? "", M + 10, y, { f: bold, size: 9.5 });
      text(page, wrapText(c.fileName ?? "", font, 9, 190, 1)[0] ?? "", M + 220, y, { size: 9, color: C.muted });
      text(page, `Added ${c.added}`, W - M - 10, y, { size: 9, color: C.muted, right: true });
      page.drawRectangle({ x: M, y: y - 9, width: W - M * 2, height: 0.6, color: C.line });
      y -= 22;
    }
  }

  // ---------- each document on its own page(s) ----------
  for (const doc of d.documents) {
    const cap = `${doc.title} - ${doc.meta}`;
    try {
      if (!doc.data) throw new Error("no file");
      if (doc.contentType === "application/pdf") {
        const src = await PDFDocument.load(doc.data, { ignoreEncryption: true });
        const pages = await pdf.copyPages(src, src.getPageIndices().slice(0, 20));
        pages.forEach((p, i) => {
          pdf.addPage(p);
          if (i === 0) text(p, `${cap} - Load ${d.reference} - RIO GPS`, 24, 12, { size: 7.5, color: C.muted });
        });
        continue;
      }
      const p = pdf.addPage([W, H]);
      own.push(p);
      p.drawRectangle({ x: 0, y: H - 56, width: W, height: 56, color: C.soft });
      p.drawRectangle({ x: 0, y: H - 56, width: 4, height: 56, color: C.navy });
      text(p, wrapText(doc.title, bold, 12, W - M * 2 - 150, 1)[0] ?? "", M, H - 26, { f: bold, size: 12 });
      text(p, wrapText(doc.meta, font, 9, W - M * 2, 1)[0] ?? "", M, H - 42, { size: 9, color: C.muted });
      text(p, `Load ${d.reference}`, W - M, H - 26, { f: bold, size: 10, color: C.navy2, right: true });
      if (doc.contentType === "image/jpeg" || doc.contentType === "image/png") {
        const img = doc.contentType === "image/jpeg" ? await pdf.embedJpg(doc.data) : await pdf.embedPng(doc.data);
        const boxH = H - 56 - 64 - 24;
        const scale = Math.min((W - M * 2) / img.width, boxH / img.height, 1);
        p.drawImage(img, { x: (W - img.width * scale) / 2, y: 64 + 12 + (boxH - img.height * scale) / 2, width: img.width * scale, height: img.height * scale });
      } else {
        text(p, `This ${doc.contentType.split("/")[1]?.toUpperCase() ?? "file"} photo can't be shown in a PDF. Open it on the load in RIO GPS.`, M, H - 90, { size: 10, color: C.muted });
      }
    } catch {
      const p = pdf.addPage([W, H]);
      own.push(p);
      text(p, doc.title, M, H - 60, { f: bold, size: 12 });
      text(p, "This file could not be added. Open it on the load in RIO GPS.", M, H - 80, { size: 10, color: C.muted });
    }
  }

  // ---------- footer: small RIO GPS mark on the pages we drew ----------
  const total = pdf.getPageCount();
  const all = pdf.getPages();
  for (const p of own) {
    const n = all.indexOf(p) + 1;
    p.drawRectangle({ x: M, y: 46, width: W - M * 2, height: 0.8, color: C.line });
    const lh = 20;
    const lw = (logo.width / logo.height) * lh;
    p.drawImage(logo, { x: M, y: 20, width: lw, height: lh });
    text(p, "Generated by RIO GPS", M + lw + 8, 31, { f: bold, size: 7.5, color: C.navy2 });
    text(p, `riogps.com - ${d.generatedAt}`, M + lw + 8, 21, { size: 7, color: C.muted });
    text(p, `Page ${n} of ${total}`, W - M, 26, { size: 8, color: C.muted, right: true });
  }
  return pdf.save();
}
