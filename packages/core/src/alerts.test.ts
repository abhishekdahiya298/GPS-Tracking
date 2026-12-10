import { describe, expect, it } from "vitest";
import { evaluateOffline, evaluatePosition } from "./alerts.js";
import { geofenceSide, type GeofenceShape } from "./geo.js";

describe("alert evaluation", () => {
  it("geofence: first observation initializes silently, then fires on transitions only", () => {
    let s = evaluatePosition("geofence_enter", {}, {}, { speedKph: 0, ignition: null, inside: true });
    expect(s.fire).toBe(false);
    s = evaluatePosition("geofence_enter", {}, s.next, { speedKph: 0, ignition: null, inside: true });
    expect(s.fire).toBe(false);
    s = evaluatePosition("geofence_enter", {}, s.next, { speedKph: 0, ignition: null, inside: false });
    expect(s.fire).toBe(false);
    s = evaluatePosition("geofence_enter", {}, s.next, { speedKph: 0, ignition: null, inside: true });
    expect(s.fire).toBe(true);
    const exit = evaluatePosition("geofence_exit", {}, s.next, { speedKph: 0, ignition: null, inside: false });
    expect(exit.fire).toBe(true);
  });

  it("speeding fires once per episode with hysteresis", () => {
    const run = (speeds: number[]) => {
      let st = {};
      const fired: number[] = [];
      for (const v of speeds) {
        const e = evaluatePosition("speeding", { speedKph: 100 }, st, { speedKph: v, ignition: true });
        if (e.fire) fired.push(v);
        st = e.next;
      }
      return fired;
    };
    expect(run([90, 101, 120, 99, 93, 101])).toEqual([101]); // 99/93 don't re-arm (need < 92)
    // Without position times (older callers) a slow point re-arms at once.
    expect(run([101, 91, 105])).toEqual([101, 105]);
  });

  it("speeding: once per episode; re-arms after 2 min below limit − 8 km/h, or a slow point 15 min after the alert", () => {
    const t0 = Date.parse("2026-12-10T15:00:00Z");
    // [seconds after t0, km/h]; limit 104.6 km/h (65 mph)
    const run = (points: [number, number][]) => {
      let st = {};
      const fired: number[] = [];
      for (const [s, v] of points) {
        const e = evaluatePosition("speeding", { speedKph: 104.6 }, st, { speedKph: v, ignition: true, at: new Date(t0 + s * 1000).toISOString() });
        if (e.fire) fired.push(s);
        st = e.next;
      }
      return fired;
    };
    // Truck 104, 2026-12-10: 66 mph, dips to 60 mph for a minute, 66 mph again: one alert, not two.
    expect(run([[0, 106], [60, 96], [120, 95], [180, 106], [240, 96], [300, 106]])).toEqual([0]);
    // Slow (under 96.6 km/h) for 2 minutes: a new episode.
    expect(run([[0, 106], [60, 80], [120, 80], [180, 80], [240, 106]])).toEqual([0, 240]);
    // Back up before 2 minutes: the slow timer starts again.
    expect(run([[0, 106], [60, 80], [120, 106], [150, 80], [210, 106]])).toEqual([0]);
    // Steady speeding for half an hour: still one alert.
    expect(run(Array.from({ length: 30 }, (_, i) => [i * 60, 110] as [number, number]))).toEqual([0]);
    // A slow point 15 minutes after the alert re-arms at once.
    expect(run([[0, 106], [900, 110], [960, 80], [990, 106]])).toEqual([0, 990]);
  });

  it("ignition on/off transitions; unknown ignition is ignored", () => {
    let st = evaluatePosition("ignition_on", {}, {}, { speedKph: 0, ignition: false }).next;
    expect(evaluatePosition("ignition_on", {}, st, { speedKph: 0, ignition: null }).fire).toBe(false);
    const on = evaluatePosition("ignition_on", {}, st, { speedKph: 0, ignition: true });
    expect(on.fire).toBe(true);
    st = on.next;
    expect(evaluatePosition("ignition_off", {}, st, { speedKph: 0, ignition: false }).fire).toBe(true);
  });

  it("offline fires once and re-arms when seen again", () => {
    const now = new Date("2026-09-25T12:00:00Z");
    const old = new Date("2026-09-25T10:00:00Z");
    const a = evaluateOffline({}, old, now, 90);
    expect(a.fire).toBe(true);
    expect(evaluateOffline(a.next, old, now, 90).fire).toBe(false);
    const back = evaluatePosition("device_offline", {}, a.next, { speedKph: 0, ignition: null });
    expect(back.next.offline).toBe(false);
    expect(evaluateOffline({}, new Date("2026-09-25T11:59:00Z"), now, 90).fire).toBe(false);
  });
});

describe("geofence alerts don't flap at the edge", () => {
  const yard: GeofenceShape = { kind: "circle", center: [-79.4, 43.6], radiusM: 500 };
  // ~1 m of latitude in degrees
  const north = (m: number): [number, number] => [-79.4, 43.6 + m / 111_195];
  it("geofenceSide: clearly inside, clearly outside, or undefined within 50 m of the edge", () => {
    expect(geofenceSide(north(100), yard)).toBe(true);
    expect(geofenceSide(north(480), yard)).toBeUndefined();
    expect(geofenceSide(north(520), yard)).toBeUndefined();
    expect(geofenceSide(north(600), yard)).toBe(false);
    // A small fence gets a smaller band (a fifth of its size).
    expect(geofenceSide(north(5), { kind: "circle", center: [-79.4, 43.6], radiusM: 60 })).toBe(true);
    const square: GeofenceShape = { kind: "polygon", ring: [[-79.41, 43.59], [-79.39, 43.59], [-79.39, 43.61], [-79.41, 43.61]] };
    expect(geofenceSide([-79.4, 43.6], square)).toBe(true);
    expect(geofenceSide([-79.4, 43.6101], square)).toBeUndefined(); // ~11 m outside the north edge
    expect(geofenceSide([-79.4, 43.62], square)).toBe(false);
  });
  it("a truck waiting at the gate: one enter, one leave", () => {
    let st = {};
    const fired: string[] = [];
    for (const m of [800, 520, 490, 510, 470, 300, 480, 530, 495, 700]) {
      const inside = geofenceSide(north(m), yard);
      for (const type of ["geofence_enter", "geofence_exit"] as const) {
        const e = evaluatePosition(type, {}, st, { speedKph: 5, ignition: true, inside });
        if (e.fire) fired.push(`${type}@${m}`);
        if (type === "geofence_exit") st = e.next;
      }
    }
    expect(fired).toEqual(["geofence_enter@300", "geofence_exit@700"]);
  });
});
