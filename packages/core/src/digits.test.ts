import { describe, expect, it } from "vitest";
import { latinDigits } from "./digits.js";

describe("latinDigits", () => {
  it("leaves English numbers and words alone", () => {
    expect(latinDigits("1,240.50")).toBe("1,240.50");
    expect(latinDigits("Oil change 5W-40")).toBe("Oil change 5W-40");
    expect(latinDigits("")).toBe("");
  });
  it("reads Hindi, Punjabi, Gujarati and Bengali digits", () => {
    expect(latinDigits("१२०")).toBe("120");
    expect(latinDigits("०१२३४५६७८९")).toBe("0123456789");
    expect(latinDigits("੧੨੦.੫")).toBe("120.5");
    expect(latinDigits("૯૮૭")).toBe("987");
    expect(latinDigits("৪১২৩০০")).toBe("412300");
  });
  it("reads Arabic and Persian digits and their decimal mark", () => {
    expect(latinDigits("١٢٤٠٫٥٠")).toBe("1240.50");
    expect(latinDigits("۱٬۲۴۰")).toBe("1,240");
    expect(latinDigits("٠١٢٣٤٥٦٧٨٩")).toBe("0123456789");
    expect(latinDigits("۰۱۲۳۴۵۶۷۸۹")).toBe("0123456789");
  });
  it("reads a date typed in another script", () => {
    expect(latinDigits("२०२६-१२-११")).toBe("2026-12-11");
  });
});
