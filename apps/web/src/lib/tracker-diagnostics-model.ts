/**
 * Tracker diagnostics (Platform console): turns Traccar's raw stored reports into what a person
 * needs when a tracker misbehaves. Pure functions only (no I/O), shared by the server and page.
 *
 * Traccar keeps every report, including the ones RIO drops (no GNSS fix, 0,0), with the
 * device's sensor values. Attribute names are Traccar's (Teltonika decoder):
 * sat = satellites in use, hdop/pdop = GPS accuracy, io69 = GNSS state, power = external
 * voltage (V), battery = internal battery (V), rssi = cell signal 0..5, result = command reply.
 */
import { DRIVING_KPH, POWER_CUT_VOLTS, externalPowerVolts } from "@rio-gps/core/freshness";
import { correctClock } from "@rio-gps/core/gps";
import { z } from "zod";

/**
 * Teltonika commands the console may send (FTM880/FTM164 SMS/GPRS command list). "read" ones only
 * ask; "action" ones do something harmless on purpose (fresh position, FOTA check-in, restart) and
 * the page confirms first. Nothing here changes the tracker's settings.
 */
export const CONFIG_PARAMS = ["2001", "2004", "2005", "2006", "2010", "107", "102", "103", "110", "10050", "10051", "10052", "10055", "10000"] as const;
export const TRACKER_COMMANDS = [
  { id: "getgps", label: "GPS status", explains: "Satellites, fix, position and GPS time", kind: "read" },
  { id: "checkconfig", label: "Check settings", explains: "APN, server, intervals and sleep, compared with the RIO standard", kind: "read", data: `getparam ${CONFIG_PARAMS.join(";")}` },
  { id: "battery", label: "Power and battery", explains: "Vehicle voltage and internal battery", kind: "read" },
  { id: "getinfo", label: "Device info", explains: "Start time, uptime, GNSS state, time without GPS", kind: "read" },
  { id: "getstatus", label: "Network", explains: "Data link, operator, signal, roaming", kind: "read" },
  { id: "getops", label: "Networks nearby", explains: "Mobile networks the tracker can see", kind: "read" },
  { id: "getver", label: "Firmware", explains: "Firmware, GPS chip and hardware version", kind: "read" },
  { id: "getio", label: "Inputs and outputs", explains: "Digital and analog inputs, outputs", kind: "read" },
  { id: "getrecord", label: "Locate now", explains: "Sends a fresh position and uploads anything stored", kind: "action" },
  { id: "web_connect", label: "Install FOTA task now", explains: "Checks in with FOTA WEB so a pending config or firmware installs", kind: "action", confirm: "The tracker connects to FOTA WEB now and installs any pending task (it may restart). Continue?" },
  { id: "cpureset", label: "Restart tracker", explains: "Reboots the tracker; it reconnects in about a minute", kind: "action", confirm: "Restart this tracker? It goes offline for about a minute and does not reply." }
] as const satisfies ReadonlyArray<{ id: string; label: string; explains: string; kind: "read" | "action"; data?: string; confirm?: string }>;
export type TrackerCommandId = (typeof TRACKER_COMMANDS)[number]["id"];
/** What is actually sent to the tracker for a command id. */
export function commandPayload(id: TrackerCommandId): string {
  const c = TRACKER_COMMANDS.find((x) => x.id === id)!;
  return "data" in c && c.data ? c.data : c.id;
}
export const TrackerCommandSchema = z.object({ command: z.enum(TRACKER_COMMANDS.map((c) => c.id) as [TrackerCommandId, ...TrackerCommandId[]]) });

