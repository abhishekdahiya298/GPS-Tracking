import { describe, expect, it } from "vitest";
import { checkConfig, commandPayload, healthChecks, hourlyBuckets, overallVerdict, parseParams, parseReply, replyKind, standardFile, toDiagReport, TrackerCommandSchema, type DiagReport, silenceCause, type SimEvidence } from "./tracker-diagnostics-model";

const now = Date.parse("2026-11-26T18:50:00Z");
const raw = (over: Record<string, unknown> = {}, attrs: Record<string, unknown> = {}) => ({
  deviceTime: "2026-11-26T18:49:01Z",
  fixTime: "2026-11-26T18:49:01Z",
  serverTime: "2026-11-26T18:49:03Z",
  valid: true,
  latitude: 41.6562,
  longitude: -81.2792,
  speed: 57.2,
  course: 239,
  protocol: "teltonika",
  attributes: { sat: 27, hdop: 0.5, io69: 1, power: 14.3, battery: 3.99, ignition: true, motion: true, rssi: 5, ...attrs },
  ...over
});
const report = (o: Record<string, unknown> = {}, a: Record<string, unknown> = {}) => toDiagReport(raw(o, a)) as DiagReport;

describe("toDiagReport", () => {
  it("reads Traccar's Teltonika attributes and converts knots to km/h", () => {
    const r = report();
    expect(r).toMatchObject({ fix: true, satellites: 27, hdop: 0.5, gnssState: 1, externalV: 14.3, batteryV: 3.99, ignition: true, motion: true, signal: 5, protocol: "teltonika" });
    expect(r.speedKph).toBeCloseTo(105.9, 1);
  });
  it("treats invalid or 0,0 positions as no fix and keeps command replies", () => {
    expect(report({ valid: false }).fix).toBe(false);
    expect(report({ latitude: 0, longitude: 0 }).fix).toBe(false);
    expect(report({}, { result: " GPS:0 Sat:0 " }).result).toBe("GPS:0 Sat:0");
  });
  it("leaves missing sensors as null and rejects non-positions", () => {
    const r = toDiagReport({ deviceTime: "2026-11-26T18:49:01Z", attributes: {} })!;
    expect(r).toMatchObject({ satellites: null, externalV: null, batteryV: null, signal: null, fix: false });
    expect(toDiagReport("nope")).toBeNull();
    expect(toDiagReport({ attributes: {} })).toBeNull();
  });
});

describe("parseReply", () => {
  it("splits Teltonika Key:Value replies", () => {
    expect(parseReply("GPS:0 POWER:1 Sat:0 LAT:0 LON:0 Date:1970-01-01")).toEqual([
      { key: "GPS", value: "0" },
      { key: "POWER", value: "1" },
      { key: "Sat", value: "0" },
      { key: "LAT", value: "0" },
      { key: "LON", value: "0" },
      { key: "Date", value: "1970-01-01" }
    ]);
    expect(parseReply("BatState: n/a ExtV: 156 BatV: 4041")).toEqual([
      { key: "BatState", value: "n/a" },
      { key: "ExtV", value: "156" },
      { key: "BatV", value: "4041" }
    ]);
  });
});

describe("hourlyBuckets", () => {
  it("counts reports and fixes per hour and keeps the extremes", () => {
    const rs = [report({ deviceTime: "2026-11-26T16:10:00Z" }), report({ deviceTime: "2026-11-26T16:40:00Z", valid: false }, { sat: 0, power: 0.2 }), report({ deviceTime: "2026-11-26T18:05:00Z" })];
    const b = hourlyBuckets(rs, new Date("2026-11-26T16:00:00Z"), new Date("2026-11-26T19:00:00Z"));
    expect(b).toHaveLength(3);
    expect(b[0]).toMatchObject({ reports: 2, fixes: 1, maxSatellites: 27, minExternalV: 0.2 });
    expect(b[1]).toMatchObject({ reports: 0, fixes: 0, maxSatellites: null });
    expect(b[2]).toMatchObject({ reports: 1, fixes: 1 });
  });
});

