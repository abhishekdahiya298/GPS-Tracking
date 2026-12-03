/** The vehicle rail's order and short labels (pure, unit-tested). */

/** The short label under a vehicle: its unit number ("Truck 202" → "202"), else the name, cut to 7 characters. */
export function railLabel(name: string): string {
  const unit = /(\d{1,6})\s*$/.exec(name.trim());
  if (unit) return unit[1]!;
  const n = name.trim();
  return n.length > 7 ? `${n.slice(0, 6)}…` : n;
}

/** Units in number order (202 before 1001), then names A–Z. */
export function railOrder<T>(items: T[], nameOf: (t: T) => string): T[] {
  return [...items].sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true, sensitivity: "base" }));
}
