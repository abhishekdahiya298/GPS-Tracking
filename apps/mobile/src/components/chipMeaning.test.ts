import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast, driverMeaning, loadMeaning, MEANINGS, meaningOf, TONES, toneOf, vehicleMeaning, visibleChips, WASHES, lazyChip, type Meaning } from "./chipMeaning";

const require_ = createRequire(import.meta.url);
const glyphs = (set: string) => {
  const dir = join(dirname(require_.resolve("@expo/vector-icons/package.json")), "build/vendor/react-native-vector-icons/glyphmaps");
  return JSON.parse(readFileSync(join(dir, `${set}.json`), "utf8")) as Record<string, number>;
};

describe("chip meanings", () => {
  it("uses icons that exist in the app's icon sets", () => {
    const ion = glyphs("Ionicons");
    const mci = glyphs("MaterialCommunityIcons");
    for (const [key, m] of Object.entries(MEANINGS)) {
      if (!m.icon) continue;
      const set = m.icon.set === "ion" ? ion : mci;
      expect(set[m.icon.name], `${key}: ${m.icon.name}`).toBeTypeOf("number");
    }
  });

  it("reads at 4.5:1 or better for every tone", () => {
    for (const [tone, { color, soft }] of Object.entries(TONES)) {
      expect(contrast(color, soft), tone).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color, "#ffffff"), `${tone} on white`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps one icon per meaning across words for the same thing", () => {
    expect(MEANINGS.moving.icon).toEqual(MEANINGS.driving.icon);
    expect(MEANINGS.moving.icon).toEqual(MEANINGS.in_transit.icon);
    expect(meaningOf("signed_out").icon).toBeNull();
    expect(meaningOf("next_stop").icon).toBeNull();
  });

  it("colours statuses as the canvas legend says", () => {
    const tone = (m: Meaning) => MEANINGS[m].tone;
    expect(["driving", "to_pickup", "in_transit"].map((m) => tone(m as Meaning))).toEqual(["good", "good", "good"]);
    expect(["at_pickup", "at_delivery", "next_stop"].map((m) => tone(m as Meaning))).toEqual(["brand", "brand", "brand"]);
    expect(["waiting", "signed_out"].map((m) => tone(m as Meaning))).toEqual(["warn", "warn"]);
    expect(["stopped", "location_off", "late", "needs_driver"].map((m) => tone(m as Meaning))).toEqual(["bad", "bad", "bad", "bad"]);
    expect(tone("no_signal")).toBe("neutral");
    expect([tone("delivered"), tone("starts_later")]).toEqual(["good", "quiet"]);
  });
});

describe("vehicleMeaning", () => {
  it("maps every live state", () => {
    expect(vehicleMeaning("moving")).toBe("moving");
    expect(vehicleMeaning("idle")).toBe("idling");
    expect(vehicleMeaning("stopped")).toBe("stopped");
    expect(vehicleMeaning("power_cut")).toBe("power_cut");
    expect(vehicleMeaning("parked")).toBe("parked");
    expect(vehicleMeaning("offline")).toBe("no_signal");
    expect(vehicleMeaning("never_seen")).toBe("no_data");
  });
});

describe("driverMeaning", () => {
  it("maps the driver status keys", () => {
    expect(driverMeaning("driving")).toBe("driving");
    expect(driverMeaning("stopped")).toBe("stopped");
    expect(driverMeaning("location_off")).toBe("location_off");
    expect(driverMeaning("no_signal")).toBe("no_signal");
    expect(driverMeaning("signed_out")).toBe("signed_out");
    expect(driverMeaning("pending")).toBe("waiting");
    expect(driverMeaning("no_app")).toBe("waiting");
  });
});

describe("card washes (the tint behind a load or driver card)", () => {
  it("body text, muted text and every status colour read on every wash at 4.5:1", () => {
    // theme.ts light: foreground and mutedForeground.
    const text = { body: "#0f172a", muted: "#3f4b5e", ...Object.fromEntries(Object.entries(TONES).map(([k, t]) => [k, t.color])) };
    for (const [wash, { bg }] of Object.entries(WASHES)) for (const [name, color] of Object.entries(text)) expect(contrast(color, bg), `${name} on the ${wash} wash`).toBeGreaterThanOrEqual(4.5);
  });
});