describe("health checks", () => {
  const base = { now, offlineSeconds: 3900 };
  it("a healthy truck (TRUCK-202 on 2026-11-26) is all green", () => {
    const checks = healthChecks({ ...base, lastSeenAt: "2026-11-26T18:49:03Z", lastFixAt: "2026-11-26T18:49:01Z", reports: [report()] });
    expect(checks.map((c) => c.level)).toEqual(["ok", "ok", "ok", "ok", "ok"]);
    expect(overallVerdict(checks).title).toBe("Healthy");
  });

  it("TRAILER-203: online, 0 satellites while moving, no vehicle power", () => {
    const r = report({ valid: false, latitude: 0, longitude: 0, speed: 0 }, { sat: 0, io69: 2, hdop: 100, power: 0.156, battery: 4.04, ignition: false, motion: true, rssi: 2 });
    const checks = healthChecks({ ...base, lastSeenAt: "2026-11-26T18:49:03Z", lastFixAt: "2026-11-22T23:00:00Z", reports: [r] });
    const by = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(by.connection!.level).toBe("ok");
    expect(by.gps!.level).toBe("bad");
    expect(by.gps!.value).toBe("0 satellites");
    expect(by.gps!.detail).toContain("moved or bumped while parked");
    expect(by.gps!.detail).toContain("3 d 19 h");
    expect(by.power!.level).toBe("bad");
    expect(by.battery!.level).toBe("ok");
    const v = overallVerdict(checks);
    expect(v.level).toBe("bad");
    expect(v.title).toBe("Needs attention: GPS, External power");
  });

  it("a silent tracker (TRUCK-203) shows the connection as the problem", () => {
    const checks = healthChecks({ ...base, lastSeenAt: "2026-11-22T18:38:41Z", lastFixAt: "2026-11-22T18:38:32Z", reports: [] });
    expect(checks[0]).toMatchObject({ level: "bad", value: "4 d 0 h ago" });
    expect(checks[1]!.level).toBe("unknown");
    expect(overallVerdict(checks).title).toBe("Needs attention: Connection");
  });

  it("says 'while driving' only with ignition on or speed", () => {
    const r = report({ valid: false, latitude: 0, longitude: 0, speed: 30 }, { sat: 0, io69: 2, ignition: true, motion: true });
    const checks = healthChecks({ ...base, lastSeenAt: "2026-11-26T18:49:03Z", lastFixAt: "2026-11-22T23:00:00Z", reports: [r] });
    expect(checks.find((c) => c.id === "gps")!.detail).toContain("while driving");
  });

  it("explains a silent unhooked trailer with a flat battery (TRAILER-205)", () => {
    const r = report({ deviceTime: "2026-11-26T10:00:00Z", valid: false, latitude: 0, longitude: 0, speed: 0 }, { power: 0, battery: 3.62 });
    const checks = healthChecks({ ...base, lastSeenAt: "2026-11-26T10:00:00Z", lastFixAt: null, reports: [r], isTrailer: true });
    expect(checks[0]!.level).toBe("bad");
    expect(checks[0]!.detail).toContain("3.62 V");
    expect(checks[0]!.action).toContain("hooked to a tractor");
  });

  it("flags a low internal battery and weak signal", () => {
    const checks = healthChecks({ ...base, lastSeenAt: "2026-11-26T18:49:03Z", lastFixAt: "2026-11-26T18:49:01Z", reports: [report({}, { battery: 3.4, rssi: 1 })] });
    expect(checks.find((c) => c.id === "battery")!.level).toBe("bad");
    expect(checks.find((c) => c.id === "signal")!.level).toBe("warn");
  });
});

describe("command allowlist", () => {
  it("accepts only allowlisted commands, never a setting change", () => {
    expect(TrackerCommandSchema.safeParse({ command: "getgps" }).success).toBe(true);
    expect(TrackerCommandSchema.safeParse({ command: "cpureset" }).success).toBe(true);
    expect(TrackerCommandSchema.safeParse({ command: "setparam 2004:evil.example" }).success).toBe(false);
    expect(TrackerCommandSchema.safeParse({ command: "deleterecords" }).success).toBe(false);
    expect(TrackerCommandSchema.safeParse({ command: "getparam 2001" }).success).toBe(false);
  });
});