/** One report as the page shows it. Missing sensor values stay null ("not reported"). */
export interface DiagReport {
  /** When the tracker recorded it (device clock). */
  at: string;
  /** When our server received it. */
  receivedAt: string;
  /** A usable GNSS position (valid flag set and not 0,0). */
  fix: boolean;
  latitude: number;
  longitude: number;
  speedKph: number;
  course: number | null;
  satellites: number | null;
  hdop: number | null;
  /** Teltonika io69: 0 off, 1 on with fix, 2 on without fix, 3 sleeping. */
  gnssState: number | null;
  externalV: number | null;
  batteryV: number | null;
  ignition: boolean | null;
  motion: boolean | null;
  /** Cell signal 0..5. */
  signal: number | null;
  /** Reply to a command, when this report carries one. */
  result: string | null;
  protocol: string | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

const RawPosition = z.object({
  deviceTime: z.string().optional(),
  fixTime: z.string().optional(),
  serverTime: z.string().optional(),
  valid: z.boolean().optional(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  speed: z.number().optional(),
  course: z.number().optional(),
  protocol: z.string().optional(),
  attributes: z.record(z.unknown()).optional()
});

/** One Traccar position → DiagReport; null when it isn't a position at all. */
export function toDiagReport(raw: unknown): DiagReport | null {
  const p = RawPosition.safeParse(raw);
  if (!p.success) return null;
  const d = p.data;
  const stamped = d.deviceTime ?? d.fixTime ?? d.serverTime;
  if (!stamped) return null;
  // A tracker clock set to another zone makes records look hours in the future (see correctClock).
  const at = d.serverTime ? correctClock(new Date(stamped), new Date(d.serverTime)).toISOString() : stamped;
  const a = d.attributes ?? {};
  const lat = d.latitude ?? 0;
  const lon = d.longitude ?? 0;
  const result = typeof a.result === "string" && a.result.trim() ? a.result.trim() : null;
  return {
    at,
    receivedAt: d.serverTime ?? at,
    fix: d.valid === true && !(lat === 0 && lon === 0),
    latitude: lat,
    longitude: lon,
    speedKph: Math.round((d.speed ?? 0) * 1.852 * 10) / 10,
    course: num(d.course),
    satellites: num(a.sat),
    hdop: num(a.hdop),
    gnssState: num(a.io69),
    externalV: externalPowerVolts(a),
    batteryV: num(a.battery),
    ignition: bool(a.ignition),
    motion: bool(a.motion),
    signal: num(a.rssi),
    result,
    protocol: d.protocol ?? null
  };
}

/** Teltonika command replies are "Key:Value Key:Value …": split into pairs for display. */
export function parseReply(text: string): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  const re = /([A-Za-z][A-Za-z0-9 ]{0,20}?):\s*(\S+)/g;
  for (const m of text.matchAll(re)) out.push({ key: m[1]!.trim(), value: m[2]! });
  return out;
}

export interface HourBucket {
  /** Start of the hour (ISO). */
  start: string;
  reports: number;
  fixes: number;
  /** Reports sent asleep: GPS switched off to save battery while parked (no position by design). */
  asleep: number;
  maxSatellites: number | null;
  minExternalV: number | null;
  minBatteryV: number | null;
}

/** A report sent in online sleep: no fix because the GPS is switched off on purpose (parked). */
export function isAsleep(r: DiagReport): boolean {
  return !r.fix && r.gnssState === 0 && r.motion !== true;
}

/** Reports per hour over [from, to): what the timeline strip and charts draw. */
export function hourlyBuckets(reports: DiagReport[], from: Date, to: Date): HourBucket[] {
  const HOUR = 3_600_000;
  const first = Math.floor(from.getTime() / HOUR) * HOUR;
  const n = Math.max(1, Math.ceil((to.getTime() - first) / HOUR));
  const buckets: HourBucket[] = Array.from({ length: n }, (_, i) => ({ start: new Date(first + i * HOUR).toISOString(), reports: 0, fixes: 0, asleep: 0, maxSatellites: null, minExternalV: null, minBatteryV: null }));
  for (const r of reports) {
    const i = Math.floor((Date.parse(r.at) - first) / HOUR);
    const b = buckets[i];
    if (!b) continue;
    b.reports++;
    if (r.fix) b.fixes++;
    else if (isAsleep(r)) b.asleep++;
    if (r.satellites !== null) b.maxSatellites = Math.max(b.maxSatellites ?? 0, r.satellites);
    if (r.externalV !== null) b.minExternalV = b.minExternalV === null ? r.externalV : Math.min(b.minExternalV, r.externalV);
    if (r.batteryV !== null) b.minBatteryV = b.minBatteryV === null ? r.batteryV : Math.min(b.minBatteryV, r.batteryV);
  }
  return buckets;
}

export type Level = "ok" | "warn" | "bad" | "unknown";

/** One health check card: a level, a short value and a plain sentence. */
export interface HealthCheck {
  id: "connection" | "gps" | "power" | "battery" | "signal";
  label: string;
  level: Level;
  value: string;
  detail: string;
  /** What to do about it, when there is something to do. */
  action?: string;
}

/** What the SIM provider saw from this SIM since the tracker went silent. */
export interface SimEvidence {
  /** The SIM's state at the provider (RIO's words: active, suspended, cancelled, inventory). */
  status: string | null;
  /** Data sessions that started or were open after the last report. */
  sessions: number;
  /** Bytes in those sessions. */
  bytes: number;
  /** End of the newest session (ISO), or its start when it is still open. */
  lastSessionAt: string | null;
  /** Mobile network of the newest session ("Verizon Wireless"). */
  network: string | null;
}

export interface DiagnoseInput {
  now: number;
  /** RIO's last_seen (any report, fix or not). */
  lastSeenAt: string | null;
  /** Reports in the window, oldest first. */
  reports: DiagReport[];
  /** Newest usable fix RIO knows (may be older than the window). */
  lastFixAt: string | null;
  offlineSeconds: number;
  /** Trailers have no power of their own when unhooked; 0 V is normal for them. */
  isTrailer?: boolean;
  /**
   * True when `reports` are the last ones before the tracker went silent (the time range itself
   * was empty): the cards then show last known values.
   */
  beforeSilence?: boolean;
  /** SIM provider's view since the silence began (null: not available). */
  sim?: SimEvidence | null;
}

/** Voltage under which a vehicle's external power counts as cut. */
export const EXTERNAL_POWER_MIN_V = POWER_CUT_VOLTS;
/** 12 V vehicle battery: below this with the engine off it is low (a healthy one rests at 12.4–12.7 V). */
export const VEHICLE_BATTERY_LOW_V = 11.8;
/** At or above this the engine is running and charging the battery. */
export const CHARGING_V = 13.2;
/** How often a parked tracker checks in (RIO standard configs: 14400 s). */
export const PARKED_REPORT_MS = 4 * 3_600_000;
/** Internal battery voltage under which it is running low (Li-ion, ~20 %). */
export const BATTERY_LOW_V = 3.6;
/** How long without a fix while reporting before GPS counts as failing. */
export const NO_FIX_ALERT_MS = 30 * 60_000;

/** "just now", "5 min ago", "2 d 3 h ago" (never "just now ago"). */
export function agoText(ms: number): string {
  const a = ago(ms);
  return a === "just now" ? a : `${a} ago`;
}

export function ago(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${m % 60 ? `${m % 60} min` : ""}`.trim();
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

const volts = (v: number) => `${v.toFixed(1)} V`;

/**
 * Why a tracker stopped reporting, from its last reports and what the SIM provider has seen since.
 * Power first (the usual cause), then what it was doing, then the SIM:
 * - truck power gone or running flat → the tracker's own battery ran out
 * - it had power → the SIM still connects but sends nothing (tracker stuck: restart by SMS),
 *   the SIM is paused, or the SIM hasn't connected at all (off, removed, no coverage)
 */
export function silenceCause(input: DiagnoseInput): { level: Level; detail: string; action?: string } {
  const real = input.reports.filter((r) => r.result === null);
  const last = real[real.length - 1] ?? null;
  const lastOf = (pick: (r: DiagReport) => number | null) => {
    for (let i = real.length - 1; i >= 0; i--) {
      const v = pick(real[i]!);
      if (v !== null) return v;
    }
    return null;
  };
  const ext = lastOf((r) => r.externalV);
  const bat = lastOf((r) => r.batteryV);
  const firstExt = real.find((r) => r.externalV !== null)?.externalV ?? null;
  const batteryNote = bat !== null ? (bat < 3.7 ? ` Its own battery was nearly empty (${bat.toFixed(2)} V).` : ` Its own battery was at ${bat.toFixed(2)} V, which lasts a day or two without power.`) : "";
  const sim = input.sim ?? null;
  const silentMs = input.lastSeenAt ? input.now - Date.parse(input.lastSeenAt) : 0;

  if (input.isTrailer) {
    if (ext !== null && ext < EXTERNAL_POWER_MIN_V)
      return bat !== null && bat < 3.7
        ? { level: "bad", detail: `Not reporting. The trailer is unhooked and the tracker's own battery ran down (${bat.toFixed(2)} V).`, action: "It reports again by itself once the trailer is hooked to a tractor for a few hours." }
        : { level: "bad", detail: `Not reporting. The trailer was unhooked at its last report${bat !== null ? ` with its battery at ${bat.toFixed(2)} V` : ""}; it should still check in every 4 hours.`, action: simAction(sim, silentMs) ?? "If it stays silent, hook it to a tractor to charge it, then check its settings." };
  } else if (ext !== null && ext < EXTERNAL_POWER_MIN_V && real.some((r) => r.externalV !== null && r.externalV < EXTERNAL_POWER_MIN_V && r.speedKph >= DRIVING_KPH)) {
    // It drove with no truck power: the engine was running, so it is the wiring, not the battery.
    return {
      level: "bad",
      detail: `Not reporting. The tracker drove with no power from the truck (${volts(ext)} while driving), so its power wire or fuse is not connected. It ran on its own battery until that was empty.${batteryNote}`,
      action: "Connect the tracker to constant power (+) and ground (−) with a fuse, not to a switched or accessory circuit. It reports again by itself once it has power."
    };
  } else if (ext !== null && ext < EXTERNAL_POWER_MIN_V) {
    return {
      level: "bad",
      detail: `Not reporting. The truck's power to the tracker was gone at its last report (${volts(ext)}), so the tracker ran on its own battery until that was empty.${batteryNote}`,
      action: "Check the truck battery, the battery switch and the tracker's power wire. It reports again by itself once it has power."
    };
  } else if (ext !== null && ext < VEHICLE_BATTERY_LOW_V) {
    const falling = firstExt !== null && firstExt - ext >= 0.3;
    return {
      level: "bad",
      detail: `Not reporting. The truck battery was ${falling ? `running flat (${volts(firstExt!)} down to ${volts(ext)})` : `low (${volts(ext)})`} at its last reports, so it has most likely died and taken the tracker with it.${batteryNote}`,
      action: "Charge or replace the truck battery and look for what drains it while parked. The tracker reports again by itself once it has power."
    };
  }

