import { describe, expect, it } from "vitest";
import { uploadChoices } from "./paperwork-upload-model";

describe("uploadChoices (Paperwork header Upload)", () => {
  const items = [
    { key: "pickup_bol", label: "Bill of lading (BOL)", stop: "pickup" as const, missing: true },
    { key: "delivery_pod", label: "Proof of delivery (POD)", stop: "delivery" as const, missing: true },
    { key: "delivery_photo", label: "Delivery photo", stop: "delivery" as const, missing: false }
  ];

  it("offers every item with its stop, missing first, then Other document", () => {
    const c = uploadChoices(items);
    expect(c.map((x) => x.key)).toEqual(["pickup_bol", "delivery_pod", "delivery_photo", "other"]);
    expect(c[1]).toEqual({ key: "delivery_pod", label: "Proof of delivery (POD)", hint: "Delivery · missing" });
    expect(c[2]!.hint).toBe("Delivery");
  });

  it("still offers Other document when the load asks for no paperwork", () => {
    expect(uploadChoices([])).toEqual([{ key: "other", label: "Other document", hint: null }]);
  });
});
