import { describe, expect, it } from "vitest";
import { driverCanDeleteServiceRecord, formatServiceCost, parseServiceCost, serviceTotals, SERVICE_KINDS, SERVICE_KIND_WORDS, VEHICLE_COMPANY_DOCS_TITLE, VEHICLE_RECEIPTS_TITLE } from "./vehicle-service";

describe("driverCanDeleteServiceRecord", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  it("a driver removes their own record within a day", () => {
    expect(driverCanDeleteServiceRecord({ driverId: "d1", createdAt: "2026-12-11T01:00:00Z" }, "d1", now)).toBe(true);
  });
  it("not after a day", () => {
    expect(driverCanDeleteServiceRecord({ driverId: "d1", createdAt: "2026-12-10T11:59:00Z" }, "d1", now)).toBe(false);
  });
  it("never another driver's or the company's record", () => {
    expect(driverCanDeleteServiceRecord({ driverId: "d2", createdAt: now }, "d1", now)).toBe(false);
    expect(driverCanDeleteServiceRecord({ driverId: null, createdAt: now }, "d1", now)).toBe(false);
  });
});

describe("service cost", () => {
  it("reads an amount typed on a Hindi, Punjabi or Arabic keyboard", () => {
    expect(parseServiceCost("१२०")).toBe(12000);
    expect(parseServiceCost("੧,੨੪੦.੫")).toBe(124050);
    expect(parseServiceCost("١٢٤٠٫٥٠")).toBe(124050);
  });
  it("formats cents", () => {
    expect(formatServiceCost(124050)).toBe("$1,240.50");
    expect(formatServiceCost(8000)).toBe("$80.00");
    expect(formatServiceCost(5)).toBe("$0.05");
    expect(formatServiceCost(null)).toBeNull();
  });
  it("reads what a person types", () => {
    expect(parseServiceCost("1,240.5")).toBe(124050);
    expect(parseServiceCost("$80")).toBe(8000);
    expect(parseServiceCost(" 19.99 ")).toBe(1999);
    expect(parseServiceCost("")).toBeNull();
    expect(parseServiceCost("abc")).toBeNaN();
    expect(parseServiceCost("12.345")).toBeNaN();
    expect(parseServiceCost("-5")).toBeNaN();
  });
  it("totals per currency, skipping records without an amount", () => {
    expect(serviceTotals([{ costCents: 100, currency: "CAD" }, { costCents: null, currency: "CAD" }, { costCents: 250, currency: "CAD" }, { costCents: 40, currency: "USD" }])).toEqual({ CAD: 350, USD: 40 });
  });
});

describe("receipts and invoices", () => {
  it("are kinds of their own, listed first, next to repairs and services", () => {
    expect(SERVICE_KINDS.slice(0, 2)).toEqual(["receipt", "invoice"]);
    expect(SERVICE_KIND_WORDS.receipt).toBe("Receipt");
    expect(SERVICE_KIND_WORDS.invoice).toBe("Invoice");
    expect(SERVICE_KINDS).toContain("repair");
    expect(VEHICLE_COMPANY_DOCS_TITLE).not.toBe(VEHICLE_RECEIPTS_TITLE);
  });
});