  // It had power (or the voltage is unknown): look at what it was doing and at the SIM.
  const driving = last !== null && (last.speedKph >= 5 || last.ignition === true);
  const source = input.isTrailer ? "tractor" : "truck";
  const what = !last
    ? "Not reporting."
    : driving
      ? `Not reporting. It stopped ${last.speedKph >= 5 ? `while driving at ${Math.round(last.speedKph)} km/h` : "with the engine running"}${ext !== null ? ` with full ${source} power (${volts(ext)})` : ""}, so this is not a power problem.`
      : `Not reporting. At its last report it was ${input.isTrailer ? "hooked and standing" : "parked"}${ext !== null ? ` with ${source} power fine (${volts(ext)})` : ""}.`;
  if (sim?.status === "suspended" || sim?.status === "cancelled")
    return { level: "bad", detail: `${what} Its SIM is ${sim.status === "suspended" ? "paused" : "closed"} at the SIM provider, so it has no data connection.`, action: sim.status === "suspended" ? "Resume the SIM at the SIM provider. The tracker reconnects by itself." : "Put an active SIM in the tracker." };
  if (sim && sim.sessions > 0 && sim.bytes < 2_000)
    return {
      level: "bad",
      detail: `${what} Its SIM is still connecting to the mobile network (${sim.sessions} session${sim.sessions === 1 ? "" : "s"} since${sim.network ? `, last on ${sim.network}` : ""}) but has sent ${sim.bytes === 0 ? "no data at all" : "almost no data"}: the tracker is switched on and stuck.`,
      action: "Restart it by SMS from the SIM provider: send “ cpureset” with ONE space in front (or the SMS password, a space, then cpureset, if the settings file has a password). Two spaces do not work. It reconnects in about a minute and uploads the positions it stored. Pulling the fuse does not restart it: it has its own battery."
    };
  if (sim && sim.sessions > 0)
    return {
      level: "bad",
      detail: `${what} Its SIM is online and has used data since (${Math.round(sim.bytes / 1000)} KB), but nothing reached RIO: its server settings (APN, tracker.riogps.com, port) are wrong, or it is talking to another server.`,
      action: "Run “Check settings” as soon as it answers, or push the RIO settings file again in FOTA WEB."
    };
  if (sim && sim.sessions === 0)
    return {
      level: "bad",
      detail: `${what} Its SIM has not connected to any mobile network since. ${driving && silentMs < 2 * 3_600_000 ? "It is probably driving through an area without coverage; it stores its points and uploads them later." : "The tracker is switched off, unplugged, damaged, or in a place with no coverage at all."}`,
      action: driving && silentMs < 2 * 3_600_000 ? undefined : "Ask the driver or the yard to check that the tracker is still plugged in and its light blinks."
    };
  return {
    level: "bad",
    detail: `${what} ${driving ? "That points to lost mobile coverage, a stuck tracker or a SIM problem." : "Either the battery switch was turned off after that report, or the tracker or its SIM has a fault."}`,
    action: "Check the SIM's sessions at the SIM provider: sessions with 0 bytes mean the tracker is stuck (restart by SMS “cpureset”); no sessions mean it is off or out of coverage."
  };
}

