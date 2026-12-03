/**
 * The nearest town the server sends with a reverse lookup when there is no street address (or the
 * address service is slow or off). Same words as the website: "London, ON", "Near London, ON",
 * "8 km W of Woodstock, ON" (miles in the US, km in Canada and Mexico).
 */
export interface NearTown {
  name: string;
  region: string;
  country: string;
  km: number;
  dir: string;
  inside: boolean;
}

export function townText(t: NearTown, unit?: "km" | "mi"): string {
  const place = `${t.name}, ${t.region}`;
  if (t.inside) return place;
  const u = unit ?? (t.country === "US" ? "mi" : "km");
  const n = Math.round(u === "mi" ? t.km / 1.609344 : t.km);
  if (n < 2) return `Near ${place}`;
  return `${n} ${u} ${t.dir} of ${place}`;
}
