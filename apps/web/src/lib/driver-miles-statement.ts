import { milesValue } from "@rio-gps/core";
import { csvFile, csvTime } from "@rio-gps/core/csv";
import { getDb, schema } from "@rio-gps/db";
import { eq } from "drizzle-orm";
import type { DriverStatement } from "./driver-miles-changes";

/**
 * One driver's miles statement as a file: a PDF to print or send the driver, and a spreadsheet.
 * Every leg shows the map distance and the miles that count; an office change shows its reason.
 * Totals are the sum of the rounded legs (statementTotals), so the page adds up.
 */

const dayText = (iso: string, tz: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric" });

function legWhat(l: DriverStatement["miles"]["legs"][number]): string {
  return l.kind === "loaded" ? `Load ${l.reference}` : `Empty: ${l.fromReference ?? "-"} delivery to ${l.reference} pickup`;
}

function legNote(l: DriverStatement["miles"]["legs"][number]): string {
  if (!l.change) return "";
  const head = l.change.action === "remove" ? "Removed by office" : "Changed by office";
  return `${head}: ${l.change.reason}`;
}

export function driverStatementCsv(s: DriverStatement, tz: string): string {
  const u = s.unitSystem === "imperial" ? "mi" : "km";
  const v = (m: number) => milesValue(m, s.unitSystem);
  const rows: (string | number)[][] = s.miles.legs.map((l) => [csvTime(l.at, tz), l.kind === "loaded" ? "Loaded" : "Empty", legWhat(l), l.fromAddress ?? l.from ?? "", l.toAddress ?? l.to ?? "", l.kind === "loaded" ? (l.stops ?? 0) : "", (l.estimated ? "about " : "") + v(l.mapMeters), l.removed ? 0 : v(l.meters), legNote(l)]);
  rows.push([], ["Totals", "", `${s.totals.loads} loads`, "", s.totals.total, `Loaded ${s.totals.loaded} ${u} · Empty ${s.totals.empty} ${u}`]);
  if (s.closedPeriod) rows.push(["Closed", csvTime(s.closedPeriod.closedAt, tz), s.closedPeriod.closedBy ?? "", "", "", s.closedPeriod.note ?? ""]);
  return csvFile(["Date", "Kind", "Trip", "From", "To", "Stops between", `Map ${u}`, `Counted ${u}`, "Office note"], rows);
}

export async function driverStatementPdf(s: DriverStatement, organizationId: string, tz: string): Promise<Uint8Array> {
  const { PDFDocument, rgb } = await import("pdf-lib");
  const { packetFaces, pdfText, wrapText } = await import("./load-packet-pdf");
  const [org] = await getDb().select({ name: schema.organizations.name }).from(schema.organizations).where(eq(schema.organizations.id, organizationId));
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Miles · ${s.driver.name}`);
  pdf.setProducer("RIO GPS");
  const { font, bold } = await packetFaces(pdf);
  const u = s.unitSystem === "imperial" ? "mi" : "km";
  const v = (m: number) => milesValue(m, s.unitSystem).toLocaleString("en-US");
  const ink = rgb(0.06, 0.1, 0.2);
  const soft = rgb(0.4, 0.45, 0.55);
  const green = rgb(0.06, 0.36, 0.17);
  const amber = rgb(0.56, 0.24, 0.02);
  const W = 612;
  const H = 792;
  const M = 40;
  let page = pdf.addPage([W, H]);
  let y = H - 56;
  const put = (t: string, x: number, size: number, f = font, color = ink, right = false) => {
    const str = pdfText(t);
    f.draw(page, str, { x: right ? x - f.widthOfTextAtSize(str, size) : x, y, size, color });
  };
  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = H - 50;
  };
  put("Driver miles statement", M, 18, bold);
  put(org?.name ?? "", W - M, 10, font, soft, true);
  y -= 22;
  put(s.driver.name, M, 13, bold);
  y -= 15;
  put(`${dayText(s.from, tz)} - ${dayText(new Date(Date.parse(s.to) - 1).toISOString(), tz)}${s.driver.vehicleName ? ` · ${s.driver.vehicleName}` : ""}`, M, 10, font, soft);
  y -= 14;
  if (s.closedPeriod) {
    put(`Closed ${dayText(s.closedPeriod.closedAt, tz)}${s.closedPeriod.closedBy ? ` by ${s.closedPeriod.closedBy}` : ""}${s.closedPeriod.note ? ` · ${s.closedPeriod.note}` : ""}`, M, 10, bold, green);
    y -= 14;
  }
  y -= 8;
  // Totals band.
  const boxes: [string, string][] = [
    ["Loaded", `${s.totals.loaded.toLocaleString("en-US")} ${u}`],
    ["Empty", `${s.totals.empty.toLocaleString("en-US")} ${u}`],
    ["Total", `${s.totals.total.toLocaleString("en-US")} ${u}`],
    ["Loads", String(s.totals.loads)]
  ];
  const bw = (W - 2 * M - 30) / 4;
  boxes.forEach(([label, value], i) => {
    const x = M + i * (bw + 10);
    page.drawRectangle({ x, y: y - 40, width: bw, height: 46, color: rgb(0.95, 0.96, 0.98), borderColor: rgb(0.86, 0.88, 0.92), borderWidth: 0.6 });
    font.draw(page, pdfText(label.toUpperCase()), { x: x + 10, y: y - 6, size: 8, color: soft });
    bold.draw(page, pdfText(value), { x: x + 10, y: y - 28, size: 15, color: ink });
  });
  y -= 64;
  // Legs.
  const cols = { date: M, what: M + 70, map: M + 380, counted: W - M };
  const head = () => {
    put("Date", cols.date, 8, bold, soft);
    put("Trip", cols.what, 8, bold, soft);
    put(`Map ${u}`, cols.map, 8, bold, soft, true);
    put(`Counted ${u}`, cols.counted, 8, bold, soft, true);
    page.drawLine({ start: { x: M, y: y - 5 }, end: { x: W - M, y: y - 5 }, thickness: 0.5, color: soft });
    y -= 18;
  };
  head();
  for (const l of s.miles.legs) {
    const note = legNote(l);
    const lines = note ? wrapText(note, font, 8.5, cols.map - cols.what - 20, 4) : [];
    const where = l.from || l.to ? `${l.from ?? "-"} to ${l.to ?? "-"}${l.kind === "loaded" && (l.stops ?? 0) > 0 ? ` (${l.stops} ${l.stops === 1 ? "stop" : "stops"} between)` : ""}` : null;
    const placeLines = where ? wrapText(where, font, 8.5, cols.map - cols.what - 20, 2) : [];
    if (y - 14 - (lines.length + placeLines.length) * 11 < 60) {
      newPage();
      head();
    }
    put(dayText(l.at, tz).replace(/, \d{4}$/, ""), cols.date, 9.5);
    put(legWhat(l), cols.what, 9.5, l.kind === "loaded" ? bold : font, l.removed ? soft : ink);
    put(`${l.estimated ? "about " : ""}${v(l.mapMeters)}`, cols.map, 9.5, font, soft, true);
    put(l.removed ? "0" : v(l.meters), cols.counted, 9.5, bold, l.change ? amber : ink, true);
    y -= 12;
    for (const ln of placeLines) {
      put(ln, cols.what, 8.5, font, soft);
      y -= 11;
    }
    for (const ln of lines) {
      put(ln, cols.what, 8.5, font, amber);
      y -= 11;
    }
    y -= 3;
  }
  page.drawLine({ start: { x: M, y: y + 6 }, end: { x: W - M, y: y + 6 }, thickness: 0.5, color: soft });
  y -= 8;
  put("Total", cols.what, 10, bold);
  put(`${s.totals.total.toLocaleString("en-US")} ${u}`, cols.counted, 10, bold, ink, true);
  y -= 26;
  const foot = "Map distance from pickup to delivery through every stop (loaded) and from one delivery to the next pickup (empty). \"about\" = straight-line estimate. Office changes show their reason.";
  for (const ln of wrapText(foot, font, 8, W - 2 * M, 4)) {
    if (y < 40) newPage();
    put(ln, M, 8, font, soft);
    y -= 10;
  }
  return pdf.save();
}
