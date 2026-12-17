import { describe, expect, it } from "vitest";
import { fileMenuOptions, trashConfirm, fuelReceiptsNote, loadDocActions, checkVehicleDocForm, vehicleDocFields, VEHICLE_DOC_CATEGORIES, attentionPill, expiryCounts, expiryPill, loadAttentionPill, loadDocumentGroups, loadFileCount, sortByUrgency, uploadedText, vehicleDocSub, type LoadPaperworkLike, myTruckPaperwork, sortTruckPaperwork, truckPaperworkSummary, vehicleDocIcon, type TruckPaperwork } from "./model";

const now = new Date("2026-12-10T12:00:00Z");

describe("expiry pills", () => {
  it("says Expired, Expires in N days, Valid until, or No expiry", () => {
    expect(expiryPill("2026-12-01", now)).toEqual({ label: "Expired", tone: "bad" });
    expect(expiryPill("2026-12-22", now)).toEqual({ label: "Expires in 12 days", tone: "warn" });
    expect(expiryPill("2026-12-11", now)).toEqual({ label: "Expires in 1 day", tone: "warn" });
    expect(expiryPill("2027-08-31", now)).toEqual({ label: "Valid until Aug 2027", tone: "good" });
    expect(expiryPill(null, now)).toEqual({ label: "No expiry", tone: "neutral" });
  });

  it("counts what is due and picks one pill for the Documents row", () => {
    const docs = [{ expiresOn: "2026-12-01" }, { expiresOn: "2026-12-20" }, { expiresOn: "2026-12-30" }, { expiresOn: null }, { expiresOn: "2028-01-01" }];
    expect(expiryCounts(docs, now)).toEqual({ expired: 1, soon: 2 });
    expect(attentionPill(docs, now)).toEqual({ label: "1 expired", tone: "bad" });
    expect(attentionPill(docs.slice(1), now)).toEqual({ label: "2 expire soon", tone: "warn" });
    expect(attentionPill(docs.slice(2), now)).toEqual({ label: "1 expires soon", tone: "warn" });
    expect(attentionPill(docs.slice(3), now)).toBeNull();
    expect(attentionPill([], now)).toBeNull();
  });

  it("lists expired and soonest first, then no expiry, newest upload first", () => {
    const docs = [
      { id: "none-old", title: "a", expiresOn: null, createdAt: "2025-01-01T00:00:00Z" },
      { id: "late", title: "b", expiresOn: "2028-01-01" },
      { id: "none-new", title: "c", expiresOn: null, createdAt: "2026-01-01T00:00:00Z" },
      { id: "expired", title: "d", expiresOn: "2026-11-01" }
    ];
    expect(sortByUrgency(docs).map((d) => d.id)).toEqual(["expired", "late", "none-new", "none-old"]);
  });
});

describe("vehicle document lines", () => {
  it("shows the category only when the title doesn't, and the upload date", () => {
    expect(uploadedText("2026-08-04T15:00:00Z", "America/Toronto")).toBe("Uploaded Aug 4, 2026");
    expect(uploadedText(null)).toBeNull();
    expect(uploadedText("nope")).toBeNull();
    expect(vehicleDocSub({ title: "IFTA permit", category: "Permit", createdAt: "2026-01-02T15:00:00Z" }, "America/Toronto")).toBe("Permit · Uploaded Jan 2, 2026");
    expect(vehicleDocSub({ title: "Insurance", category: "Insurance", createdAt: "2026-06-01T15:00:00Z" }, "America/Toronto")).toBe("Uploaded Jun 1, 2026");
    expect(vehicleDocSub({ title: "Annual check", category: "Inspection" })).toBe("Safety inspection");
  });
});