function simAction(sim: SimEvidence | null, _silentMs: number): string | undefined {
  if (!sim) return undefined;
  if (sim.status === "suspended") return "Its SIM is paused at the SIM provider: resume it.";
  if (sim.sessions > 0 && sim.bytes < 2_000) return "Its SIM still connects but sends nothing: restart the tracker by SMS “cpureset” from the SIM provider.";
  return undefined;
}

/** The five health checks, each with a plain-language explanation. */
export function healthChecks(input: DiagnoseInput): HealthCheck[] {
  const { now, reports } = input;
  // Newest real report (a command reply is stored as a position carrying only the reply text).
  const latest = [...reports].reverse().find((r) => r.result === null) ?? null;
  const seenMs = input.lastSeenAt ? now - Date.parse(input.lastSeenAt) : null;
  const online = seenMs !== null && seenMs <= input.offlineSeconds * 1000;

  const cause = !online && seenMs !== null ? silenceCause(input) : null;
  const connection: HealthCheck =
    seenMs === null
      ? { id: "connection", label: "Connection", level: "unknown", value: "Never", detail: "This tracker has never reported to RIO." }
      : online
        ? {
            id: "connection",
            label: "Connection",
            level: "ok",
            value: agoText(seenMs),
            detail:
              seenMs > 20 * 60_000 && (latest?.speedKph ?? 0) < 5
                ? `Parked: it checks in every 4 hours to save data and battery${seenMs < PARKED_REPORT_MS ? `, next within about ${ago(PARKED_REPORT_MS - seenMs)}` : ""}. It reports at once when it moves.`
                : "Reporting normally to the server."
          }
        : { id: "connection", label: "Connection", level: cause!.level, value: agoText(seenMs), detail: cause!.detail, action: cause!.action };

  const fixMs = input.lastFixAt ? now - Date.parse(input.lastFixAt) : null;
  let gps: HealthCheck;
  if (!latest) gps = { id: "gps", label: "GPS", level: "unknown", value: "No data", detail: "No reports in this time range." };
  else if (!latest.fix && latest.gnssState === 0 && latest.motion !== true && online) {
    // Online sleep: GPS is switched off while parked to save battery; reports carry no position.
    gps = {
      id: "gps",
      label: "GPS",
      level: "ok",
      value: "Asleep",
      detail: `GPS is off while parked to save battery (Online sleep)${fixMs !== null ? `. Last position ${ago(fixMs)} ago` : ""}. It wakes as soon as the vehicle moves.`
    };
  } else if (latest.fix) {
    gps = { id: "gps", label: "GPS", level: "ok", value: latest.satellites !== null ? `${latest.satellites} satellites` : "Fix", detail: "Has a valid position." };
  } else {
    const sats = latest.satellites ?? 0;
    const since = fixMs !== null ? `for ${ago(fixMs)}` : "in this time range";
    // Only reports after its last fix count (older driving doesn't). Driving = ignition on or speed;
    // motion alone is the accelerometer (a parked trailer bumped or shaken wakes up too).
    const sinceFix = (input.lastFixAt ? reports.filter((r) => r.result === null && r.at > input.lastFixAt!) : reports).slice(-30);
    const driving = sinceFix.some((r) => r.ignition === true || r.speedKph >= 5);
    const bumped = !driving && sinceFix.some((r) => r.motion === true);
    const context = driving ? " while driving" : bumped ? ". It keeps waking up when moved or bumped while parked, but finds no satellites" : "";
    gps = {
      id: "gps",
      label: "GPS",
      level: fixMs === null || fixMs > NO_FIX_ALERT_MS ? "bad" : "warn",
      value: `${sats} satellites`,
      detail: `No GPS position ${since}${context}. Usually the unit is covered or under metal (indoors, under a load), or its GPS part has failed.`
    };
  }

  const vReport = [...reports].reverse().find((r) => r.externalV !== null) ?? null;
  const v = vReport?.externalV ?? null;
  // Driving with no truck power: the engine runs, so it is the tracker's wire or fuse, not the battery.
  const drivingUnpowered = !input.isTrailer && v !== null && v < EXTERNAL_POWER_MIN_V && (vReport?.speedKph ?? 0) >= DRIVING_KPH;
  const power: HealthCheck =
    v === null
      ? { id: "power", label: "External power", level: "unknown", value: "Not reported", detail: "Not in the tracker's reports. Use the Power and battery command." }
      : v < EXTERNAL_POWER_MIN_V && input.isTrailer
        ? { id: "power", label: "External power", level: "ok", value: "Unhooked", detail: "No power from a tractor: running on its own battery. Normal for a parked trailer." }
        : input.isTrailer
          ? { id: "power", label: "External power", level: "ok", value: `${v.toFixed(1)} V`, detail: "Hooked: powered by the tractor and charging its battery." }
          : drivingUnpowered
            ? { id: "power", label: "External power", level: "bad", value: `${v.toFixed(1)} V while driving`, detail: "The truck is driving but the tracker gets no power from it: its power wire or fuse is not connected (or wired to a circuit that is off). It is running on its own battery and will stop within a day. Connect it to constant power (+) and ground (−) with a fuse." }
          : v < EXTERNAL_POWER_MIN_V
            ? { id: "power", label: "External power", level: "bad", value: `${v.toFixed(1)} V`, detail: "Almost no power from the truck: its battery is switched off (isolator), flat, or the tracker's power wire is loose. The tracker is running on its own battery." }
            : v < VEHICLE_BATTERY_LOW_V
              ? { id: "power", label: "External power", level: "warn", value: `${v.toFixed(1)} V`, detail: `Truck battery low: a healthy 12 V battery rests at 12.4–12.7 V. At ${v.toFixed(1)} V it may not start the engine; check the battery and what is draining it.` }
              : v >= CHARGING_V
                ? { id: "power", label: "External power", level: "ok", value: `${v.toFixed(1)} V`, detail: "Engine running: the truck is charging its battery." }
                : { id: "power", label: "External power", level: "ok", value: `${v.toFixed(1)} V`, detail: "Engine off, truck battery fine." };

  const b = [...reports].reverse().find((r) => r.batteryV !== null)?.batteryV ?? null;
  const battery: HealthCheck =
    b === null
      ? { id: "battery", label: "Internal battery", level: "unknown", value: "Not reported", detail: "Not in the tracker's reports." }
      : b < BATTERY_LOW_V
        ? { id: "battery", label: "Internal battery", level: "bad", value: `${b.toFixed(2)} V`, detail: "Low. Without vehicle power it will switch off soon." }
        : { id: "battery", label: "Internal battery", level: "ok", value: `${b.toFixed(2)} V`, detail: "Charged enough." };

  const s = [...reports].reverse().find((r) => r.signal !== null)?.signal ?? null;
  const signal: HealthCheck =
    s === null
      ? { id: "signal", label: "Cell signal", level: "unknown", value: "Not reported", detail: "Not in the tracker's reports." }
      : s <= 1
        ? { id: "signal", label: "Cell signal", level: "warn", value: `${s} of 5`, detail: "Weak. Reports may be delayed." }
        : { id: "signal", label: "Cell signal", level: "ok", value: `${s} of 5`, detail: "Good enough to report." };

  const cards = [connection, gps, power, battery, signal];
  // The time range was empty: the values are the last ones before it went silent, not "now".
  if (input.beforeSilence && !online)
    return cards.map((c) => (c.id === "connection" || c.level === "unknown" ? c : { ...c, level: c.level === "ok" ? ("unknown" as Level) : c.level, detail: `Last known, ${latest ? agoText(now - Date.parse(latest.at)) : "before it went silent"}. ${c.detail}` }));
  return cards;
}

