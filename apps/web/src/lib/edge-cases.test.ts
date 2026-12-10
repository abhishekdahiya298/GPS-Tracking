/**
 * Edge cases found by exploratory testing (tests/edge-cases/bugs-edge.md) that need no server:
 * exports and the packet PDF's text. Known bugs are `it.fails(..., "bugs-edge.md#E-xx")`.
 */
import { describe, expect, it } from "vitest";
import { loadsCsv } from "./load-csv";
import { pdfText } from "./load-packet-pdf";
import type { LoadSummaryDto } from "./loads";

const load = (o: Partial<LoadSummaryDto> & { pickupAt?: string | null; deliveryAt?: string | null }): LoadSummaryDto =>
  ({
    reference: "PO-1",
    customerName: null,
    status: "tracking",
    driverName: null,
    trackingMode: "phone",
    vehicle: null,
    pickup: { address: "Los Angeles CA", appointmentAt: o.pickupAt ?? null },
    delivery: { address: "Newark NJ", appointmentAt: o.deliveryAt ?? null },
    eta: null,
    paperwork: null,
    ...o
  }) as unknown as LoadSummaryDto;

const rows = (csv: string) => csv.trim().split("\r\n").map((l) => l.split(","));

describe("Loads CSV", () => {
  it("quotes commas, quotes and line breaks, and defuses formulas", () => {
    const csv = loadsCsv([load({ reference: "PO-7", customerName: 'Smith, "Big" Freight\nLtd', driverName: "=HYPERLINK(\"http://x\")" })], "America/Los_Angeles");
    expect(csv).toContain('"Smith, ""Big"" Freight\nLtd"');
    expect(csv).toContain("'=HYPERLINK");
  });

  it("empty fields stay empty (no 'null')", () => {
    expect(loadsCsv([load({})], "America/Toronto")).not.toMatch(/null|undefined/);
  });

  it.fails("starts with a UTF-8 byte order mark so Excel shows accents and other scripts (bugs-edge.md#E-14)", () => {
    const csv = loadsCsv([load({ customerName: "Transport Québec Ltée", driverName: "ਹਰਜੀਤ ਸਿੰਘ" })], "America/Toronto");
    expect(csv.charCodeAt(0)).toBe(0xfeff);
  });

  it.fails("a delivery after the spring-forward change isn't labelled with the pickup's PST (bugs-edge.md#E-15)", () => {
    // Pickup Sat Mar 13 2027 08:00 PST, delivery Mon Mar 15 2027 08:00 PDT (US DST starts Sun Mar 14 2027).
    const csv = loadsCsv([load({ pickupAt: "2027-03-13T16:00:00.000Z", deliveryAt: "2027-03-15T15:00:00.000Z" })], "America/Los_Angeles");
    const [head, row] = rows(csv);
    const at = (name: string) => row![head!.indexOf(name)];
    expect(at("Pickup time")).toBe("2027-03-13 08:00");
    expect(at("Delivery time")).toBe("2027-03-15 08:00");
    // One "Time zone" column can't hold both PST and PDT: each time must carry its own offset/zone.
    expect(`${at("Delivery time")} ${at("Time zone")}`).toMatch(/PDT|-07:00/);
  });
});

describe("packet PDF text", () => {
  it("keeps French accents", () => {
    expect(pdfText("Dépôt Lévis – Québec")).toBe("Dépôt Lévis - Québec");
  });

  it.fails("doesn't drop letters from Polish names (Łukasz Wiśniewski) (bugs-edge.md#E-16)", () => {
    expect(pdfText("Łukasz Wiśniewski")).toMatch(/^\S{6} \S{10}$/);
  });

  it.fails("doesn't blank out a Punjabi driver name (bugs-edge.md#E-16)", () => {
    expect(pdfText("ਹਰਜੀਤ ਸਿੰਘ").trim()).not.toBe("");
  });
});
