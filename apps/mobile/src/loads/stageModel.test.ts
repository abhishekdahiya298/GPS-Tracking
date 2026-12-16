import { describe, expect, it } from "vitest";
import { canSetStage, stageSheet } from "./stageModel";

describe("status pill on a load card", () => {
  it("is a control only for people who can change loads, on a load under way with a driver", () => {
    expect(canSetStage({ status: "in_transit" }, true)).toBe(true);
    expect(canSetStage({ status: "tracking" }, true)).toBe(true);
    expect(canSetStage({ status: "in_transit" }, false)).toBe(false);
    expect(canSetStage({ status: "tracking" }, true, true)).toBe(false);
    for (const status of ["invited", "delivered", "cancelled", "declined"] as const) expect(canSetStage({ status }, true)).toBe(false);
  });

  it("the sheet lists the stages in trip order with the current one ticked, then Mark as delivered", () => {
    const s = stageSheet("at_pickup");
    expect(s.options.map((o) => o.label)).toEqual(["Heading to pickup", "At pickup", "In transit", "At delivery", "Mark as delivered"]);
    expect(s.value).toBe("at_pickup");
    expect(stageSheet("delivered")).toEqual({ options: [], value: undefined });
  });
});