/** One-line summary for the top of the page: the worst finding, or "healthy". */
export function overallVerdict(checks: HealthCheck[]): { level: Level; title: string; detail: string; action?: string } {
  const bad = checks.filter((c) => c.level === "bad");
  const warn = checks.filter((c) => c.level === "warn");
  const action = [...bad, ...warn].map((c) => c.action).filter(Boolean).join(" ") || undefined;
  if (bad.length) return { level: "bad", title: `Needs attention: ${bad.map((c) => c.label).join(", ")}`, detail: [...bad, ...warn].map((c) => c.detail).join(" "), action };
  if (warn.length) return { level: "warn", title: `Check: ${warn.map((c) => c.label).join(", ")}`, detail: warn.map((c) => c.detail).join(" ") };
  if (checks.every((c) => c.level === "unknown")) return { level: "unknown", title: "No data yet", detail: "Nothing has been received from this tracker in this time range." };
  return { level: "ok", title: "Healthy", detail: "Reporting, with GPS, power and signal all fine." };
}

/**
 * Which RIO config file a tracker should run: trailers get the trailer file, vehicles the file for
 * their model (FTM880 or FTM164). The values checked are the same for both vehicle files.
 */
export function standardFile(model: string | null, isTrailer: boolean): string {
  if (isTrailer) return "RIO-GPS-FTM164-trailer-v2";
  return /880/.test(model ?? "") ? "RIO-GPS-FTM880-v2" : "RIO-GPS-FTM164-truck-v2";
}

