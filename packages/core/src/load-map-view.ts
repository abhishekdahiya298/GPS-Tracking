/**
 * What a load's map shows and fits (the website's load page, loads map and shipper page): one rule
 * so a last position far from the trip (a phone abroad, a test device) never zooms the map out to
 * the whole world or draws a line across it.
 *
 * - The view fits the stops and the planned road route first.
 * - The position joins the fit only when it is plausibly on this trip: within a generous distance
 *   of the stop-to-stop line (`offRouteLimitM`). Otherwise the screen says so in plain words and
 *   offers to show it.
 * - No "driven / still to go" line is drawn from a position that is off the route, and trail points
 *   that far away are left out (the line breaks there, it does not jump).
 * - Lines that cross the antimeridian are split there, never drawn the long way round.
 *
 * Pure: points in, points out. Lines are [lon, lat] pairs.
 */
import { haversineMeters, type LonLat } from "./geo.js";
import { loadRouteLines, type LoadRouteInput, type LoadRouteLines } from "./load-progress.js";
import { townText, type DistanceUnit, type NearTown } from "./place-text.js";

interface Point {
  latitude: number;
  longitude: number;
}

/** A position is "on the trip" within this distance of the stop line, whatever the trip's length. */
export const OFF_ROUTE_FLOOR_M = 800_000;
/** …or within this share of the trip's own straight-line length, for long hauls. */
export const OFF_ROUTE_SHARE = 0.5;

const ok = (p: Point | null | undefined): p is Point => !!p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && Math.abs(p.latitude) <= 90;
const ll = (p: Point): LonLat => [p.longitude, p.latitude];
/** Longitude difference folded into -180…180, so the short way round is measured. */
const fold = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** Straight-line length of a line, metres. */
export function lineLengthM(line: readonly LonLat[]): number {
  let m = 0;
  for (let i = 1; i < line.length; i++) m += haversineMeters(line[i - 1]!, line[i]!);
  return m;
}

/** How far off the stop line a position may be and still count as on this trip. */
export function offRouteLimitM(stopLine: readonly LonLat[]): number {
  return Math.max(OFF_ROUTE_FLOOR_M, lineLengthM(stopLine) * OFF_ROUTE_SHARE);
}

