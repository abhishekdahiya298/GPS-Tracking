/** The phone map the platform admin picked for this phone: pure, so it can be unit-tested. */
export type PhoneMap = "apple" | "google" | "osm";

/**
 * Reads `maps/config`. Servers from Dec 2026 send `iosMap` / `androidMap`; older ones only
 * `mobileMap` ("native" = the phone's own map). Anything unknown means OpenStreetMap.
 */
export function pickPhoneMap(os: "ios" | "android", config: unknown): PhoneMap {
  const c = (config && typeof config === "object" ? config : {}) as { iosMap?: unknown; androidMap?: unknown; mobileMap?: unknown };
  if (os === "ios") {
    if (c.iosMap === "apple" || c.iosMap === "google" || c.iosMap === "osm") return c.iosMap;
    return c.mobileMap === "native" ? "apple" : "osm";
  }
  if (c.androidMap === "google" || c.androidMap === "osm") return c.androidMap;
  return c.mobileMap === "native" ? "google" : "osm";
}
