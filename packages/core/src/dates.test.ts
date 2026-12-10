import { describe, expect, it } from "vitest";
import { daysInMonth, isDateOnly, parseDateOnly } from "./dates";

describe("isDateOnly", () => {
  it("accepts real dates", () => {
    expect(isDateOnly("2027-05-31")).toBe(true);
    expect(isDateOnly("2028-02-29")).toBe(true);
    expect(isDateOnly("2000-02-29")).toBe(true);
  });
  it("rejects impossible or badly written dates", () => {
    for (const v of ["2027-02-30", "2027-13-45", "2027-00-10", "2027-04-31", "2027-01-00", "2100-02-29", "27-05-31", "2027-5-31", "2027-05-31T00:00", " 2027-05-31", "", null, 20270531, "1899-12-31", "3000-01-01"]) expect(isDateOnly(v)).toBe(false);
  });
});

describe("parseDateOnly", () => {
  it("treats empty as no date and trims", () => {
    expect(parseDateOnly("")).toBeNull();
    expect(parseDateOnly("  ")).toBeNull();
    expect(parseDateOnly(undefined)).toBeNull();
    expect(parseDateOnly(" 2027-05-31 ")).toBe("2027-05-31");
  });
  it("returns undefined for an invalid date", () => {
    expect(parseDateOnly("2027-02-30")).toBeUndefined();
    expect(parseDateOnly(5)).toBeUndefined();
  });
});

describe("daysInMonth", () => {
  it("knows leap years", () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(1900, 2)).toBe(28);
    expect(daysInMonth(2027, 4)).toBe(30);
    expect(daysInMonth(2027, 12)).toBe(31);
  });
});