describe("load documents", () => {
  const doc = (id: string, extra: Partial<LoadPaperworkLike["other"][number]> = {}) => ({ id, itemKey: "x", at: "2026-12-10T14:41:00Z", by: "driver" as const, byName: "Harjit", contentType: "image/jpeg", ...extra });
  const pw: LoadPaperworkLike = {
    items: [
      { key: "pickup_bol", stop: "pickup", label: "Bill of lading (BOL)", kind: "doc", mode: "required", docs: [doc("bol", { contentType: "application/pdf" })], missing: false },
      { key: "pickup_seal", stop: "pickup", label: "Seal photo", kind: "photo", mode: "optional", docs: [], missing: false },
      { key: "pickup_other", stop: "pickup", label: "Other document", kind: "doc", mode: "off", docs: [], missing: false },
      { key: "delivery_pod", stop: "delivery", label: "Signed BOL / POD", kind: "doc", mode: "required", docs: [], missing: false },
      { key: "delivery_docs", stop: "delivery", label: "Delivery documents", kind: "doc", mode: "optional", docs: [doc("d1"), doc("d2")], missing: false }
    ],
    other: [doc("old", { stop: "delivery", itemKey: "delivery_lumper" })],
    office: [doc("rc", { by: "team", byName: "Priya", label: "Rate confirmation", includeInPacket: true, contentType: "application/pdf" }), doc("inv", { by: "team", byName: null, label: "Invoice" })],
    fuelReceipts: [doc("fuel")]
  };

  it("groups pickup, delivery, company documents and fuel receipts with View for each file", () => {
    const g = loadDocumentGroups(pw);
    expect(g.map((x) => x.key)).toEqual(["pickup", "delivery", "company", "fuel"]);
    expect(g[0]!.rows.map((r) => [r.label, r.docId, r.pill?.label])).toEqual([
      ["Bill of lading (BOL)", "bol", "Received"],
      ["Seal photo", null, "Optional"]
    ]);
    expect(g[0]!.rows[0]!.by).toBe("From Harjit in the app");
    expect(g[1]!.rows.map((r) => [r.label, r.docId, r.pill?.label])).toEqual([
      ["Signed BOL / POD", null, "To come"],
      ["Delivery documents (1)", "d1", "Received"],
      ["Delivery documents (2)", "d2", "Received"],
      ["Other document", "old", "Received"]
    ]);
    expect(g[2]!.rows.map((r) => [r.label, r.inPacket, r.by])).toEqual([
      ["Rate confirmation", true, "Added by Priya"],
      ["Invoice", false, "Added by your team"]
    ]);
    expect(g[3]!.rows[0]!.label).toBe("Receipt 1");
    expect(loadFileCount(pw)).toBe(7);
  });

  it("says what is still to come or missing, missing first", () => {
    expect(loadAttentionPill(pw)).toEqual({ label: "POD to come", tone: "warn" });
    const late = { ...pw, items: pw.items.map((i) => (i.key === "delivery_pod" ? { ...i, missing: true } : i)) };
    expect(loadAttentionPill(late)).toEqual({ label: "POD missing", tone: "bad" });
    const done = { ...pw, items: pw.items.filter((i) => i.key !== "delivery_pod") };
    expect(loadAttentionPill(done)).toBeNull();
    expect(loadDocumentGroups({ items: [], other: [] })).toEqual([]);
  });
});

describe("add a company document to a vehicle (owner app)", () => {
  const form = { category: "Insurance" as const, title: " Insurance 2027 ", expiresOn: "2027-06-30" };
  it("needs a name and a file; the expiry date is optional but must be a date", () => {
    expect(checkVehicleDocForm(form, true)).toBeNull();
    expect(checkVehicleDocForm({ ...form, expiresOn: "" }, true)).toBeNull();
    expect(checkVehicleDocForm({ ...form, title: "  " }, true)).toMatch(/name/);
    expect(checkVehicleDocForm({ ...form, expiresOn: "30/06/2027" }, true)).toMatch(/expiry date/);
    expect(checkVehicleDocForm({ ...form, expiresOn: "2027-13-01" }, true)).toMatch(/expiry date/);
    expect(checkVehicleDocForm(form, false)).toMatch(/file/);
  });
  it("sends the website's fields", () => {
    expect(vehicleDocFields(form)).toEqual({ category: "Insurance", title: "Insurance 2027", expiresOn: "2027-06-30" });
    expect(VEHICLE_DOC_CATEGORIES).toContain("Registration");
  });
});

