import { describe, expect, it } from "vitest";
import { clampDay, dayAllowed, daySpoken, dayText, firstSlotIndex, monthAllowed, monthGrid, monthMoves, monthOf, monthTitle, openingMonth, relativeDayText, shiftMonth, weekdayOf } from "./model";

describe("months", () => {
  it("moves across years in both directions", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2026-06", 12)).toBe("2027-06");
    expect(shiftMonth("2026-06", -18)).toBe("2024-12");
    expect(shiftMonth("2026-03", 0)).toBe("2026-03");
  });
  it("names a month", () => {
    expect(monthOf("2026-12-16")).toBe("2026-12");
    expect(monthTitle("2026-12")).toBe("December 2026");
    expect(monthTitle("2027-02")).toBe("February 2027");
  });
});

describe("monthGrid", () => {
  it("is always six weeks of seven, Sunday first", () => {
    for (const m of ["2026-02", "2026-12", "2027-01", "2028-02", "2026-08"]) {
      const g = monthGrid(m);
      expect(g).toHaveLength(6);
      for (const w of g) expect(w).toHaveLength(7);
    }
  });
  it("puts the 1st under its weekday and holds every day once", () => {
    // 1 Dec 2026 is a Tuesday.
    const g = monthGrid("2026-12");
    expect(g[0]).toEqual([null, null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
    const days = g.flat().filter(Boolean);
    expect(days).toHaveLength(31);
    expect(days[30]).toBe("2026-12-31");
    expect(new Set(days).size).toBe(31);
  });
  it("knows leap years", () => {
    expect(monthGrid("2028-02").flat().filter(Boolean)).toHaveLength(29);
    expect(monthGrid("2027-02").flat().filter(Boolean)).toHaveLength(28);
    expect(monthGrid("2100-02").flat().filter(Boolean)).toHaveLength(28);
  });
  it("starts on Sunday when the month does, and fits a 31-day month starting on Saturday", () => {
    expect(monthGrid("2026-11")[0]![0]).toBe("2026-11-01");
    const aug = monthGrid("2026-08"); // 1 Aug 2026 is a Saturday
    expect(aug[0]![6]).toBe("2026-08-01");
    expect(aug[5]![1]).toBe("2026-08-31");
  });
  it("agrees with the weekday of each day", () => {
    for (const w of monthGrid("2027-05")) w.forEach((d, i) => d && expect(weekdayOf(d)).toBe(i));
  });
});

describe("limits", () => {
  it("allows any day when open", () => {
    expect(dayAllowed("1999-01-01")).toBe(true);
    expect(clampDay("2031-01-01")).toBe("2031-01-01");
  });
  it("includes both ends", () => {
    const l = { min: "2026-12-10", max: "2026-12-20" };
    expect(dayAllowed("2026-12-10", l)).toBe(true);
    expect(dayAllowed("2026-12-20", l)).toBe(true);
    expect(dayAllowed("2026-12-09", l)).toBe(false);
    expect(dayAllowed("2026-12-21", l)).toBe(false);
    expect(clampDay("2026-11-01", l)).toBe("2026-12-10");
    expect(clampDay("2027-11-01", l)).toBe("2026-12-20");
    expect(clampDay("2026-12-15", l)).toBe("2026-12-15");
  });
  it("offers a month when any of its days can be picked", () => {
    const l = { min: "2026-12-31", max: "2027-02-01" };
    expect(monthAllowed("2026-11", l)).toBe(false);
    expect(monthAllowed("2026-12", l)).toBe(true);
    expect(monthAllowed("2027-02", l)).toBe(true);
    expect(monthAllowed("2027-03", l)).toBe(false);
    expect(monthAllowed("1899-12")).toBe(false);
    expect(monthAllowed("3000-01")).toBe(false);
  });
});

describe("monthMoves", () => {
  it("goes anywhere without limits", () => {
    expect(monthMoves("2026-12")).toEqual({ prev: "2026-11", next: "2027-01", prevYear: "2025-12", nextYear: "2027-12" });
  });
  it("never passes today for a date that can't be in the future", () => {
    const m = monthMoves("2026-12", { max: "2026-12-16" });
    expect(m.next).toBeNull();
    expect(m.nextYear).toBeNull();
    expect(m.prev).toBe("2026-11");
    expect(m.prevYear).toBe("2025-12");
  });
  it("stops a year jump at the limit's month", () => {
    expect(monthMoves("2026-06", { max: "2026-12-16" }).nextYear).toBe("2026-12");
    expect(monthMoves("2026-06", { min: "2026-02-10" }).prevYear).toBe("2026-02");
    expect(monthMoves("2026-02", { min: "2026-02-10" }).prevYear).toBeNull();
  });
});

describe("openingMonth", () => {
  it("opens on the chosen day's month, else today's", () => {
    expect(openingMonth("2028-05-31", "2026-12-16")).toBe("2028-05");
    expect(openingMonth("", "2026-12-16")).toBe("2026-12");
    expect(openingMonth(null, "2026-12-16")).toBe("2026-12");
    expect(openingMonth("2027-02-30", "2026-12-16")).toBe("2026-12");
    expect(openingMonth("May 2027", "2026-12-16")).toBe("2026-12");
  });
  it("stays inside the limits", () => {
    expect(openingMonth("2027-03-01", "2026-12-16", { max: "2026-12-16" })).toBe("2026-12");
    expect(openingMonth(null, "2026-12-16", { min: "2027-01-05" })).toBe("2027-01");
  });
});

describe("words", () => {
  it("writes a day", () => {
    expect(dayText("2026-12-10")).toBe("Thu, Dec 10, 2026");
    expect(dayText("2027-05-01")).toBe("Sat, May 1, 2027");
    expect(dayText("soon")).toBe("soon");
    expect(daySpoken("2026-12-10")).toBe("Thursday, December 10, 2026");
  });
  it("says today, tomorrow and yesterday", () => {
    expect(relativeDayText("2026-12-31", "2026-12-31")).toBe("Today");
    expect(relativeDayText("2027-01-01", "2026-12-31")).toBe("Tomorrow");
    expect(relativeDayText("2026-12-30", "2026-12-31")).toBe("Yesterday");
    expect(relativeDayText("2027-01-02", "2026-12-31")).toBe("Sat, Jan 2, 2027");
  });
});

describe("firstSlotIndex", () => {
  const slots = Array.from({ length: 48 }, (_, i) => i * 1_800_000);
  it("shows the chosen time", () => {
    expect(firstSlotIndex(slots, 21 * 1_800_000, 0, true)).toBe(21);
  });
  it("shows the next time from now today", () => {
    expect(firstSlotIndex(slots, null, 10 * 1_800_000 + 5, true)).toBe(11);
    expect(firstSlotIndex(slots, null, 99 * 1_800_000, true)).toBe(47);
  });
  it("shows 8:00 AM on other days, and copes with a chosen time from another day", () => {
    expect(firstSlotIndex(slots, null, 0, false)).toBe(16);
    expect(firstSlotIndex(slots, 12345, 0, false)).toBe(16);
    expect(firstSlotIndex([], null, 0, false)).toBe(0);
  });
});
