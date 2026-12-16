import { describe, expect, it } from "vitest";
import {
  canEditInvoice,
  cleanInvoicePrefix,
  defaultInvoiceCurrency,
  formatInvoiceNumber,
  formatMoney,
  formatTaxRate,
  invoiceActionRefusal,
  invoiceDateText,
  invoiceDueDate,
  invoiceLineFromLoad,
  invoiceListSummary,
  invoiceProblems,
  invoiceStatusAfter,
  invoiceTermsLabel,
  invoiceTotals,
  isInvoiceOverdue,
  lineAmountCents,
  parseMoney,
  parseTaxRate,
  townOfAddress,
  type InvoiceDraft
} from "./invoices.js";

describe("invoice money", () => {
  it("works in whole cents: quantity × price, tax rounded once on the subtotal", () => {
    expect(lineAmountCents({ quantity: 1, unitCents: 800_000 })).toBe(800_000);
    expect(lineAmountCents({ quantity: 2.5, unitCents: 9_999 })).toBe(24_998); // 24997.5 rounds up
    expect(invoiceTotals([{ quantity: 1, unitCents: 800_000 }], 0)).toEqual({ subtotalCents: 800_000, taxCents: 0, totalCents: 800_000 });
    expect(invoiceTotals([{ quantity: 1, unitCents: 100_000 }, { quantity: 3, unitCents: 3_333 }], 13_000)).toEqual({ subtotalCents: 109_999, taxCents: 14_300, totalCents: 124_299 });
    // Quebec's 9.975% is exact in thousandths of a percent.
    expect(invoiceTotals([{ quantity: 1, unitCents: 100_000 }], 9_975).taxCents).toBe(9_975);
    expect(invoiceTotals([], 13_000)).toEqual({ subtotalCents: 0, taxCents: 0, totalCents: 0 });
    // The classic float trap: 0.1 + 0.2 dollars is exactly 30 cents.
    expect(invoiceTotals([{ quantity: 1, unitCents: 10 }, { quantity: 1, unitCents: 20 }]).totalCents).toBe(30);
  });

  it("reads and writes amounts the way people type them", () => {
    expect(formatMoney(800_000)).toBe("$8,000.00");
    expect(formatMoney(5)).toBe("$0.05");
    expect(formatMoney(123_456_789)).toBe("$1,234,567.89");
    expect(formatMoney(-1250)).toBe("-$12.50");
    expect(parseMoney("8,000")).toBe(800_000);
    expect(parseMoney(" $1250.5 ")).toBe(125_050);
    expect(parseMoney("0.99")).toBe(99);
    expect(parseMoney("19.999")).toBeNull();
    expect(parseMoney("-5")).toBeNull();
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("99999999999")).toBeNull();
  });

  it("reads and writes tax rates", () => {
    expect(formatTaxRate(13_000)).toBe("13%");
    expect(formatTaxRate(9_975)).toBe("9.975%");
    expect(formatTaxRate(0)).toBe("0%");
    expect(parseTaxRate("13")).toBe(13_000);
    expect(parseTaxRate("9.975%")).toBe(9_975);
    expect(parseTaxRate("")).toBe(0);
    expect(parseTaxRate("101")).toBeNull();
    expect(parseTaxRate("1.2345")).toBeNull();
    expect(parseTaxRate("x")).toBeNull();
  });

  it("starts a Canadian company in CAD and everyone else in USD", () => {
    expect(defaultInvoiceCurrency("America/Toronto")).toBe("CAD");
    expect(defaultInvoiceCurrency("America/Chicago")).toBe("USD");
    expect(defaultInvoiceCurrency("Europe/Paris")).toBe("USD");
    expect(defaultInvoiceCurrency(null)).toBe("USD");
  });
});

