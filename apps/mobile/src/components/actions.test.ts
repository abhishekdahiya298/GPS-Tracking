import { describe, expect, it } from "vitest";
import { ACTIONS, actionLabel, type ActionKey } from "./actions";

describe("shared actions", () => {
  it("every action has its own words and an icon", () => {
    const labels = Object.values(ACTIONS).map((a) => a.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const a of Object.values(ACTIONS)) expect(a.icon.name.length).toBeGreaterThan(0);
  });

  it("says the same words on every screen", () => {
    expect(ACTIONS.call.label).toBe("Call");
    expect(ACTIONS.map.label).toBe("Map");
    expect(ACTIONS.change_status.label).toBe("Change status");
    expect(ACTIONS.fuel.label).toBe("Add fuel receipt");
    expect(ACTIONS.delivered.label).toBe("Mark as delivered");
  });

  it("adds a count only when one is known (zero is a count)", () => {
    expect(actionLabel("documents")).toBe("View documents");
    expect(actionLabel("documents", null)).toBe("View documents");
    expect(actionLabel("documents", 0)).toBe("View documents (0)");
    expect(actionLabel("fuel_list", 2)).toBe("Fuel receipts (2)");
  });

  it("labels stay short enough for two buttons side by side on a small phone", () => {
    for (const k of Object.keys(ACTIONS) as ActionKey[]) expect(actionLabel(k, 12).length).toBeLessThanOrEqual(22);
  });
});
