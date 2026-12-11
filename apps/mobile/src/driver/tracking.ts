/**
 * Always-on location while the driver is signed in (WF2). The phone's own background location
 * service wakes this task with new fixes; each batch goes to the server with the battery level
 * and permission. Without signal, points wait in a queue (up to 500) and go with the next batch.
 *
 * The task is defined when this file is imported, which must happen at app start (root layout),
 * so the phone can run it after waking the app in the background.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Battery from "expo-battery";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import { driver, driverTokens } from "./api";
import { mergeQueue, paceSettings, permissionFrom, sharingStartAction, stillSharingDelaySeconds, toPoints, type Permission, type ReportPoint, type TrackingPace } from "./model";

export const LOCATION_TASK = "rio-driver-location";
const QUEUE_KEY = "rio.driver-queue";
const PACE_KEY = "rio.driver-pace";
const readPace = async (): Promise<TrackingPace> => ((await AsyncStorage.getItem(PACE_KEY).catch(() => null)) === "idle" ? "idle" : "load");

async function readQueue(): Promise<ReportPoint[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as ReportPoint[]) : [];
  } catch {
    return [];
  }
}
const writeQueue = (q: ReportPoint[]) => (q.length ? AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(q)) : AsyncStorage.removeItem(QUEUE_KEY)).catch(() => undefined);

export async function phonePermission(): Promise<{ permission: Permission; locationEnabled: boolean }> {
  try {
    const [fg, bg, on] = await Promise.all([Location.getForegroundPermissionsAsync(), Location.getBackgroundPermissionsAsync(), Location.hasServicesEnabledAsync()]);
    return { permission: permissionFrom(fg.granted, bg.granted), locationEnabled: on };
  } catch {
    return { permission: "off", locationEnabled: false };
  }
}

async function battery(): Promise<{ pct: number; charging: boolean } | undefined> {
  try {
    const [level, state] = await Promise.all([Battery.getBatteryLevelAsync(), Battery.getBatteryStateAsync()]);
    if (level < 0) return undefined;
    return { pct: Math.round(level * 100), charging: state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL };
  } catch {
    return undefined;
  }
}

let sending = false;
/** Sends queued + new points with battery and permission. Points stay queued if the send fails. */
export async function sendReport(newPoints: ReportPoint[] = []): Promise<boolean> {
  if (!(await driverTokens.get())) return false;
  const queue = mergeQueue(await readQueue(), newPoints);
  if (sending) {
    await writeQueue(queue);
    return false;
  }
  sending = true;
  try {
    const [status, batt] = await Promise.all([phonePermission(), battery()]);
    await driver.report({ points: queue, battery: batt, ...status });
    await writeQueue([]);
    return true;
  } catch {
    await writeQueue(queue);
    return false;
  } finally {
    sending = false;
  }
}

const STILL_SHARING_ID = "rio-still-sharing";

/** Cancels the "stopped sharing" reminder. */
export async function cancelStillSharing(): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(STILL_SHARING_ID).catch(() => undefined);
}

/** Pushes the "stopped sharing" reminder back while fixes keep coming (see model stillSharingDelaySeconds). */
async function armStillSharing(points: ReportPoint[]): Promise<void> {
  const seconds = stillSharingDelaySeconds(points);
  await cancelStillSharing();
  if (seconds == null) return;
  await Notifications.scheduleNotificationAsync({
    identifier: STILL_SHARING_ID,
    content: {
      title: "RIO GPS stopped sharing your location",
      body: "Your company can't see your truck. Tap to turn sharing back on.",
      ...(Platform.OS === "android" ? {} : { sound: "default" }),
      data: { kind: "still_sharing" }
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds, ...(Platform.OS === "android" ? { channelId: "alerts" } : {}) }
  }).catch(() => undefined);
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const points = toPoints(data.locations);
  await armStillSharing(points);
  await sendReport(points);
});

/** True once this app run has (re)started the background task; see sharingStartAction. */
let restartedThisRun = false;

/** Starts sharing (after the driver allowed location). Safe to call again. */
export async function startTracking(companyName: string): Promise<boolean> {
  const { permission } = await phonePermission();
  if (permission === "off") return false;
  try {
    const action = sharingStartAction(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK), restartedThisRun, Platform.OS);
    if (action === "keep") return true;
    if (action === "restart") await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    restartedThisRun = true;
    const p = paceSettings(await readPace(), Platform.OS === "android");
    await Location.startLocationUpdatesAsync(LOCATION_TASK, {
      accuracy: p.precise ? Location.Accuracy.High : Location.Accuracy.Balanced,
      // The phone batches fixes when the screen is off.
      distanceInterval: p.distanceM,
      timeInterval: p.everyMs,
      deferredUpdatesInterval: p.batchMs,
      deferredUpdatesDistance: p.batchM,
      activityType: Location.ActivityType.AutomotiveNavigation,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: `Sharing location with ${companyName}`,
        notificationBody: "RIO GPS shares your location while you're signed in.",
        notificationColor: "#1d4ed8",
        killServiceOnDestroy: false
      }
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Precise and frequent on a load, lighter between loads. Restarts sharing only when the pace
 * changes; the queue of unsent points is kept.
 */
export async function setTrackingPace(companyName: string, pace: TrackingPace): Promise<void> {
  if ((await readPace()) === pace) return;
  await AsyncStorage.setItem(PACE_KEY, pace).catch(() => undefined);
  try {
    if (!(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK))) return;
    await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    return;
  }
  await startTracking(companyName);
}

export async function stopTracking(): Promise<void> {
  await cancelStillSharing();
  try {
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    // not running
  }
  await writeQueue([]);
}

/** Asks for location: first "while using", then "Always" (the phone shows its own dialogs). */
export async function askLocation(): Promise<Permission> {
  try {
    const fg = await Location.requestForegroundPermissionsAsync();
    if (!fg.granted) return "off";
    const bg = await Location.requestBackgroundPermissionsAsync();
    return bg.granted ? "always" : "while_using";
  } catch {
    return "off";
  }
}

export const isAndroid = Platform.OS === "android";
