import { describe, expect, it } from "vitest";
import { CARD_PEEK_FALLBACK, pillDetail, sheetStops, todayDistanceText, updatedLine , buttonsFit, panelStops } from "./cardModel";

describe("selected-vehicle card", () => {
  it("adds the speed to the status pill only while moving", () => {
    expect(pillDetail("moving", "74 km/h")).toBe("74 km/h");
    expect(pillDetail("stopped", "0 km/h")).toBeUndefined();
    expect(pillDetail("moving", null)).toBeUndefined();
  });

  it("says when the position was last updated, after the address", () => {
    expect(updatedLine("moving", "just now", null)).toBe("Updated just now");
    expect(updatedLine("moving", "just now", "7:42 AM")).toBe("Updated just now");
    expect(updatedLine("stopped", "2 min ago", "7:42 AM")).toBe("Here since 7:42 AM");
    expect(updatedLine("idle", "2 min ago", null)).toBe("Updated 2 min ago");
    expect(updatedLine("offline", "6 h ago", "7:42 AM")).toBe("Seen 6 h ago");
    expect(updatedLine("never_seen", "never", null)).toBe("No report yet");
  });

  it("shows today's distance only when it is known", () => {
    const km = (n: number) => `${n} km`;
    expect(todayDistanceText(412, km)).toBe("412 km today");
    expect(todayDistanceText(0, km)).toBe("0 km today");
    expect(todayDistanceText(null, km)).toBeNull();
    expect(todayDistanceText(undefined, km)).toBeNull();
    expect(todayDistanceText(Number.NaN, km)).toBeNull();
  });

  it("sizes the low card to its measured content so the action row is never clipped", () => {
    const base = { areaHeight: 760, insetTop: 47, selected: true, silent: false, hidden: 30 };
    // The old fixed 158 px cut the action row; a measured 241.4 px card is shown whole.
    expect(sheetStops({ ...base, measuredPeek: 241.4 }).peek).toBe(242);
    expect(sheetStops({ ...base, measuredPeek: null }).peek).toBe(CARD_PEEK_FALLBACK);
    // Never smaller than a usable card, never taller than the sheet itself.
    expect(sheetStops({ ...base, measuredPeek: 40 }).peek).toBe(160);
    expect(sheetStops({ ...base, measuredPeek: 2000 }).peek).toBe(641);
  });

  it("keeps the half stop at least as tall as the low card", () => {
    const s = sheetStops({ areaHeight: 760, insetTop: 47, selected: true, silent: false, measuredPeek: 520, hidden: 30 });
    expect(s.half).toBeGreaterThanOrEqual(s.peek);
    expect(s.full).toBe(641);
  });

  it("keeps the fleet list stops when no vehicle is chosen", () => {
    expect(sheetStops({ areaHeight: 760, insetTop: 47, selected: false, silent: false, measuredPeek: 300, hidden: 30 })).toEqual({ hidden: 30, peek: 114, half: 380, full: 641 });
  });
});

describe("the card of one vehicle or driver", () => {
  const base = { areaHeight: 760, insetTop: 59, hidden: 30, peekLine: 40, bodyFallback: 300 };
  it("rests on its top and one line, and opens to exactly its rows", () => {
    const s = panelStops({ ...base, headHeight: 110, bodyHeight: 286 });
    expect(s.peek).toBe(156);
    expect(s.half).toBe(396);
    expect(s.full).toBe(s.half);
  });
  it("uses sensible heights before anything is measured", () => {
    const s = panelStops({ ...base, headHeight: null, bodyHeight: null });
    expect(s.peek).toBe(168);
    expect(s.half).toBe(422);
  });
  it("never grows past the room under the search box", () => {
    const s = panelStops({ ...base, areaHeight: 560, headHeight: 110, bodyHeight: 600 });
    expect(s.half).toBe(560 - 59 - 72);
    expect(s.peek).toBeLessThan(s.half);
  });
});

describe("round map buttons", () => {
  it("show while they fit between the search box and the sheet", () => {
    expect(buttonsFit({ areaHeight: 760, sheetHeight: 400, topEdge: 115 })).toBe(true);
    expect(buttonsFit({ areaHeight: 560, sheetHeight: 412, topEdge: 115 })).toBe(false);
    expect(buttonsFit({ areaHeight: 760, sheetHeight: 114, topEdge: 115 })).toBe(true);
  });
});