describe("invoice numbers", () => {
  it("joins the prefix and the zero-padded running number", () => {
    expect(formatInvoiceNumber("INV", 7)).toBe("INV-0007");
    expect(formatInvoiceNumber("NC", 7, 3)).toBe("NC-007");
    expect(formatInvoiceNumber("", 7)).toBe("0007");
    expect(formatInvoiceNumber("INV", 123_456)).toBe("INV-123456"); // never cut
    expect(formatInvoiceNumber("inv ", 0)).toBe("INV-0001");
  });

  it("keeps prefixes to capital letters and digits", () => {
    expect(cleanInvoicePrefix(" nc- ")).toBe("NC");
    expect(cleanInvoicePrefix("Demo Freight Lines")).toBe("DEMOFREI");
    expect(cleanInvoicePrefix("../x")).toBe("X");
  });
});

describe("invoice dates", () => {
  it("works out the due date from the terms", () => {
    expect(invoiceDueDate("2026-12-16", 30)).toBe("2027-01-15");
    expect(invoiceDueDate("2026-12-16", 0)).toBe("2026-12-16");
    expect(invoiceDueDate("2028-02-28", 1)).toBe("2028-02-29");
    expect(invoiceTermsLabel(0)).toBe("Due on receipt");
    expect(invoiceTermsLabel(30)).toBe("Net 30");
  });

  it("is overdue only when unpaid and past the due day", () => {
    expect(isInvoiceOverdue({ status: "unpaid", dueDate: "2026-12-15" }, "2026-12-16")).toBe(true);
    expect(isInvoiceOverdue({ status: "unpaid", dueDate: "2026-12-16" }, "2026-12-16")).toBe(false);
    expect(isInvoiceOverdue({ status: "paid", dueDate: "2026-12-01" }, "2026-12-16")).toBe(false);
    expect(isInvoiceOverdue({ status: "void", dueDate: "2026-12-01" }, "2026-12-16")).toBe(false);
    expect(isInvoiceOverdue({ status: "unpaid", dueDate: null }, "2026-12-16")).toBe(false);
  });

  it("prints dates month first", () => {
    expect(invoiceDateText("2026-08-26")).toBe("08/26/2026");
    expect(invoiceDateText(null)).toBe("");
    expect(invoiceDateText("2026-02-30")).toBe("");
  });
});

describe("invoice status", () => {
  it("moves between unpaid and paid, voids only unpaid, and void is final", () => {
    expect(invoiceStatusAfter("unpaid", "pay")).toBe("paid");
    expect(invoiceStatusAfter("paid", "unpay")).toBe("unpaid");
    expect(invoiceStatusAfter("unpaid", "void")).toBe("void");
    expect(invoiceStatusAfter("paid", "pay")).toBeNull();
    expect(invoiceStatusAfter("unpaid", "unpay")).toBeNull();
    expect(invoiceStatusAfter("paid", "void")).toBeNull();
    for (const a of ["pay", "unpay", "void"] as const) expect(invoiceStatusAfter("void", a)).toBeNull();
    expect(canEditInvoice("unpaid")).toBe(true);
    expect(canEditInvoice("paid")).toBe(false);
    expect(canEditInvoice("void")).toBe(false);
    expect(invoiceActionRefusal("paid", "void")).toMatch(/unpaid before/);
    expect(invoiceActionRefusal("void", "pay")).toMatch(/void/);
  });
});

describe("invoice from a load", () => {
  it("names the towns, carries the load number and date, and leaves the amount for the person", () => {
    const line = invoiceLineFromLoad({ reference: "PO-1042", pickupAddress: "600 James St N, Hamilton, ON L8L 1K1, Canada", deliveryAddress: "200 Coventry Rd, Ottawa, ON K1K 4S3, Canada", serviceDate: "2026-12-10" });
    expect(line).toEqual({ description: "Freight: Hamilton, ON → Ottawa, ON", reference: "PO-1042", date: "2026-12-10", quantity: 1, unitCents: 0 });
    expect(invoiceLineFromLoad({ reference: "A", pickupAddress: "Yard", deliveryAddress: "Dock 4", serviceDate: "nope", rateCents: 125_000 })).toMatchObject({ description: "Freight: Yard → Dock 4", date: null, unitCents: 125_000 });
  });

  it("finds the town in an address", () => {
    expect(townOfAddress("100 Front Street West, Toronto, ON M5J 1E3, Canada")).toBe("Toronto, ON");
    expect(townOfAddress("Montréal, QC, Canada")).toBe("Montréal, QC");
    expect(townOfAddress("Somewhere")).toBe("Somewhere");
    expect(townOfAddress("6300 Kennedy Rd, Mississauga")).toBe("Mississauga");
    expect(townOfAddress("6300 Kennedy Rd, Mississauga, ON")).toBe("Mississauga, ON");
    expect(townOfAddress("9000 Blvd Langelier, Montreal, QC")).toBe("Montreal, QC");
    expect(townOfAddress("1 Main St, Dallas, TX 75201, USA")).toBe("Dallas, TX");
    expect(townOfAddress("12 Rue A, Laval, Québec, Canada")).toBe("Laval");
    expect(townOfAddress("Dock 4, Unit 12")).toBe("Dock 4, Unit 12");
  });
});

