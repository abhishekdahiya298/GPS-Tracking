/**
 * One safe way to start a MapLibre map.
 *
 * MapLibre needs WebGL. Some laptops have it switched off (browser "graphics acceleration"
 * off, an old or blocked graphics driver, remote desktops, some company PCs). Then
 * `new maplibregl.Map()` throws "Failed to initialize WebGL", and because that happens
 * inside a React effect the whole page broke. `createMap` catches it, shows a plain note
 * where the map would be, and returns null so the rest of the page (lists, tables,
 * buttons) keeps working.
 */
import type { Map as MlMap, MapOptions } from "maplibre-gl";

export const NO_MAP_TITLE = "The map can't open on this computer";
export const NO_MAP_HELP =
  "Your browser has graphics turned off. In Chrome or Edge, open Settings → System, turn on “Use graphics acceleration when available”, then restart the browser. Everything else on this page still works.";

/** True when the error is the browser refusing to give the map a WebGL drawing surface. */
export function isNoWebGlError(err: unknown): boolean {
  const text =
    err instanceof Error ? `${err.message} ${String((err as { statusMessage?: unknown }).statusMessage ?? "")}` : String(err);
  return /webgl|webglcontextcreationerror|could not create a webgl context/i.test(text);
}

/** Puts the "map can't open" note inside the map's box. Safe to call twice. */
export function showNoMapNote(container: HTMLElement): void {
  const doc = container.ownerDocument;
  if (!doc || container.querySelector?.("[data-no-map]")) return;
  const box = doc.createElement("div");
  box.setAttribute("data-no-map", "");
  box.setAttribute("role", "note");
  box.className =
    "absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-muted p-6 text-center text-sm text-muted-foreground";
  const title = doc.createElement("p");
  title.className = "font-medium text-foreground";
  title.textContent = NO_MAP_TITLE;
  const help = doc.createElement("p");
  help.className = "max-w-sm text-xs leading-relaxed";
  help.textContent = NO_MAP_HELP;
  box.append(title, help);
  if (doc.defaultView?.getComputedStyle(container).position === "static") container.style.position = "relative";
  container.appendChild(box);
}

type MapCtor = new (options: MapOptions) => MlMap;

/**
 * `new Ctor(options)`, or null (with the note shown) when this browser can't draw maps.
 * Any other error is still thrown, so real bugs aren't hidden.
 */
export function createMap(Ctor: MapCtor, options: MapOptions): MlMap | null {
  try {
    return new Ctor(options);
  } catch (err) {
    if (!isNoWebGlError(err)) throw err;
    const container = options.container;
    const el =
      typeof container === "string" ? (typeof document !== "undefined" ? document.getElementById(container) : null) : container;
    if (el) showNoMapNote(el);
    console.warn("Map not shown: this browser has WebGL turned off.", err);
    return null;
  }
}
