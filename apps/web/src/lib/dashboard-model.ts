import { dateFormatter, type TimeFormat } from "@rio-gps/core/timezones";
import { isOnRoad } from "./load-list-core";
import type { LoadSummaryDto } from "./loads";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * "0 of 12 vehicles moving": GPS trackers only (core countFleet's Moving). Not "on the road",
 * which the Loads page uses for loads in transit (followed by a tracker or a driver's phone):
 * on 2026-12-10 the dashboard said "0 of 12 vehicles on the road" while Loads said "11 on the road".
 */
export function fleetMovingText(moving: number, total: number): string {
  return `${moving} of ${plural(total, "vehicle")} moving`;
}

/** "12 active loads (11 on the road) · 2 need attention": "on the road" is the Loads page's count. */
export function loadsSummaryText(d: { active: number; loads: Pick<LoadSummaryDto, "status">[]; counts: { attention: number } }): string {
  const onRoad = d.loads.filter(isOnRoad).length;
  const attention = d.counts.attention;
  return `${plural(d.active, "active load")}${d.active > 0 ? ` (${onRoad} on the road)` : ""}${attention ? ` · ${attention} need${attention === 1 ? "s" : ""} attention` : ""}`;
}

/**
 * Screen-reader line under the dashboard's recent trips: "Trips in the last 24 hours, since
 * Dec 9, 1:04 PM PST", in the company's zone and clock (it read a raw ISO timestamp before).
 */
export function tripsSinceText(from: Date | string | number, timeZone: string, timeFormat: TimeFormat = "12h"): string {
  const f = dateFormatter(timeZone, timeFormat);
  return `Trips in the last 24 hours, since ${f.dateTime(from)} ${f.abbr(from)}`;
}