/** Distance from a point to the nearest part of a line (its segments, not only its corners), metres. */
export function distanceToLineM(p: LonLat, line: readonly LonLat[]): number {
  if (line.length === 0) return Infinity;
  if (line.length === 1) return haversineMeters(p, line[0]!);
  const k = Math.cos((p[1] * Math.PI) / 180);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    // Flat local picture around p: good enough to find the nearest spot on the segment.
    const ax = fold(a[0] - p[0]) * k;
    const ay = a[1] - p[1];
    const bx = ax + fold(b[0] - a[0]) * k;
    const by = b[1] - p[1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
    const spot: LonLat = [a[0] + fold(b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    best = Math.min(best, haversineMeters(p, spot));
  }
  return best;
}

export interface RoutePosition {
  /** Plausibly on this trip: it joins the map's fit and the driven / still-to-go lines. */
  onRoute: boolean;
  /** Distance from the stop line, metres. */
  distanceM: number;
}

/** Is this position plausibly on the trip through these stops (in route order)? Null with no usable position. */
export function positionOnRoute(position: Point | null | undefined, stops: readonly Point[]): RoutePosition | null {
  if (!ok(position)) return null;
  const line = stops.filter(ok).map(ll);
  if (line.length === 0) return { onRoute: true, distanceM: 0 };
  const distanceM = distanceToLineM(ll(position), line);
  return { onRoute: distanceM <= offRouteLimitM(line), distanceM };
}

/**
 * A line cut wherever it crosses the antimeridian (±180°), with a point on the edge on each side,
 * so a map draws two short pieces and never one line the long way round the world.
 */
export function splitAtAntimeridian(line: readonly LonLat[]): LonLat[][] {
  const parts: LonLat[][] = [];
  let cur: LonLat[] = [];
  for (const pt of line) {
    const prev = cur[cur.length - 1];
    if (prev && Math.abs(pt[0] - prev[0]) > 180) {
      const east = prev[0] > 0; // leaving over the +180 edge
      const toEdge = (east ? 180 : -180) - prev[0];
      const span = fold(pt[0] - prev[0]);
      const lat = span !== 0 ? prev[1] + ((pt[1] - prev[1]) * toEdge) / span : prev[1];
      cur.push([east ? 180 : -180, lat]);
      parts.push(cur);
      cur = [[east ? -180 : 180, lat]];
    }
    cur.push([pt[0], pt[1]]);
  }
  if (cur.length) parts.push(cur);
  return parts.filter((p) => p.length >= 2);
}

export interface LoadMapViewInput {
  /** Every stop in route order: pickup, extra stops, delivery. */
  stops: readonly Point[];
  /** The planned road route, when it has arrived. */
  route?: readonly LonLat[] | null;
  position?: Point | null;
  /** Where it has been, oldest first: [lon, lat, …]. */
  trail?: readonly (readonly number[])[] | null;
}

export interface LoadMapView {
  /** The points the map fits: the stops, the planned route's corners and the position when it is on the trip. */
  fit: LonLat[];
  /** Null with no position. */
  position: RoutePosition | null;
  /** The trail as drawable pieces: far-away points left out, broken there and at the antimeridian. */
  trail: LonLat[][];
}

export function loadMapView(input: LoadMapViewInput): LoadMapView {
  const stopLine = input.stops.filter(ok).map(ll);
  const fit: LonLat[] = [...stopLine];
  const route = (input.route ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (route.length >= 2) {
    // The route's box is enough to fit it; no need to hand a map thousands of points.
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const [lon, lat] of route) {
      w = Math.min(w, lon);
      e = Math.max(e, lon);
      s = Math.min(s, lat);
      n = Math.max(n, lat);
    }
    fit.push([w, s], [e, n]);
  }
  const position = positionOnRoute(input.position, input.stops);
  if (position?.onRoute && ok(input.position)) fit.push(ll(input.position));

  const limit = offRouteLimitM(stopLine);
  const trail: LonLat[][] = [];
  let run: LonLat[] = [];
  const flush = () => {
    if (run.length >= 2) trail.push(...splitAtAntimeridian(run));
    run = [];
  };
  for (const t of input.trail ?? []) {
    const p: LonLat = [t[0]!, t[1]!];
    const near = Number.isFinite(p[0]) && Number.isFinite(p[1]) && (stopLine.length === 0 || distanceToLineM(p, stopLine) <= limit);
    if (near) run.push(p);
    else flush();
  }
  flush();
  return { fit, position, trail };
}

/**
 * `loadRouteLines` with the guard: a position far off the trip draws no driven / still-to-go line
 * from it (the planned stop-to-stop route shows instead), and every line is cut at the antimeridian.
 */
export function guardedRouteLines(load: LoadRouteInput): { driven: LonLat[][]; togo: LonLat[][]; position: RoutePosition | null } {
  const position = positionOnRoute(load.position, [load.pickup, ...(load.intermediateStops ?? []), load.delivery]);
  const lines: LoadRouteLines = loadRouteLines(position && !position.onRoute ? { ...load, position: null } : load);
  return { driven: lines.driven ? splitAtAntimeridian(lines.driven) : [], togo: lines.togo.length >= 2 ? splitAtAntimeridian(lines.togo) : [], position };
}

/**
 * The plain sentence for a position that is far off the trip:
 * "Last location is far from this route (near Windsor, ON)." With no town we know nearby
 * (outside North America): "(about 11,600 km away)" in the company's unit.
 */
export function farFromRouteNote(p: { distanceM: number; near?: NearTown | null; unit: DistanceUnit }): string {
  let where: string;
  if (p.near) {
    const town = townText(p.near, p.unit);
    where = p.near.inside ? `in ${town}` : town.startsWith("Near ") ? `near ${town.slice(5)}` : town;
  } else {
    const n = p.unit === "mi" ? p.distanceM / 1609.344 : p.distanceM / 1000;
    const rounded = n >= 1000 ? Math.round(n / 100) * 100 : Math.round(n / 10) * 10;
    where = `about ${rounded.toLocaleString("en-US")} ${p.unit} away`;
  }
  return `Last location is far from this route (${where}).`;
}
