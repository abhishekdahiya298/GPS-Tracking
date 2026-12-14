/**
 * One place for the app's base maps. Every map (live map, dashboard, zones, loads,
 * share links) uses the same look, and follows the style the user last picked
 * on the live map. All styles come from the tile origin the CSP allows (lib/csp.ts).
 */
import type { Map as MlMap } from "maplibre-gl";

export const MAP_STYLES = [
  /** Colourful, Mapbox-Streets-like: green parks, blue water, yellow and orange main roads. */
  { id: "streets", label: "Streets", url: "https://tiles.openfreemap.org/styles/liberty" },
  { id: "light", label: "Light", url: "https://tiles.openfreemap.org/styles/positron" },
  { id: "dark", label: "Dark", url: "https://tiles.openfreemap.org/styles/dark" }
] as const;

/**
 * Google package only (Customers → Maps): Google's own map and satellite pictures, drawn by
 * MapLibre from Google's Map Tiles API. The style comes from our server (/api/maps/style/…), which
 * falls back to Streets for anyone without the package.
 */
export const GOOGLE_MAP_STYLES = [
  { id: "google_roadmap", label: "Google" },
  { id: "google_hybrid", label: "Satellite" }
] as const;

export type MapStyleId = (typeof MAP_STYLES)[number]["id"] | (typeof GOOGLE_MAP_STYLES)[number]["id"];
const STYLE_KEY = "rio.map.style";

/** Whether this page's company has the Google package (set by the app layout). Browser only. */
export function googleStylesOn(): boolean {
  return typeof document !== "undefined" && document.querySelector("[data-org-map-google]") !== null;
}

/** Keep three choices. Satellite replaces Light when the company has imagery. */
export function availableStyles(satellite = googleStylesOn()): ReadonlyArray<{ id: MapStyleId; label: string }> {
  return satellite ? [MAP_STYLES[0], GOOGLE_MAP_STYLES[1], MAP_STYLES[2]] : MAP_STYLES;
}

export function styleUrl(id: MapStyleId): string {
  if (id === "google_roadmap" || id === "google_hybrid") {
    registerGoogleTiles();
    return `${window.location.origin}/api/maps/style/${id}`;
  }
  return MAP_STYLES.find((s) => s.id === id)!.url;
}

/** The user's base map, remembered per browser. Streets when nothing is saved or storage is blocked. */
export function savedStyle(): MapStyleId {
  try {
    const v = window.localStorage.getItem(STYLE_KEY);
    if (availableStyles().some((s) => s.id === v)) return v as MapStyleId;
  } catch {
    /* storage blocked: use the default */
  }
  return "streets";
}

export function saveStyle(id: MapStyleId) {
  try {
    window.localStorage.setItem(STYLE_KEY, id);
  } catch {
    /* storage blocked: the choice lasts for this visit */
  }
}

/** Style URL for a new map: the user's saved choice. Call in the browser (inside an effect). */
export function preferredStyleUrl(): string {
  return styleUrl(typeof window === "undefined" ? "streets" : savedStyle());
}

/**
 * Shared setup for every map: OpenFreeMap styles reference a few sprite icons they don't ship,
 * which would otherwise log a warning per tile.
 */
export function patchMissingImages(m: MlMap) {
  m.on("styleimagemissing", (e) => {
    if (!m.hasImage(e.id)) m.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
  });
}

const BUILDINGS_3D = "rio-buildings-3d";

/**
 * 3D buildings from the OpenMapTiles "building" layer, extruded to their real height.
 * Safe to call again after a style change (the layer is re-added if missing).
 */
