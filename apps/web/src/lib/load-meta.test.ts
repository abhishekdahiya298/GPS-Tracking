import { describe, expect, it } from "vitest";
import { isLoadLate, LOAD_EVENT_LABEL, LOAD_TINT_ROW, loadEventText, loadLook, loadMotion, loadRowTint, loadStatusLabel, needsAttention, shortPlace, waitingForFirstLocation } from "./load-meta";
import { LOAD_EVENT_TYPES } from "@rio-gps/core/loads";
import { isOnRoad } from "./load-list-core";

const now = Date.parse("2026-11-02T12:00:00Z");
const base = { status: "in_transit", sharingStopped: false, stale: false, eta: null, lastPosition: { speedKph: 90, at: "2026-11-02T11:58:00Z" } };

describe("loadMotion", () => {
  it("moving needs speed and a fresh position", () => {
    expect(loadMotion(base, now)).toBe("moving");
    expect(loadMotion({ ...base, lastPosition: { speedKph: 3, at: "2026-11-02T11:58:00Z" } }, now)).toBe("stopped");
    expect(loadMotion({ ...base, lastPosition: { speedKph: null, at: "2026-11-02T11:58:00Z" } }, now)).toBe("stopped");
    // 90 km/h but 15 minutes old: not trusted as moving.
    expect(loadMotion({ ...base, lastPosition: { speedKph: 90, at: "2026-11-02T11:45:00Z" } }, now)).toBe("stopped");
  });
  it("waiting, paused and no signal win over speed", () => {
    expect(loadMotion({ ...base, status: "invited" }, now)).toBe("waiting");
    expect(loadMotion({ ...base, sharingStopped: true }, now)).toBe("paused");
    expect(loadMotion({ ...base, stale: true }, now)).toBe("no_signal");
    expect(loadMotion({ ...base, lastPosition: null }, now)).toBe("no_signal");
  });
  it("needs attention when late, silent or paused", () => {
    expect(needsAttention(base)).toBe(false);
    expect(needsAttention({ ...base, eta: { late: true } })).toBe(true);
    expect(needsAttention({ ...base, stale: true })).toBe(true);
    expect(needsAttention({ ...base, sharingStopped: true })).toBe(true);
  });
  it("short places still work", () => {
    expect(shortPlace(null, "Montréal, QC, Canada")).toBe("Montréal, QC");
  });
});

describe("loadLook (dashboard and loads map grouping)", () => {
  const base = { status: "in_transit", sharingStopped: false, stale: false, lastPosition: { speedKph: 60, at: new Date().toISOString() }, eta: { late: false } };
  it("waiting before the driver accepts, whatever else is true", () => {
    expect(loadLook({ ...base, status: "invited", eta: { late: true } })).toBe("waiting");
  });
  it("late wins over location off", () => {
    expect(loadLook({ ...base, stale: true, eta: { late: true } })).toBe("late");
  });
  it("silent, paused or never seen is location off", () => {
    expect(loadLook({ ...base, stale: true })).toBe("off");
    expect(loadLook({ ...base, sharingStopped: true })).toBe("off");
    expect(loadLook({ ...base, lastPosition: null, stale: true })).toBe("off");
  });
  it("no position yet and not stale: waiting for the first location, not off (2026-12-11)", () => {
    expect(loadLook({ ...base, status: "tracking", lastPosition: null })).toBe("waiting");
    expect(waitingForFirstLocation({ ...base, status: "tracking", lastPosition: null })).toBe(true);
    expect(waitingForFirstLocation({ ...base, status: "tracking", lastPosition: null, stale: true })).toBe(false);
    // A missed appointment still wins.
    expect(loadLook({ ...base, status: "tracking", lastPosition: null, appointment: { state: "missed" } as never })).toBe("late");
  });
  it("late wins over paused sharing too, like the apps", () => {
    expect(loadLook({ ...base, sharingStopped: true, eta: { late: true } })).toBe("late");
  });
  it("otherwise on time", () => {
    expect(loadLook(base)).toBe("on_time");
  });
});