/** What a command reply answers, recognised from its text (replies don't name their command). */
export function replyKind(text: string): { command: TrackerCommandId | null; label: string; note?: string } {
  const t = text.trim();
  if (/^Param\s*ID|^\d{3,7}:/i.test(t)) return { command: "checkconfig", label: "Settings check" };
  if (/^GPS:\s*\d/.test(t)) return { command: "getgps", label: "GPS status" };
  if (/^Ver:/i.test(t)) return { command: "getver", label: "Firmware" };
  if (/^RTC:|Init:.*UpTime:/i.test(t)) return { command: "getinfo", label: "Device info" };
  if (/^(Bat|ExtV|BatV|Battery)/i.test(t)) return { command: "battery", label: "Power and battery" };
  if (/^DI\d|DO\d:/i.test(t)) return { command: "getio", label: "Inputs and outputs" };
  if (/FOTA\s*Pinger/i.test(t)) return { command: "web_connect", label: "Install FOTA task now", note: "The tracker is checking in with FOTA WEB. A pending config or firmware installs in the next few minutes (it may restart)." };
  if (/Record triggered/i.test(t)) return { command: "getrecord", label: "Locate now", note: "A fresh report is on its way." };
  if (/^Data Link:|GPRS:|Operator:/i.test(t)) return { command: "getstatus", label: "Network" };
  if (/^Ops:|^\d{5,6}[,;]/i.test(t)) return { command: "getops", label: "Networks nearby" };
  return { command: null, label: "Reply" };
}

