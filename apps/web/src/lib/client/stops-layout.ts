"use client";
import { useCallback, useRef } from "react";

/**
 * How the stop rows of a load (New load / Edit load) are laid out, from the width of the Stops box:
 * - "stack": each field on its own line (phone, narrow column);
 * - "two": the place gets the whole first line, number, time and buttons go under it
 *   (the Edit load page, half a laptop screen);
 * - "wide": one line per stop (the popup on a laptop).
 *
 * This used to be CSS container queries (`@container` + `@md:` / `@3xl:`). Chrome then sometimes
 * stopped painting the whole page for 10–20 s after "Add delivery" in the Edit load popup (the
 * DOM was fine, the screen showed only the page background). The box now gets a
 * `data-stops` attribute from a ResizeObserver instead, and the rows use
 * `group-data-[stops=…]/stops:` variants. Same thresholds as Tailwind's @md (28rem) and @3xl (48rem).
 */
export type StopsLayout = "stack" | "two" | "wide";

export const STOPS_TWO_MIN_PX = 448;
export const STOPS_WIDE_MIN_PX = 768;

/** Layout for a Stops box whose content is `width` CSS px wide. */
export function stopsLayout(width: number): StopsLayout {
  if (!Number.isFinite(width) || width < STOPS_TWO_MIN_PX) return "stack";
  return width < STOPS_WIDE_MIN_PX ? "two" : "wide";
}

/**
 * Callback ref for the Stops box: keeps its `data-stops` attribute in step with its width. A callback
 * ref (not useRef + useEffect) because the box can mount after the form's first render (inside a
 * Radix portal). The attribute is set on the element directly (no React state), before the browser
 * paints, so the rows never flash in the wrong layout and the form does not re-render on resize.
 */
export function useStopsLayout<T extends HTMLElement = HTMLElement>() {
  const ro = useRef<ResizeObserver | null>(null);
  return useCallback((el: T | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    const set = (width: number) => {
      const next = stopsLayout(width);
      if (el.dataset.stops !== next) el.dataset.stops = next;
    };
    const style = getComputedStyle(el);
    set(el.clientWidth - parseFloat(style.paddingLeft || "0") - parseFloat(style.paddingRight || "0"));
    if (typeof ResizeObserver === "undefined") return;
    ro.current = new ResizeObserver((entries) => {
      const e = entries[entries.length - 1];
      if (e) set(e.contentRect.width);
    });
    ro.current.observe(el);
  }, []);
}