describe("settings check (getparam)", () => {
  it("reads the FTM880 mixed format (label on the first value only)", () => {
    const real = "Param ID:2001 Value:hologram;2004:tracker.riogps.com;2005:5027;2006:0;2010:0;107:2;102:3;103:10;110:0;10050:60;10051:400;10052:15;10055:30;10000:14400";
    expect(Object.keys(parseParams(real))).toHaveLength(14);
    expect(checkConfig(real, false)!.every((r) => r.ok)).toBe(true);
    const v1 = "Param ID:2001 Value:hologram;2004:tracker.riogps.com;2005:5027;2006:0;2010:0;107:1;102:3;103:20;110:2;10050:10;10051:1000;10052:25;10055:120;10000:3600";
    const rows = checkConfig(v1, false)!;
    expect(rows.filter((r) => r.severity === "critical" && !r.ok)).toHaveLength(0);
    expect(rows.find((r) => r.id === "110")!.actual).toBe("Always");
  });
  it("reads both Teltonika reply formats", () => {
    expect(parseParams("Param ID:2001 Value:hologram Param ID:2005 Value:5027")).toEqual({ "2001": "hologram", "2005": "5027" });
    expect(parseParams("2001:hologram;2004:tracker.riogps.com;2005:5027")).toEqual({ "2001": "hologram", "2004": "tracker.riogps.com", "2005": "5027" });
  });
  it("flags a tracker that can't reach RIO (the broken v1.cfg case)", () => {
    const rows = checkConfig("2001:;2004:;2005:0;2006:0", false)!;
    expect(rows.filter((r) => r.severity === "critical" && !r.ok).map((r) => r.label)).toEqual(["APN", "Server", "Port"]);
  });
  it("passes the v2 truck config and shows words", () => {
    const rows = checkConfig("2001:hologram;2004:tracker.riogps.com;2005:5027;2006:0;2010:0;107:2;102:3;103:10;110:0;10050:60;10051:400;10052:15;10055:30;10000:14400", false)!;
    expect(rows.every((r) => r.ok)).toBe(true);
    expect(rows.find((r) => r.id === "102")!.actual).toBe("Online sleep");
  });
  it("uses the trailer standard for trailers", () => {
    const rows = checkConfig("103:10;10055:30", true)!;
    expect(rows.find((r) => r.id === "103")!.ok).toBe(false);
  });
  it("names the config file for the tracker", () => {
    expect(standardFile("FTM880", false)).toBe("RIO-GPS-FTM880-v2");
    expect(standardFile("RIO GPS 880", false)).toBe("RIO-GPS-FTM880-v2");
    expect(standardFile("RIO GPS 164", false)).toBe("RIO-GPS-FTM164-truck-v2");
    expect(standardFile("FTM164", true)).toBe("RIO-GPS-FTM164-trailer-v2");
  });
  it("recognises what a reply answers (real replies)", () => {
    expect(replyKind("FOTA Pinger triggered ").command).toBe("web_connect");
    expect(replyKind("Record triggered with high priority").command).toBe("getrecord");
    expect(replyKind("GPS:0 POWER:1 Sat:0 LAT: 0 LON: 0").command).toBe("getgps");
    expect(replyKind("Ver:3.7.3 GPS:AG3335A Hw:FTM164").command).toBe("getver");
    expect(replyKind("RTC:2026-11-27T17:29 Init:2026-11-27T17:17 UpTime:694s").command).toBe("getinfo");
    expect(replyKind("DI1:0 DI4:0 DI5:0 AIN3:19 DO1:0").command).toBe("getio");
    expect(replyKind("Param ID:2001 Value:hologram;2004:x").command).toBe("checkconfig");
    expect(replyKind("something else").command).toBeNull();
  });
  it("is null for replies that aren't settings", () => expect(checkConfig("GPS:1 Sat:10", false)).toBeNull());
  it("maps command ids to what is sent", () => {
    expect(commandPayload("getgps")).toBe("getgps");
    expect(commandPayload("checkconfig")).toMatch(/^getparam 2001;2004;2005/);
    expect(commandPayload("checkconfig").length).toBeLessThanOrEqual(160);
  });
});

describe("external power from FT-platform trackers", () => {
  it("reads io800 (mV) when Traccar has no power attribute", () => {
    const r = toDiagReport({ fixTime: "2026-11-27T10:00:00Z", serverTime: "2026-11-27T10:00:01Z", valid: true, latitude: 1, longitude: 1, attributes: { io800: 13650 } })!;
    expect(r.externalV).toBe(13.65);
  });
});