describe("invoice checks", () => {
  const ok: InvoiceDraft = { billToName: "Demo Logistics", billToEmail: "", issueDate: "2026-12-16", dueDate: "2027-01-15", currency: "USD", taxRateMilli: 0, lines: [{ description: "Freight", reference: "PO-1", date: "2026-12-10", quantity: 1, unitCents: 100_000 }] };

  it("accepts a complete invoice", () => {
    expect(invoiceProblems(ok)).toEqual({});
    expect(invoiceProblems({ ...ok, dueDate: null, lines: [{ ...ok.lines[0]!, unitCents: 0, reference: null, date: null }] })).toEqual({});
  });

  it("says what is wrong in plain words", () => {
    expect(invoiceProblems({ ...ok, billToName: "  " }).billToName).toBeDefined();
    expect(invoiceProblems({ ...ok, billToEmail: "nope" }).billToEmail).toBeDefined();
    expect(invoiceProblems({ ...ok, issueDate: "2026-02-30" }).issueDate).toBeDefined();
    expect(invoiceProblems({ ...ok, dueDate: "2026-12-01" }).dueDate).toMatch(/before/);
    expect(invoiceProblems({ ...ok, currency: "EUR" }).currency).toBeDefined();
    expect(invoiceProblems({ ...ok, taxRateMilli: 100_001 }).taxRate).toBeDefined();
    expect(invoiceProblems({ ...ok, lines: [] }).lines).toMatch(/at least one/);
    expect(invoiceProblems({ ...ok, lines: [{ ...ok.lines[0]!, description: "" }] }).lines).toMatch(/description/);
    expect(invoiceProblems({ ...ok, lines: [{ ...ok.lines[0]!, quantity: 0 }] }).lines).toMatch(/Quantity/);
    expect(invoiceProblems({ ...ok, lines: [{ ...ok.lines[0]!, unitCents: 10.5 }] }).lines).toMatch(/dollars and cents/);
    expect(invoiceProblems({ ...ok, lines: [{ ...ok.lines[0]!, date: "2026-13-01" }] }).lines).toMatch(/real date/);
    expect(invoiceProblems({ ...ok, lines: Array.from({ length: 41 }, () => ok.lines[0]!) }).lines).toMatch(/up to 40/);
    expect(invoiceProblems({ ...ok, lines: [{ ...ok.lines[0]!, quantity: 100_000, unitCents: 9_999_999_999 }] }).lines).toMatch(/too large/);
  });
});

describe("invoice list summary", () => {
  it("adds what is owed per currency and counts the late ones", () => {
    const s = invoiceListSummary(
      [
        { status: "unpaid", dueDate: "2026-12-01", totalCents: 100_000, currency: "USD" },
        { status: "unpaid", dueDate: "2027-01-10", totalCents: 50_000, currency: "USD" },
        { status: "unpaid", dueDate: "2026-12-10", totalCents: 70_000, currency: "CAD" },
        { status: "paid", dueDate: "2026-11-01", totalCents: 999, currency: "USD" },
        { status: "void", dueDate: "2026-11-01", totalCents: 999, currency: "USD" }
      ],
      "2026-12-16"
    );
    expect(s.unpaid).toEqual([
      { currency: "USD", cents: 150_000, count: 2 },
      { currency: "CAD", cents: 70_000, count: 1 }
    ]);
    expect(s).toMatchObject({ overdueCount: 2, paidCount: 1, unpaidCount: 3 });
  });
});
