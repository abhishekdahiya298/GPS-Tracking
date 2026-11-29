/**
 * The points a map opens on: the main group, without a lone far-away one (a phone on a trip
 * abroad, a test device) that would zoom the map out to the whole world. Far points still show
 * on the map; they just don't decide the first view or "Fit all".
 */
const R = 6_371_000;
function meters(a: [number, number], b: [number, number]): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Points within `radiusM` of the middle of the group, when they are most of them; otherwise all. */
export function mainCluster(points: [number, number][], radiusM = 2_000_000): [number, number][] {
  if (points.length < 3) return points;
  const mid: [number, number] = [median(points.map((p) => p[0])), median(points.map((p) => p[1]))];
  const near = points.filter((p) => meters(p, mid) <= radiusM);
  return near.length >= Math.ceil(points.length * 0.6) ? near : points;
}
