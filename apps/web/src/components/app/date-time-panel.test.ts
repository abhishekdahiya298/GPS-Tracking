import { describe, expect, it } from "vitest";
import { fmtClock, fmtWhen } from "./date-time-panel";

describe("date-time panel text", () => {
  it("formats clock times in 12 h and 24 h", () => {
    expect(fmtClock("00:00", false)).toBe("12:00 AM");
    expect(fmtClock("13:30", false)).toBe("1:30 PM");
    expect(fmtClock("09:05", true)).toBe("09:05");
  });
  it("names today and tomorrow, else weekday and date", () => {
    expect(fmtWhen("2026-11-29T08:00", "2026-11-29", false)).toBe("Today · 8:00 AM");
    expect(fmtWhen("2026-11-30T14:00", "2026-11-29", false)).toBe("Tomorrow · 2:00 PM");
    expect(fmtWhen("2026-12-01T14:00", "2026-11-29", true)).toBe("Tue, Dec 1 · 14:00");
    expect(fmtWhen("", "2026-11-29", false)).toBe("");
  });
});
