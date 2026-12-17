/**
 * Pure alert evaluation: given a rule, its previous per-device state and a new
 * position, decide which alert events fire and what the next state is.
 * Edge-triggered: an event fires on a transition, never on every point.
 */
export const ALERT_TYPES = ["geofence_enter", "geofence_exit", "speeding", "ignition_on", "ignition_off", "device_offline"] as const;
export type AlertType = (typeof ALERT_TYPES)[number];

/** Alerts raised by loads (not configured as rules). */
export const LOAD_ALERT_TYPES = ["load_late", "load_no_signal", "load_paused", "load_arrived", "load_delivered", "load_location_off", "load_low_battery"] as const;
export type LoadAlertType = (typeof LOAD_ALERT_TYPES)[number];
/** Alerts about a driver's phone when no load covers it (see driver-phone-alerts.ts). */
export const DRIVER_ALERT_TYPES = ["driver_location_off", "driver_no_signal", "driver_low_battery"] as const;
export type DriverAlertType = (typeof DRIVER_ALERT_TYPES)[number];
/** Every type an alert event can have. */
export type AlertEventType = AlertType | LoadAlertType | DriverAlertType;

/** Speeding re-arms only after dropping this far below the limit (5 mph). */
export const SPEED_HYSTERESIS_KPH = 8;
/** ...and staying there this long (a dip on a highway is not the end of the speeding). */
export const SPEED_REARM_MS = 2 * 60_000;
/** A drop below the re-arm speed this long after the last alert re-arms at once. */
export const SPEED_COOLDOWN_MS = 15 * 60_000;

export interface AlertState {
  inside?: boolean;
  speeding?: boolean;
  /** Speeding: when the last speeding alert fired (ISO). */
  speedingAt?: string;
  /** Speeding: since when the speed has been below the re-arm speed (ISO). */
  slowSince?: string;
  ignition?: boolean | null;
  offline?: boolean;
  lastEmailAt?: string;
}

export interface PositionInput {
  speedKph: number | null;
  ignition: boolean | null;
  /**
   * Only for geofence rules: is the point clearly inside the rule's fence (core geofenceSide);
   * undefined near the edge, where the last clear side stands.
   */
  inside?: boolean;
  /** When the position was recorded (speeding re-arm timing). Without it, re-arming is immediate. */
  at?: string | Date;
}

export interface Evaluation {
  fire: boolean;
  details: Record<string, unknown>;
  next: AlertState;
}

export function evaluatePosition(type: AlertType, params: { speedKph?: number }, prev: AlertState, p: PositionInput): Evaluation {
  switch (type) {
    case "geofence_enter":
    case "geofence_exit": {
      if (p.inside === undefined) return { fire: false, details: {}, next: prev };
      const next = { ...prev, inside: p.inside };
      // First observation only initializes state (no alert storm when a rule is created).
      if (prev.inside === undefined) return { fire: false, details: {}, next };
      const fire = type === "geofence_enter" ? !prev.inside && p.inside : prev.inside && !p.inside;
      return { fire, details: {}, next };
    }
    case "speeding":
      return evaluateSpeeding(params.speedKph ?? Infinity, prev, p);
    case "ignition_on":
    case "ignition_off": {
      if (p.ignition === null) return { fire: false, details: {}, next: prev };
      const next = { ...prev, ignition: p.ignition };
      if (prev.ignition === undefined || prev.ignition === null) return { fire: false, details: {}, next };
      const fire = type === "ignition_on" ? !prev.ignition && p.ignition : prev.ignition && !p.ignition;
      return { fire, details: {}, next };
    }
    case "device_offline":
      // Any received position means the device is online again: re-arm.
      return { fire: false, details: {}, next: prev.offline ? { ...prev, offline: false } : prev };
  }
}