describe("parked trackers asleep are healthy", () => {
  const now = Date.parse("2026-11-28T16:00:00Z");
  const base = { at: "2026-11-28T15:57:00Z", receivedAt: "2026-11-28T15:57:01Z", latitude: null, longitude: null, speedKph: 0, course: null, hdop: null, batteryV: 3.98, signal: 4, protocol: "teltonika", result: null } as const;
  it("GPS off in Online sleep is not a GPS fault (trailer 204 case)", () => {
    const r = { ...base, fix: false, satellites: 0, gnssState: 0, externalV: 0, ignition: false, motion: false } as unknown as DiagReport;
    const checks = healthChecks({ now, lastSeenAt: "2026-11-28T15:57:01Z", reports: [r], lastFixAt: "2026-11-27T19:59:00Z", offlineSeconds: 16_200, isTrailer: true });
    expect(checks.find((c) => c.id === "gps")).toMatchObject({ level: "ok", value: "Asleep" });
    expect(checks.find((c) => c.id === "power")).toMatchObject({ level: "ok", value: "Unhooked" });
  });
  it("still flags a GPS that is on but finds nothing while moving (trailer 203 before 3.7.3)", () => {
    const r = { ...base, fix: false, satellites: 0, gnssState: 2, externalV: 14.1, ignition: true, motion: true } as unknown as DiagReport;
    const checks = healthChecks({ now, lastSeenAt: "2026-11-28T15:57:01Z", reports: [r], lastFixAt: "2026-11-22T21:00:00Z", offlineSeconds: 16_200, isTrailer: true });
    expect(checks.find((c) => c.id === "gps")!.level).toBe("bad");
  });
  it("a truck with no power is a problem", () => {
    const r = { ...base, fix: true, satellites: 20, gnssState: 1, externalV: 0.2, ignition: false, motion: false } as unknown as DiagReport;
    const checks = healthChecks({ now, lastSeenAt: "2026-11-28T15:57:01Z", reports: [r], lastFixAt: "2026-11-28T15:57:00Z", offlineSeconds: 16_200, isTrailer: false });
    expect(checks.find((c) => c.id === "power")!.level).toBe("bad");
  });

  const at = (v: number, trailer = false) =>
    healthChecks({ now, lastSeenAt: "2026-11-28T15:57:01Z", reports: [{ ...base, fix: true, satellites: 20, gnssState: 1, externalV: v, ignition: false, motion: false } as unknown as DiagReport], lastFixAt: "2026-11-28T15:57:00Z", offlineSeconds: 16_200, isTrailer: trailer }).find((c) => c.id === "power")!;
  it("warns about a low truck battery (Truck 205 at 8.3 V)", () => {
    expect(at(8.3)).toMatchObject({ level: "warn" });
    expect(at(8.3).detail).toContain("Truck battery low");
  });
  it("tells engine running from engine off", () => {
    expect(at(14.2).detail).toContain("Engine running");
    expect(at(12.6)).toMatchObject({ level: "ok" });
    expect(at(12.6).detail).toContain("Engine off");
  });
  it("a hooked trailer at 10.2 V is fine (powered by the tractor)", () => {
    expect(at(10.2, true)).toMatchObject({ level: "ok" });
  });
});

describe("parked and asleep look the same for every tracker", () => {
  const now = Date.parse("2026-11-28T16:00:00Z");
  const base = { at: "2026-11-28T15:57:00Z", receivedAt: "2026-11-28T15:57:01Z", latitude: null, longitude: null, speedKph: 0, course: null, hdop: null, batteryV: 3.98, signal: 4, protocol: "teltonika", result: null, satellites: 0, externalV: 12.6, ignition: false } as const;
  it("counts asleep reports apart from GPS problems in the hour strip", () => {
    const asleep = { ...base, at: "2026-11-28T15:10:00Z", fix: false, gnssState: 0, motion: false } as unknown as DiagReport;
    const fault = { ...base, at: "2026-11-28T15:20:00Z", fix: false, gnssState: 2, motion: true } as unknown as DiagReport;
    const [b] = hourlyBuckets([asleep, fault], new Date("2026-11-28T15:00:00Z"), new Date("2026-11-28T16:00:00Z"));
    expect(b).toMatchObject({ reports: 2, fixes: 0, asleep: 1 });
  });
  it("says a parked tracker checks in every 4 hours", () => {
    const r = { ...base, at: "2026-11-28T13:00:00Z", fix: true, satellites: 30, gnssState: 1, speedKph: 0 } as unknown as DiagReport;
    const c = healthChecks({ now, lastSeenAt: new Date(now - 3 * 3_600_000).toISOString(), reports: [r], lastFixAt: r.at, offlineSeconds: 16_200, isTrailer: false })[0]!;
    expect(c.level).toBe("ok");
    expect(c.detail).toContain("every 4 hours");
  });
});

