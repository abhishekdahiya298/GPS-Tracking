import type { NearTown } from "./towns";

/**
 * How a town reads on screen when there is no street address: "London, ON" when the spot is in
 * the town, "Near London, ON" close by, else "8 km W of Woodstock, ON". Miles in the US, km in
 * Canada and Mexico (how drivers there say it), or the unit asked for.
 */
export function townText(t: NearTown, unit?: "km" | "mi"): string {
  const place = `${t.name}, ${t.region}`;
  if (t.inside) return place;
  const u = unit ?? (t.country === "US" ? "mi" : "km");
  const n = Math.round(u === "mi" ? t.km / 1.609344 : t.km);
  if (n < 2) return `Near ${place}`;
  return `${n} ${u} ${t.dir} of ${place}`;
}