describe("the driver's truck paperwork at a glance (Today card)", () => {
  const now = new Date(2026, 11, 16);
  const docs = [{ expiresOn: "2027-06-30" }, { expiresOn: "2026-12-01" }, { expiresOn: "2026-12-30" }, { expiresOn: null }];
  it("counts company documents, what ran out or runs out soon, and receipts with the driver's own", () => {
    const s = truckPaperworkSummary(docs, [{ mine: true }, { mine: false }, { mine: true }], now);
    expect(s).toMatchObject({ documents: 4, expired: 1, soon: 1, receipts: 3, mine: 2 });
    expect(s.line).toBe("4 company documents · 3 receipts and invoices, 2 from you");
    expect(s.pill).toEqual({ label: "1 expired", tone: "bad" });
    expect(s.spoken).toBe("4 company documents · 3 receipts and invoices, 2 from you. 1 expired");
  });
  it("says one, none and expiring soon in plain words", () => {
    expect(truckPaperworkSummary([{ expiresOn: "2026-12-30" }], [{ mine: false }], now)).toMatchObject({ line: "1 company document · 1 receipt or invoice", pill: { label: "1 expires soon", tone: "warn" } });
    expect(truckPaperworkSummary([], [], now)).toMatchObject({ line: "No company documents yet · No receipts yet", pill: null, mine: null });
  });
  it("leaves the receipts out while they are not known, and 'from you' out on older servers", () => {
    expect(truckPaperworkSummary(docs, null, now)).toMatchObject({ line: "4 company documents", receipts: null, mine: null });
    expect(truckPaperworkSummary([], [{}, {}], now)).toMatchObject({ line: "No company documents yet · 2 receipts and invoices", mine: null });
  });
  const truck = (id: string, company: string, n: number): TruckPaperwork => ({ id, name: `Truck ${id}`, company, documents: Array.from({ length: n }, (_, i) => ({ id: `${id}-${i}`, category: "Other", title: "Doc", expiresOn: null })) });
  it("finds the truck the driver is on, or nothing", () => {
    const list = [truck("a", "Acme", 1), truck("b", "Best", 0)];
    expect(myTruckPaperwork(list, "b")?.company).toBe("Best");
    expect(myTruckPaperwork(list, "z")).toBeNull();
    expect(myTruckPaperwork(null, "a")).toBeNull();
    expect(myTruckPaperwork(list, null)).toBeNull();
  });
  it("lists trucks with documents first, then by company", () => {
    expect(sortTruckPaperwork([truck("1", "Zed", 0), truck("2", "Mid", 2), truck("3", "Acme", 0), truck("4", "Beta", 1)]).map((t) => t.company)).toEqual(["Beta", "Mid", "Acme", "Zed"]);
  });
  it("gives each kind of document its icon", () => {
    expect(vehicleDocIcon("Insurance")).toBe("shield-checkmark-outline");
    expect(vehicleDocIcon("Something new")).toBe("document-outline");
  });
});

describe("document buttons on the owner's load screen", () => {
  const file = (id: string) => ({ id, itemKey: "x", at: "2026-12-10T14:41:00Z", by: "driver" as const, byName: "Harjit", contentType: "image/jpeg" });
  const base: LoadPaperworkLike = { items: [{ key: "bol", stop: "pickup", label: "Bill of lading (BOL)", kind: "doc", mode: "required", docs: [file("d1")], missing: false }], other: [] };

  it("a carrier sees View documents, Fuel receipts with the count, and Add a document when allowed", () => {
    const pw = { ...base, fuelReceipts: [file("f1"), file("f2")] };
    expect(loadDocActions(pw, true)).toEqual([{ key: "documents", count: 3 }, { key: "fuel_list", count: 2 }, { key: "add_document", count: null }]);
    // A viewer reads: no Add.
    expect(loadDocActions(pw, false).map((a) => a.key)).toEqual(["documents", "fuel_list"]);
  });

  it("a carrier's load with no receipt yet still shows Fuel receipts (0) and says how they arrive", () => {
    const pw = { ...base, fuelReceipts: [] };
    expect(loadDocActions(pw, false)).toContainEqual({ key: "fuel_list", count: 0 });
    expect(fuelReceiptsNote(pw)).toMatch(/Add fuel receipt/);
    expect(fuelReceiptsNote({ ...base, fuelReceipts: [file("f1")] })).toBeNull();
  });

  it("a broker never sees fuel receipts (the server leaves them out); nothing shows while loading", () => {
    expect(loadDocActions(base, true).map((a) => a.key)).toEqual(["documents", "add_document"]);
    expect(fuelReceiptsNote(base)).toBeNull();
    expect(loadDocActions(null, true)).toEqual([]);
  });
});

describe("safe removal", () => {
  it("asks in plain words; the office restores for 30 days", () => {
    expect(trashConfirm("office", "record")).toEqual({
      title: "Move this record to trash?",
      message: "Your team can restore the record for 30 days from Recently deleted on the RIO GPS website. After that it's erased for good.",
      confirm: "Move to trash"
    });
    expect(trashConfirm("driver", "photo").title).toBe("Move this photo to trash?");
    expect(trashConfirm("driver", "photo").message).toContain("your company's trash");
  });
  it("the menu shows View file only with a file, Move to trash only when allowed", () => {
    expect(fileMenuOptions(true, true).map((o) => o.value)).toEqual(["view", "trash"]);
    expect(fileMenuOptions(false, true).map((o) => o.value)).toEqual(["trash"]);
    expect(fileMenuOptions(true, false).map((o) => o.value)).toEqual(["view"]);
    expect(fileMenuOptions(false, false)).toEqual([]);
  });
});