describe("moving means moving after the last fix", () => {
  it("doesn't say 'while moving' for a parked trailer that drove yesterday", () => {
    const now = Date.parse("2026-11-28T16:00:00Z");
    const mk = (at: string, o: Partial<DiagReport>) => ({ at, receivedAt: at, latitude: null, longitude: null, speedKph: 0, course: null, hdop: null, batteryV: 4, signal: 4, protocol: "teltonika", result: null, fix: false, satellites: 0, gnssState: 2, externalV: 0, ignition: false, motion: false, ...o }) as unknown as DiagReport;
    const reports = [mk("2026-11-27T19:55:00Z", { fix: true, satellites: 20, gnssState: 1, motion: true, latitude: 1, longitude: 1 }), mk("2026-11-27T19:59:00Z", { fix: true, satellites: 23, gnssState: 1, latitude: 1, longitude: 1 }), mk("2026-11-28T15:57:00Z", {})];
    const gps = healthChecks({ now, lastSeenAt: "2026-11-28T15:57:01Z", reports, lastFixAt: "2026-11-27T19:59:00Z", offlineSeconds: 16_200, isTrailer: true }).find((c) => c.id === "gps")!;
    expect(gps.detail).not.toMatch(/moving/);
  });
});


describe("why a tracker went silent (real cases, 9 Dec 2026)", () => {
  const now = Date.parse("2026-12-09T04:30:00Z");
  const rep = (at: string, over: Partial<DiagReport>): DiagReport => ({ at, receivedAt: at, fix: true, latitude: 34.5, longitude: -117.2, speedKph: 0, course: null, satellites: 30, hdop: null, gnssState: 1, externalV: 12.6, batteryV: 4.0, ignition: false, motion: false, signal: 4, result: null, protocol: "teltonika", ...over });
  const cause = (reports: DiagReport[], sim: SimEvidence | null, isTrailer = false) => silenceCause({ now, lastSeenAt: reports[reports.length - 1]!.at, reports, lastFixAt: null, offlineSeconds: 16_200, isTrailer, sim });
  const noSim: SimEvidence = { status: "active", sessions: 0, bytes: 0, lastSessionAt: null, network: null };

  it("TRUCK-202: driving with full power, SIM still connecting with 0 bytes → stuck tracker, restart by SMS", () => {
    const c = cause([rep("2026-12-08T03:41:00Z", { speedKph: 93, ignition: true, externalV: 14.32 }), rep("2026-12-08T03:42:04Z", { speedKph: 99, ignition: true, externalV: 14.32 })], { status: "active", sessions: 14, bytes: 0, lastSessionAt: "2026-12-09T03:02:54Z", network: "T-Mobile USA, Inc" });
    expect(c.detail).toContain("driving at 99 km/h");
    expect(c.detail).toContain("not a power problem");
    expect(c.detail).toContain("14 sessions");
    expect(c.detail).toContain("stuck");
    expect(c.action).toContain("cpureset");
    expect(c.action).toContain("ONE space");
  });

  it("TRUCK-205: truck battery ran flat and died", () => {
    const c = cause([rep("2026-12-03T13:58:00Z", { externalV: 8.3 }), rep("2026-12-03T17:58:00Z", { externalV: 7.1 }), rep("2026-12-03T21:58:00Z", { externalV: 6.0 })], noSim);
    expect(c.detail).toContain("power to the tracker was gone");
    expect(c.detail).toContain("6.0 V");
    expect(c.action).toContain("truck battery");
  });

  it("a truck battery that was falling but not yet cut", () => {
    const c = cause([rep("2026-12-03T13:58:00Z", { externalV: 11.6 }), rep("2026-12-03T21:58:00Z", { externalV: 9.2 })], null);
    expect(c.detail).toContain("running flat (11.6 V down to 9.2 V)");
    expect(c.action).toContain("Charge or replace");
  });

  it("TRUCK-15: no truck power and its own battery nearly empty", () => {
    const c = cause([rep("2026-12-07T10:22:00Z", { externalV: 0, batteryV: 3.618 }), rep("2026-12-07T11:22:00Z", { externalV: 0, batteryV: 3.604 })], noSim);
    expect(c.detail).toContain("0.0 V");
    expect(c.detail).toContain("nearly empty (3.60 V)");
  });

  it("parked with power, SIM never connected since: off, unplugged or no coverage", () => {
    const c = cause([rep("2026-12-05T10:36:00Z", {})], noSim);
    expect(c.detail).toContain("parked with truck power fine (12.6 V)");
    expect(c.detail).toContain("has not connected to any mobile network");
    expect(c.action).toContain("plugged in");
  });

  it("a paused SIM, a tracker talking to another server, and no SIM information", () => {
    expect(cause([rep("2026-12-05T10:36:00Z", {})], { ...noSim, status: "suspended" }).action).toContain("Resume the SIM");
    expect(cause([rep("2026-12-05T10:36:00Z", {})], { status: "active", sessions: 9, bytes: 480_000, lastSessionAt: null, network: null }).detail).toContain("server settings");
    expect(cause([rep("2026-12-05T10:36:00Z", { speedKph: 80, ignition: true, externalV: 14 })], null).action).toContain("0 bytes");
  });

  it("an unhooked trailer whose battery still had charge should have kept checking in", () => {
    const c = cause([rep("2026-12-05T10:36:00Z", { externalV: 0, batteryV: 3.95 })], { status: "active", sessions: 6, bytes: 0, lastSessionAt: null, network: null }, true);
    expect(c.detail).toContain("unhooked");
    expect(c.action).toContain("cpureset");
  });

  it("cards show last known values when the time range was empty", () => {
    const reports = [rep("2026-12-03T21:58:00Z", { externalV: 6.0 })];
    const checks = healthChecks({ now, lastSeenAt: reports[0]!.at, reports, lastFixAt: reports[0]!.at, offlineSeconds: 16_200, beforeSilence: true, sim: noSim });
    expect(checks[0]).toMatchObject({ id: "connection", level: "bad" });
    expect(checks[0]!.action).toContain("truck battery");
    expect(checks.find((c) => c.id === "gps")).toMatchObject({ level: "unknown", value: "30 satellites" });
    expect(checks.find((c) => c.id === "gps")!.detail).toContain("Last known, 5 d");
    expect(checks.find((c) => c.id === "power")).toMatchObject({ level: "bad", value: "6.0 V" });
    expect(overallVerdict(checks).action).toContain("truck battery");
  });
});

