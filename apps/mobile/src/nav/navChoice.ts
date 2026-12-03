import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { Linking, Platform } from "react-native";
import { isNavApp, navLinks, type NavApp } from "./navApps";

/** The driver's (or dispatcher's) choice of navigation app, kept on this phone. */
const KEY = "rio.navApp";
function read(): NavApp {
  try {
    const v = SecureStore.getItem(KEY);
    return isNavApp(v) ? v : "phone";
  } catch {
    return "phone";
  }
}
let chosen: NavApp = read();
const listeners = new Set<() => void>();

export function setNavApp(app: NavApp) {
  chosen = app;
  try {
    SecureStore.setItem(KEY, app);
  } catch {
    // ignore
  }
  listeners.forEach((l) => l());
}

export function useNavApp(): NavApp {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => chosen
  );
}

/** Opens turn-by-turn directions in the chosen app; if it isn't installed, the phone's own maps. */
export async function openNavigation(lat: number, lon: number, label: string): Promise<void> {
  for (const url of navLinks(chosen, Platform.OS === "ios" ? "ios" : "android", lat, lon, label)) {
    try {
      await Linking.openURL(url);
      return;
    } catch {
      // not installed: try the next one
    }
  }
}