/** One tracker setting checked against RIO's standard config. */
export interface ConfigCheckRow {
  id: string;
  label: string;
  actual: string | null;
  expected: string;
  /** "critical": the tracker can't reach RIO if wrong. "standard": differs from the v2 config. */
  severity: "critical" | "standard";
  ok: boolean;
}

/**
 * RIO standard settings (RIO-GPS-FTM880-v2.cfg for vehicles, RIO-GPS-FTM164-trailer-v2.cfg for
 * trailers). Display text maps raw values to words.
 */
export function configStandard(isTrailer: boolean): { id: string; label: string; expected: string; severity: "critical" | "standard"; show?: Record<string, string> }[] {
  return [
    { id: "2001", label: "APN", expected: "hologram", severity: "critical" },
    { id: "2004", label: "Server", expected: "tracker.riogps.com", severity: "critical" },
    { id: "2005", label: "Port", expected: "5027", severity: "critical" },
    { id: "2006", label: "Protocol", expected: "0", severity: "critical", show: { "0": "TCP", "1": "UDP" } },
    { id: "2010", label: "Second server", expected: "0", severity: "standard", show: { "0": "Off", "1": "Backup", "2": "Duplicate" } },
    { id: "107", label: "Save/send records", expected: "2", severity: "standard", show: { "0": "After GPS fix", "1": "Always", "2": "After time sync" } },
    { id: "102", label: "Sleep mode", expected: "3", severity: "standard", show: { "0": "Off", "3": "Online sleep", "4": "Deep sleep", "5": "Power off sleep" } },
    { id: "103", label: "Sleep after (min)", expected: isTrailer ? "5" : "10", severity: "standard" },
    { id: "110", label: "Battery charging", expected: "0", severity: "standard", show: { "0": "On need", "1": "After ignition on", "2": "Always" } },
    { id: "10050", label: "Driving: every (s)", expected: "60", severity: "standard" },
    { id: "10051", label: "Driving: every (m)", expected: "400", severity: "standard" },
    { id: "10052", label: "Driving: on turn (°)", expected: "15", severity: "standard" },
    { id: "10055", label: "Driving: upload every (s)", expected: isTrailer ? "60" : "30", severity: "standard" },
    { id: "10000", label: "Parked: every (s)", expected: "14400", severity: "standard" }
  ];
}

