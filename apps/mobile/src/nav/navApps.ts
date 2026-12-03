/**
 * The app the Navigate button opens. Pure: builds the links, so they can be unit-tested.
 * Only Sygic Truck plans truck-safe routes (height, weight, hazmat); Apple Maps, Google Maps and
 * Waze route as a car. Link formats checked Dec 2026:
 * - Apple Maps: http://maps.apple.com/?daddr=lat,lon (Apple Map Links)
 * - Google Maps: comgooglemaps://?daddr=lat,lon (iOS URL scheme), google.navigation:q=lat,lon (Android)
 * - Waze: https://waze.com/ul?ll=lat,lon&navigate=yes (Waze deep links)
 * - Sygic Truck: com.sygic.aura://coordinate|lon|lat|drive (pipes escaped; newer apps need it)
 * Trucker Path and CoPilot have launch links too; add them once their formats are confirmed.
 */
export const NAV_APPS = ["phone", "google", "waze", "sygic"] as const;
export type NavApp = (typeof NAV_APPS)[number];

export const NAV_APP_INFO: Record<NavApp, { name: string; truck: boolean; note: string }> = {
  phone: { name: "Phone's maps", truck: false, note: "Apple Maps on iPhone, Google Maps on Android. Routes like a car." },
  google: { name: "Google Maps", truck: false, note: "Routes like a car." },
  waze: { name: "Waze", truck: false, note: "Routes like a car." },
  sygic: { name: "Sygic Truck", truck: true, note: "Truck-safe: avoids low bridges and weight limits (needs a Sygic truck licence)." }
};

export function isNavApp(v: unknown): v is NavApp {
  return typeof v === "string" && (NAV_APPS as readonly string[]).includes(v);
}

/** Links to try in order; the last one always works (the phone's own maps). */
export function navLinks(app: NavApp, os: "ios" | "android", lat: number, lon: number, label: string): string[] {
  const at = `${lat},${lon}`;
  const own = os === "ios" ? `http://maps.apple.com/?daddr=${at}&q=${encodeURIComponent(label)}` : `google.navigation:q=${at}`;
  const geo = `geo:${at}?q=${at}(${encodeURIComponent(label)})`;
  const fallback = os === "ios" ? [own] : [own, geo];
  switch (app) {
    case "google":
      return os === "ios" ? [`comgooglemaps://?daddr=${at}&directionsmode=driving`, ...fallback] : fallback;
    case "waze":
      return [`https://waze.com/ul?ll=${at}&navigate=yes`, ...fallback];
    case "sygic":
      return [`com.sygic.aura://coordinate%7C${lon}%7C${lat}%7Cdrive`, ...fallback];
    default:
      return fallback;
  }
}