describe("driving with no truck power (TRUCK-08, TRUCK-15, Dec 2026)", () => {
  const now = Date.parse("2026-12-10T19:00:00Z");
  const rep = (at: string, over: Partial<DiagReport>): DiagReport => ({ at, receivedAt: at, fix: true, latitude: 41, longitude: -83, speedKph: 0, course: null, satellites: 20, hdop: null, gnssState: 1, externalV: 0, batteryV: 3.9, ignition: false, motion: false, signal: 4, result: null, protocol: "teltonika", ...over });

  it("silent after driving at 0 V: the wire or fuse, not the truck battery", () => {
    const reports = [rep("2026-12-05T07:30:00Z", { speedKph: 105, motion: true }), rep("2026-12-05T10:36:00Z", { batteryV: 3.6 })];
    const c = silenceCause({ now, lastSeenAt: reports[1]!.at, reports, lastFixAt: reports[1]!.at, offlineSeconds: 16_200, isTrailer: false, sim: null });
    expect(c.detail).toContain("drove with no power from the truck");
    expect(c.action).toContain("constant power");
  });

  it("while it still reports, the power card says it is driving unpowered", () => {
    const reports = [rep(new Date(now - 60_000).toISOString(), { speedKph: 104, motion: true })];
    const checks = healthChecks({ now, lastSeenAt: reports[0]!.at, reports, lastFixAt: reports[0]!.at, offlineSeconds: 16_200, sim: null });
    expect(checks.find((c) => c.id === "power")).toMatchObject({ level: "bad", value: "0.0 V while driving" });
  });

  it("standing at 0 V keeps the old advice (battery switch, flat battery, wire)", () => {
    const reports = [rep("2026-12-03T21:58:00Z", { externalV: 0 })];
    const c = silenceCause({ now, lastSeenAt: reports[0]!.at, reports, lastFixAt: reports[0]!.at, offlineSeconds: 16_200, isTrailer: false, sim: null });
    expect(c.action).toContain("truck battery");
  });
});