/**
 * Speeding fires when the vehicle goes over the limit, once per episode ("Alerts fire when the
 * condition starts, not repeatedly"). The episode ends (re-arms) only when the speed has been below
 * the limit minus 8 km/h (5 mph) for 2 minutes, or drops below it at least 15 minutes after the last
 * alert. Before this, GPS speed wobbling around 65 mph fired every few minutes (2026-12-10: one
 * company had 12,316 alerts).
 */
function evaluateSpeeding(limit: number, prev: AlertState, p: PositionInput): Evaluation {
  const v = p.speedKph ?? 0;
  const atMs = p.at === undefined ? Number.NaN : typeof p.at === "string" ? Date.parse(p.at) : p.at.getTime();
  const iso = Number.isFinite(atMs) ? new Date(atMs).toISOString() : undefined;
  if (!prev.speeding) {
    if (v > limit) return { fire: true, details: { speedKph: v, limitKph: limit }, next: { ...prev, speeding: true, speedingAt: iso, slowSince: undefined } };
    return { fire: false, details: {}, next: prev };
  }
  if (v >= limit - SPEED_HYSTERESIS_KPH) {
    // Still fast (or back up before re-arming): the same episode.
    return { fire: false, details: {}, next: prev.slowSince ? { ...prev, slowSince: undefined } : prev };
  }
  // Slow enough. Without times (older callers) re-arm at once, as before.
  if (!Number.isFinite(atMs)) return { fire: false, details: {}, next: { ...prev, speeding: false, slowSince: undefined } };
  const slowSince = prev.slowSince && Date.parse(prev.slowSince) <= atMs ? prev.slowSince : iso!;
  const slowFor = atMs - Date.parse(slowSince);
  const sinceAlert = prev.speedingAt ? atMs - Date.parse(prev.speedingAt) : Number.POSITIVE_INFINITY;
  if (slowFor >= SPEED_REARM_MS || sinceAlert >= SPEED_COOLDOWN_MS) return { fire: false, details: {}, next: { ...prev, speeding: false, slowSince: undefined } };
  return { fire: false, details: {}, next: { ...prev, slowSince } };
}

/** Offline check (scheduler): fires once when last_seen is older than the rule's threshold. */
export function evaluateOffline(prev: AlertState, lastSeenAt: Date | null, now: Date, offlineMinutes: number): Evaluation {
  const isOffline = !lastSeenAt || now.getTime() - lastSeenAt.getTime() > offlineMinutes * 60_000;
  if (isOffline && !prev.offline) {
    return { fire: true, details: { lastSeenAt: lastSeenAt?.toISOString() ?? null, offlineMinutes }, next: { ...prev, offline: true } };
  }
  if (!isOffline && prev.offline) return { fire: false, details: {}, next: { ...prev, offline: false } };
  return { fire: false, details: {}, next: prev };
}

/** A phone at or below this is "low" (alert once per drop, not while charging). */
export const LOW_BATTERY_PCT = 15;

export interface PhoneHealth {
  /** "off" = the app may not use location; null = not reported. */
  permission: string | null;
  /** The phone's location switch; null = not reported. */
  locationEnabled: boolean | null;
  batteryPct: number | null;
  charging: boolean | null;
}

const locationOff = (h: PhoneHealth) => h.permission === "off" || h.locationEnabled === false;
const batteryLow = (h: PhoneHealth) => h.batteryPct !== null && h.batteryPct <= LOW_BATTERY_PCT && h.charging !== true;

/**
 * Pure: which load alerts a driver-app heartbeat raises. Edge-triggered: location goes from on to
 * off, or the battery drops to the low mark (not while charging). Nothing on repeats.
 */
export function phoneHealthAlerts(prev: PhoneHealth | null, next: PhoneHealth): Extract<LoadAlertType, "load_location_off" | "load_low_battery">[] {
  const out: Extract<LoadAlertType, "load_location_off" | "load_low_battery">[] = [];
  if (locationOff(next) && !(prev && locationOff(prev))) out.push("load_location_off");
  if (batteryLow(next) && !(prev && batteryLow(prev))) out.push("load_low_battery");
  return out;
}