describe("loadMeaning", () => {
  const l = (over: Partial<Parameters<typeof loadMeaning>[0]> = {}) => loadMeaning({ status: "in_transit", stale: false, sharingStopped: false, trackingMode: "vehicle", eta: null, ...over });
  it("ends first, then attention, then where", () => {
    expect(l({ status: "delivered", stale: true })).toBe("delivered");
    expect(l({ status: "cancelled" })).toBe("cancelled");
    expect(l({ sharingStopped: true })).toBe("location_off");
    expect(l({ stale: true })).toBe("no_signal");
    expect(l({ stale: true, trackingMode: "phone" })).toBe("location_off");
    expect(l({ status: "invited", trackingMode: "phone" })).toBe("waiting");
    expect(l({ status: "invited" })).toBe("starts_later");
    expect(l({ eta: { late: true } })).toBe("late");
    expect(l({ status: "at_pickup" })).toBe("at_pickup");
    expect(l({ status: "tracking" })).toBe("to_pickup");
    expect(l()).toBe("in_transit");
  });

  it("late wins over location off, no signal and paused, like the website (2026-12-11)", () => {
    expect(l({ stale: true, eta: { late: true } })).toBe("late");
    expect(l({ stale: true, trackingMode: "phone", eta: { late: true } })).toBe("late");
    expect(l({ sharingStopped: true, eta: { late: true } })).toBe("late");
    expect(l({ status: "invited", trackingMode: "phone", eta: { late: true } })).toBe("waiting");
  });

  it("heading to pickup with no position yet (not stale) waits for the first location", () => {
    expect(l({ status: "tracking", trackingMode: "phone", lastPosition: null })).toBe("waiting");
    expect(l({ status: "tracking", trackingMode: "phone", lastPosition: null, stale: true })).toBe("location_off");
  });

  it("a phone load waiting its turn says Starts later, even if it was started by the old rule (W-7)", () => {
    expect(l({ status: "invited", trackingMode: "phone", startsLater: true })).toBe("starts_later");
    expect(l({ status: "tracking", trackingMode: "phone", startsLater: true })).toBe("starts_later");
  });
});

describe("toneOf / visibleChips", () => {
  it("turns the old neutral into quiet, except No signal", () => {
    expect(toneOf("neutral", "Delivered")).toBe("quiet");
    expect(toneOf("neutral", "No signal · 3 h")).toBe("neutral");
    expect(toneOf("bad")).toBe("bad");
  });

  it("hides empty chips but keeps All and the chosen one", () => {
    const chips = [
      { key: "all", count: 0 },
      { key: "driving", count: 3 },
      { key: "stopped", count: 0 },
      { key: "late", count: 0 }
    ];
    expect(visibleChips(chips).map((c) => c.key)).toEqual(["all", "driving"]);
    expect(visibleChips(chips, "late").map((c) => c.key)).toEqual(["all", "driving", "late"]);
  });
});

describe("lazyChip (Archived: read only when opened)", () => {
  const chips = [{ key: "all", count: 4 }, { key: "late", count: 0 }, { key: "archived", count: 0 }];
  it("stays in the row with no number until it is opened", () => {
    const row = visibleChips(lazyChip(chips, "archived", "all"), "all");
    expect(row.map((c) => c.key)).toEqual(["all", "archived"]);
    expect(row[1]!.count).toBeUndefined();
    // Without it, a count of 0 hid the chip, so archived loads could never be opened.
    expect(visibleChips(chips, "all").map((c) => c.key)).toEqual(["all"]);
  });
  it("shows its real count once opened", () => {
    const opened = lazyChip([{ key: "all", count: 4 }, { key: "archived", count: 3 }], "archived", "archived");
    expect(opened[1]!.count).toBe(3);
  });
});
