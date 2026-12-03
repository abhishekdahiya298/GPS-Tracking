import type { GeocodeResult } from "./geocode";
import { logger } from "./logger";
import { meter, type UsageOwner } from "./map-usage";

/**
 * Google package (Customers → Maps → Google): Google map tiles inside our MapLibre maps (Map Tiles
 * API, 2D tiles) and Google place search (Places API New). Only for companies with the package:
 * Google's terms keep Google content on Google maps (Service Terms B.14.2, B.6.2), so a company
 * gets Google search only where its maps are Google too.
 *
 * Keys: RIO_GOOGLE_MAPS_KEY (server: sessions, places; restrict to the server's IP and these APIs)
 * and RIO_GOOGLE_MAPS_BROWSER_KEY (browser: tiles only; restrict to https://app.riogps.com/* and
 * the Map Tiles API). Both from the same Google Cloud project.
 */

export const GOOGLE_STYLES = ["google_roadmap", "google_hybrid"] as const;
export type GoogleStyle = (typeof GOOGLE_STYLES)[number];

type Session = { session: string; expiresAt: number };
const sessions = new Map<GoogleStyle, Session>();

/** A Map Tiles session for this style (valid about two weeks; reused until a day before it ends). */
export async function tileSession(style: GoogleStyle, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<Session> {
  const hit = sessions.get(style);
  if (hit && hit.expiresAt - 86_400_000 > now) return hit;
  const key = process.env.RIO_GOOGLE_MAPS_KEY;
  if (!key) throw new Error("RIO_GOOGLE_MAPS_KEY is not set");
  const body = style === "google_hybrid" ? { mapType: "satellite", layerTypes: ["layerRoadmap"], language: "en-US", region: "US" } : { mapType: "roadmap", language: "en-US", region: "US" };
  const res = await fetchImpl(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8_000) });
  if (!res.ok) {
    logger.warn("google.tile_session_failed", { status: res.status });
    throw new Error(`Google tile session failed (${res.status})`);
  }
  const j = (await res.json()) as { session?: string; expiry?: string | number };
  if (!j.session) throw new Error("Google tile session missing");
  const s = { session: j.session, expiresAt: Number(j.expiry ?? 0) * 1000 || now + 7 * 86_400_000 };
  sessions.set(style, s);
  return s;
}

/** Glyphs for our own labels (vehicle names) on top of Google's picture. */
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";

/**
 * A MapLibre style with Google's 2D tiles. Tiles use the custom "riogoogle://" protocol
 * (lib/map-style.ts), which fetches them from tile.googleapis.com and counts them.
 */
export function googleStyleJson(style: GoogleStyle, session: string, browserKey: string) {
  const q = `session=${encodeURIComponent(session)}&key=${encodeURIComponent(browserKey)}`;
  return {
    version: 8,
    name: `rio-${style.replace("_", "-")}`,
    glyphs: GLYPHS,
    sources: {
      google: { type: "raster", tiles: [`riogoogle://2dtiles/{z}/{x}/{y}?${q}`], tileSize: 256, maxzoom: 22, attribution: "Google" }
    },
    layers: [{ id: "google", type: "raster", source: "google" }],
    metadata: { "rio:google": { session, viewport: `https://tile.googleapis.com/tile/v1/viewport?${q}` } }
  };
}

// ---------- Places API (New) ----------

export interface GoogleSuggestion extends Omit<GeocodeResult, "latitude" | "longitude"> {
  /** Google place id; coordinates come from placeDetails() when the person picks it. */
  googlePlaceId: string;
}

/** Type-ahead (Places Autocomplete New) for Canada and the US. Free when the session ends in a pick. */
export async function googleAutocomplete(input: string, sessionToken: string, near: { latitude: number; longitude: number } | null, owner: UsageOwner | null, fetchImpl: typeof fetch = fetch): Promise<GoogleSuggestion[]> {
  const key = process.env.RIO_GOOGLE_MAPS_KEY;
  if (!key) return [];
  meter(owner, "google", "place_search");
  const body: Record<string, unknown> = { input, sessionToken, includedRegionCodes: ["us", "ca"], languageCode: "en" };
  if (near) body.locationBias = { circle: { center: { latitude: near.latitude, longitude: near.longitude }, radius: 50_000 } };
  const res = await fetchImpl("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    headers: { "content-type": "application/json", "X-Goog-Api-Key": key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5_000)
  });
  if (!res.ok) {
    logger.warn("google.autocomplete_failed", { status: res.status });
    return [];
  }
  const j = (await res.json()) as { suggestions?: { placePrediction?: { placeId?: string; text?: { text?: string }; structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } }; types?: string[] } }[] };
  return (j.suggestions ?? [])
    .map((s) => s.placePrediction)
    .filter((p): p is NonNullable<typeof p> & { placeId: string } => Boolean(p?.placeId))
    .slice(0, 6)
    .map((p) => {
      const main = p.structuredFormat?.mainText?.text ?? p.text?.text ?? "";
      const rest = p.structuredFormat?.secondaryText?.text ?? "";
      const isAddress = /^\d/.test(main) || (p.types ?? []).some((t) => t === "street_address" || t === "premise" || t === "route");
      const isTown = (p.types ?? []).some((t) => t === "locality" || t === "administrative_area_level_3");
      return { googlePlaceId: p.placeId, label: rest ? `${main}, ${rest}` : main, name: isAddress || isTown ? null : main, kind: isTown ? "town" : isAddress ? "address" : "place" } satisfies GoogleSuggestion;
    });
}

/** The picked place's address and position (Place Details Essentials: address + location only). */
export async function googlePlaceDetails(placeId: string, sessionToken: string | null, owner: UsageOwner | null, fetchImpl: typeof fetch = fetch): Promise<{ label: string; latitude: number; longitude: number } | null> {
  const key = process.env.RIO_GOOGLE_MAPS_KEY;
  if (!key || !/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) return null;
  meter(owner, "google", "place_details");
  const qs = sessionToken ? `?sessionToken=${encodeURIComponent(sessionToken)}` : "";
  const res = await fetchImpl(`https://places.googleapis.com/v1/places/${placeId}${qs}`, { headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": "id,formattedAddress,location" }, signal: AbortSignal.timeout(5_000) });
  if (!res.ok) {
    logger.warn("google.details_failed", { status: res.status });
    return null;
  }
  const j = (await res.json()) as { formattedAddress?: string; location?: { latitude?: number; longitude?: number } };
  if (typeof j.location?.latitude !== "number" || typeof j.location?.longitude !== "number") return null;
  return { label: j.formattedAddress ?? "", latitude: j.location.latitude, longitude: j.location.longitude };
}
