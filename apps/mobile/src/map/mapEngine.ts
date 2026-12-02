import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { PROVIDER_GOOGLE } from "react-native-maps";
import { pickPhoneMap, type PhoneMap } from "./mapChoice";

/**
 * Which map the app draws, chosen by the platform admin (Platform console → Maps & addresses)
 * and read from the server at start, so it changes without a new app install.
 * - "osm": OpenStreetMap through MapLibre (free on every phone).
 * - "native": the phone's own map: Apple Maps on iPhone (free, no key), Google Maps on Android
 *   (free Maps SDK) when this build carries a Google Maps key; otherwise OpenStreetMap.
 * - On iPhone the admin can also pick Google Maps: drawn with Google when the build carries an
 *   iOS Google Maps key, otherwise Apple Maps.
 * The last answer is remembered, so the app opens on the same map while offline.
 */
export type MapEngine = "osm" | "native";
const KEY = "rio.phoneMap";
const OLD_KEY = "rio.mapEngine";

// Set by app.config.js when the build carries the key (Expo strips the key itself from the manifest).
const extra = (Constants.expoConfig?.extra ?? {}) as { googleMapsAndroid?: boolean; googleMapsIos?: boolean };
const androidHasGoogleKey = extra.googleMapsAndroid === true;
const iosHasGoogleKey = extra.googleMapsIos === true;
/** Whether "native" can actually be drawn on this phone. */
export const nativeMapAvailable = Platform.OS === "ios" || (Platform.OS === "android" && androidHasGoogleKey);

function read(): PhoneMap {
  try {
    const v = SecureStore.getItem(KEY);
    if (v === "apple" || v === "google" || v === "osm") return v;
    // Saved by app versions before 2.4.
    return SecureStore.getItem(OLD_KEY) === "native" ? (Platform.OS === "ios" ? "apple" : "google") : "osm";
  } catch {
    return "osm";
  }
}

let chosen: PhoneMap = read();
const listeners = new Set<() => void>();

/** Applies the server's answer from `maps/config` (the per-phone choice, or the older single one). */
export function applyMapEngine(config: unknown): void {
  const next = pickPhoneMap(Platform.OS === "ios" ? "ios" : "android", config);
  if (next === chosen) return;
  chosen = next;
  try {
    SecureStore.setItem(KEY, next);
  } catch {
    // ignore
  }
  listeners.forEach((l) => l());
}

function useChosen(): PhoneMap {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => chosen
  );
}

/** The map to draw now: the admin's choice, falling back to OpenStreetMap where it can't be drawn. */
export function useMapEngine(): MapEngine {
  const v = useChosen();
  return v !== "osm" && nativeMapAvailable ? "native" : "osm";
}

/**
 * The react-native-maps provider for the phone's own map: Google on iPhone only when chosen and the
 * build has the key (Android always uses Google). Undefined means the platform default.
 */
export function useNativeProvider(): typeof PROVIDER_GOOGLE | undefined {
  const v = useChosen();
  return Platform.OS === "ios" && v === "google" && iosHasGoogleKey ? PROVIDER_GOOGLE : undefined;
}