/**
 * Reads a getparam reply. FT-platform trackers answer "Param ID:2001 Value:hologram;2004:...;2005:5027"
 * (label on the first value only); others "Param ID:2001 Value:x Param ID:2005 Value:y" or
 * "2001:x;2004:y". All are normalised to id:value pairs.
 */
export function parseParams(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const flat = text.replace(/Param\s*ID\s*:?\s*(\d+)\s*(?:New\s*)?Val(?:ue)?\s*:\s*/gi, "$1:");
  for (const part of flat.split(/[;\n]|\s+(?=\d{3,7}:)/)) {
    const m = /^\s*(\d{3,7})\s*[:=]\s*(.*?)\s*$/.exec(part);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

/** Compares a getparam reply with RIO's standard; null when the reply has none of the settings. */
export function checkConfig(text: string, isTrailer: boolean): ConfigCheckRow[] | null {
  const got = parseParams(text);
  const rows = configStandard(isTrailer).filter((s) => s.id in got || CONFIG_PARAMS.includes(s.id as (typeof CONFIG_PARAMS)[number]));
  if (!rows.some((s) => s.id in got)) return null;
  return rows.map((s) => {
    const raw = got[s.id] ?? null;
    const word = (v: string | null) => (v === null ? null : (s.show?.[v] ?? v));
    return { id: s.id, label: s.label, actual: word(raw), expected: word(s.expected)!, severity: s.severity, ok: raw !== null && raw.toLowerCase() === s.expected.toLowerCase() };
  });
}