export function setBuildings3d(m: MlMap, on: boolean, dark: boolean) {
  if (!m.getSource("openmaptiles")) return;
  if (!m.getLayer(BUILDINGS_3D)) {
    // Below the first label layer, so street names stay readable over the buildings.
    const firstSymbol = m.getStyle().layers.find((l) => l.type === "symbol")?.id;
    m.addLayer(
      {
        id: BUILDINGS_3D,
        type: "fill-extrusion",
        source: "openmaptiles",
        "source-layer": "building",
        minzoom: 14,
        paint: {
          "fill-extrusion-color": dark ? "#2a3245" : "#e3ddd2",
          "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 14, 0, 15.5, ["coalesce", ["get", "render_height"], 6]],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.85
        }
      },
      firstSymbol
    );
  }
  m.setLayoutProperty(BUILDINGS_3D, "visibility", on ? "visible" : "none");
  // The Liberty style ships its own extruded buildings: hide them so they don't double up.
  if (m.getLayer("building-3d")) m.setLayoutProperty("building-3d", "visibility", "none");
}


// ---------- Google tiles (Google package) ----------

let googleRegistered = false;
let tilesSinceFlush = 0;

/** Sends the Google tile count to the server (billing estimate per company and person). */
function flushTiles(beacon = false) {
  if (!tilesSinceFlush) return;
  const body = JSON.stringify({ provider: "google", item: "map_tiles", count: tilesSinceFlush });
  tilesSinceFlush = 0;
  try {
    if (beacon && navigator.sendBeacon) navigator.sendBeacon("/api/maps/usage", new Blob([body], { type: "application/json" }));
    else void fetch("/api/maps/usage", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => undefined);
  } catch {
    // counting is best effort
  }
}

/**
 * "riogoogle://2dtiles/{z}/{x}/{y}?session=…&key=…" (from our style) → Google's tile server, counted.
 * Registered once per page, the first time a Google style is asked for.
 */
function registerGoogleTiles() {
  if (googleRegistered || typeof window === "undefined") return;
  googleRegistered = true;
  void import("maplibre-gl").then(({ default: maplibregl }) => {
    maplibregl.addProtocol("riogoogle", async (params, abort) => {
      const url = params.url.replace(/^riogoogle:\/\//, "https://tile.googleapis.com/v1/");
      const res = await fetch(url, { signal: abort.signal });
      if (!res.ok) throw new Error(`Google tile ${res.status}`);
      tilesSinceFlush++;
      return { data: await res.arrayBuffer() };
    });
  });
  setInterval(() => flushTiles(), 30_000);
  window.addEventListener("pagehide", () => flushTiles(true));
}

/**
 * Google's terms: show its logo and the copyright for the area in view. Call once per map; it does
 * nothing unless the map shows a Google style.
 */
export function attachGoogleAttribution(m: MlMap) {
  let el: HTMLDivElement | null = null;
  let seq = 0;
  const update = () => {
    const meta = (m.getStyle()?.metadata as Record<string, { viewport?: string }> | undefined)?.["rio:google"];
    if (!meta?.viewport) {
      el?.remove();
      el = null;
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.className = "rio-google-attribution";
      el.style.cssText = "position:absolute;left:8px;bottom:6px;z-index:2;display:flex;align-items:center;gap:6px;pointer-events:none;font:11px/1.2 system-ui,sans-serif;color:#202124;text-shadow:0 0 2px #fff,0 0 2px #fff";
      m.getContainer().appendChild(el);
    }
    const b = m.getBounds();
    const n = ++seq;
    const url = `${meta.viewport}&zoom=${Math.round(m.getZoom())}&north=${b.getNorth().toFixed(4)}&south=${b.getSouth().toFixed(4)}&east=${b.getEast().toFixed(4)}&west=${b.getWest().toFixed(4)}`;
    void fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { copyright?: string } | null) => {
        if (n !== seq || !el) return;
        el.innerHTML = "";
        const logo = document.createElement("b");
        logo.textContent = "Google";
        logo.style.cssText = "font:600 14px/1 'Product Sans',Arial,sans-serif;color:#5f6368";
        const text = document.createElement("span");
        text.textContent = j?.copyright ?? "Map data ©Google";
        el.append(logo, text);
      })
      .catch(() => undefined);
  };
  m.on("styledata", update);
  m.on("moveend", update);
}
