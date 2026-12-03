/** The vehicle rail's order and short labels (pure, unit-tested). */

/** The short label under a vehicle: its unit number ("Truck 202" → "202"), else the name, cut to 7 characters. */
export function railLabel(name: string): string {
  const unit = /(\d{1,6})\s*$/.exec(name.trim());
  if (unit) return unit[1]!;
  const n = name.trim();
  return n.length > 7 ? `${n.slice(0, 6)}…` : n;
}

/** By what the rail shows: unit numbers in number order (101, 106, 202, 1001; "Box Truck 106" by 106), then names A–Z. */
export function railOrder<T>(items: T[], nameOf: (t: T) => string): T[] {
  const key = (t: T) => {
    const label = railLabel(nameOf(t));
    return /^\d+$/.test(label) ? { n: Number(label), name: nameOf(t) } : { n: Infinity, name: nameOf(t) };
  };
  return [...items].sort((a, b) => {
    const ka = key(a), kb = key(b);
    return ka.n !== kb.n ? ka.n - kb.n : ka.name.localeCompare(kb.name, undefined, { numeric: true, sensitivity: "base" });
  });
}

/** The name under the unit number, without the number it already shows: "Box Truck 106" → "Box Truck". */
export function railName(name: string): string {
  const n = name.trim();
  const label = railLabel(n);
  return /^\d+$/.test(label) ? n.replace(/\s*#?\d{1,6}\s*$/, "").trim() : n;
}