describe("missed appointment (2026-12-10, load 4903116-1 stayed green In transit)", () => {
  const missed = { stopIndex: 1, kind: "delivery" as const, appointmentAt: "2026-11-02T10:00:00Z", state: "missed" as const, lateByMinutes: 120, minutesAgo: 120 };
  it("reads Late even without an ETA, and needs attention", () => {
    expect(isLoadLate({ eta: null, appointment: missed })).toBe(true);
    expect(loadLook({ ...base, appointment: missed })).toBe("late");
    expect(needsAttention({ ...base, appointment: missed })).toBe(true);
    // A missed pickup before the driver accepted is late too, not just "waiting".
    expect(loadLook({ ...base, status: "invited", appointment: { ...missed, kind: "pickup", stopIndex: 0 } })).toBe("late");
  });
  it("on time stays on time", () => {
    expect(isLoadLate({ eta: null, appointment: { ...missed, state: "on_time", lateByMinutes: null, minutesAgo: null } })).toBe(false);
    expect(loadLook({ ...base, appointment: null })).toBe("on_time");
  });
});

describe("a phone load waiting its turn (bugs-matrix W-7)", () => {
  const later = { status: "tracking" as const, startsLater: true, sharingStopped: false, stale: false, lastPosition: null, eta: null };
  it("reads Starts later, waits, and is not on the road", () => {
    expect(loadStatusLabel(later)).toBe("Starts later");
    expect(loadStatusLabel({ status: "invited", startsLater: true })).toBe("Starts later");
    expect(loadStatusLabel({ status: "invited" })).toBe("Waiting for driver");
    expect(loadMotion(later)).toBe("waiting");
    expect(loadLook(later)).toBe("waiting");
    expect(isOnRoad(later)).toBe(false);
    expect(isOnRoad({ status: "tracking" })).toBe(true);
  });
});

describe("timeline: who set a stage by hand", () => {
  it("events from positions say nothing extra", () => {
    expect(loadEventText({ type: "arrived_pickup" })).toEqual({ label: "Arrived at pickup", setBy: null });
    expect(loadEventText({ type: "updated" })).toEqual({ label: "Load details edited", setBy: null });
  });
  it("names the driver or the team", () => {
    expect(loadEventText({ type: "arrived_pickup", setBy: "driver" })).toEqual({ label: "Arrived at pickup", setBy: "set by driver" });
    expect(loadEventText({ type: "departed_pickup", setBy: "hand" })).toEqual({ label: "Left pickup", setBy: "set by hand" });
  });
  it("a status set with no arrival reads as a status change, not an edit", () => {
    expect(loadEventText({ type: "updated", setBy: "driver", setStatus: "tracking" })).toEqual({ label: "Status set to heading to pickup", setBy: "set by driver" });
  });
});

describe("timeline words", () => {
  it("every load event has plain words (never the raw event name)", () => {
    for (const type of LOAD_EVENT_TYPES) expect(LOAD_EVENT_LABEL[type], type).toBeTruthy();
    expect(LOAD_EVENT_LABEL.archived).toBe("Load archived");
  });
});

describe("loadRowTint (row background, the apps' card rule)", () => {
  const row = { status: "in_transit", trackingMode: "phone" as const, sharingStopped: false, stale: false, eta: null, lastPosition: { speedKph: 60, at: "2026-11-02T11:58:00Z" } };
  it("late rows are red, as on the Loads list today", () => {
    expect(loadRowTint({ ...row, eta: { late: true } })).toBe("bad");
    expect(LOAD_TINT_ROW[loadRowTint({ ...row, eta: { late: true } })]).toBe("bg-danger-soft/25");
    expect(loadRowTint({ ...row, status: "invited", lastPosition: null, appointment: { state: "missed" } as never })).toBe("bad");
  });
  it("every other status has its own tint", () => {
    expect(loadRowTint(row)).toBe("good");
    expect(loadRowTint({ ...row, status: "at_delivery" })).toBe("brand");
    expect(loadRowTint({ ...row, status: "invited", lastPosition: null })).toBe("warn");
    expect(loadRowTint({ ...row, status: "cancelled" })).toBe("neutral");
    expect(loadRowTint({ ...row, status: "invited", lastPosition: null }, { needsDriver: true })).toBe("bad");
    expect(Object.keys(LOAD_TINT_ROW).sort()).toEqual(["bad", "brand", "good", "neutral", "warn"]);
  });
});
