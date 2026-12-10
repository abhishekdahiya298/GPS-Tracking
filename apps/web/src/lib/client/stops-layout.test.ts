import { describe, expect, it } from "vitest";
import { STOPS_TWO_MIN_PX, STOPS_WIDE_MIN_PX, stopsLayout } from "./stops-layout";

describe("stopsLayout", () => {
  it("stacks the fields in a narrow box (phone)", () => {
    expect(stopsLayout(0)).toBe("stack");
    expect(stopsLayout(320)).toBe("stack");
    expect(stopsLayout(STOPS_TWO_MIN_PX - 0.5)).toBe("stack");
  });

  it("gives the place its own line in a medium box (Edit load page)", () => {
    expect(stopsLayout(STOPS_TWO_MIN_PX)).toBe("two");
    expect(stopsLayout(600)).toBe("two");
    expect(stopsLayout(STOPS_WIDE_MIN_PX - 0.5)).toBe("two");
  });

  it("puts each stop on one line in a wide box (the popup on a laptop)", () => {
    expect(stopsLayout(STOPS_WIDE_MIN_PX)).toBe("wide");
    expect(stopsLayout(814)).toBe("wide");
  });

  it("uses the old container-query thresholds (Tailwind @md 28rem, @3xl 48rem)", () => {
    expect(STOPS_TWO_MIN_PX).toBe(28 * 16);
    expect(STOPS_WIDE_MIN_PX).toBe(48 * 16);
  });

  it("treats a width it cannot read as narrow", () => {
    expect(stopsLayout(Number.NaN)).toBe("stack");
  });
});
