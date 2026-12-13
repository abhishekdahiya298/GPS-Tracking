import type { VehicleType } from "@/lib/schemas/vehicle";

// Right-handed model space: x across the axles, y towards the nose, z up.
// Each vertex carries position, face normal and RGB. Negative red denotes fleet paint.
type Point = [number, number, number];
const paint: Point = [-1, 0, 0];
const rubber: Point = [0.07, 0.085, 0.11];
const frame: Point = [0.16, 0.2, 0.26];
const alloy: Point = [0.69, 0.76, 0.84];
const glass: Point = [0.08, 0.21, 0.32];
const white: Point = [0.97, 0.98, 1];
const tail: Point = [1, 0.11, 0.04];

export function vehicleMesh(type: VehicleType) {
  const data: number[] = [];
  function face(a: Point, b: Point, c: Point, color: Point, d?: Point) {
    const x = b[0] - a[0],
      y = b[1] - a[1],
      z = b[2] - a[2];
    const u = c[0] - a[0],
      v = c[1] - a[1],
      w = c[2] - a[2];
    const normal = [y * w - z * v, z * u - x * w, x * v - y * u];
    for (const p of d ? [a, b, c, a, c, d] : [a, b, c]) data.push(...p, ...normal, ...color);
  }

  // Join two chamfered cross-sections. Offset the upper one for raked glass and sloping bonnets.
  function body(
    y: number,
    z: number,
    width: number,
    length: number,
    height: number,
    color: Point,
    bevel = 0.12,
    inset = 0,
    shift = 0
  ) {
    function ring(h: number, cut: number, dy: number): Point[] {
      const x = width / 2 - cut,
        front = y + length / 2 - cut + dy,
        rear = y - length / 2 + cut + dy;
      const r = Math.min(bevel, x * 0.8, (front - rear) * 0.4);
      return [
        [x - r, front, h],
        [-x + r, front, h],
        [-x, front - r, h],
        [-x, rear + r, h],
        [-x + r, rear, h],
        [x - r, rear, h],
        [x, rear + r, h],
        [x, front - r, h],
      ];
    }
    const lower = ring(z, 0, 0);
    const upper = ring(z + height, inset, shift);
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      face(lower[i]!, lower[j]!, upper[j]!, color, upper[i]!);
      face([0, y + shift, z + height], upper[i]!, upper[j]!, color);
    }
  }

  function box(x: number, y: number, z: number, width: number, length: number, height: number, color: Point) {
    const corners = Array.from(
      { length: 8 },
      (_, i): Point => [x + (i & 1 ? width : -width) / 2, y + (i & 2 ? length : -length) / 2, z + (i & 4 ? height : 0)]
    );
    for (const [a, b, c, d] of [
      [0, 1, 5, 4],
      [1, 3, 7, 5],
      [3, 2, 6, 7],
      [2, 0, 4, 6],
      [4, 5, 7, 6],
    ] as const)
      face(corners[a]!, corners[b]!, corners[c]!, color, corners[d]!);
  }

  function cylinder(x: number, y: number, z: number, radius: number, length: number, color: Point, longitudinal = false) {
    const point = (t: number, end: number, r: number): Point =>
      longitudinal ? [x + r * Math.cos(t), y + end, z - r * Math.sin(t)] : [x + end, y + r * Math.cos(t), z + r * Math.sin(t)];
    const h = length / 2;
    for (let i = 0; i < 16; i++) {
      const t = (i * Math.PI) / 8,
        next = ((i + 1) * Math.PI) / 8;
      const a = point(t, -h, radius),
        b = point(next, -h, radius);
      const c = point(next, h, radius),
        d = point(t, h, radius);
      face(a, b, c, color, d);
      face(point(0, -h, 0), b, a, color);
      face(point(0, h, 0), d, c, color);
    }
  }
  function axle(y: number, r = 0.53) {
    for (const side of [-1, 1]) {
      cylinder(side * 1.07, y, r, r, 0.48, rubber);
      cylinder(side * 1.31, y, r, r * 0.56, 0.05, alloy);
      cylinder(side * 1.35, y, r, r * 0.28, 0.06, frame);
    }
  }

  const car = type === "car" || type === "motorcycle";
  const bus = type === "bus" || type === "school_bus";
  const pickup = type === "pickup";
  const light = car || pickup || type === "van";
  const tractor = type === "semi" || type === "tractor" || type === "equipment" || type === "excavator";
  const trailer = type === "trailer";
  const combination = type === "truck" || type === "tanker";
  const length = light ? 5.6 : tractor ? 7.4 : combination ? 13.8 : 9.5;
  const nose = length / 2,
    rear = -nose;
  box(0, 0, 0.47, 1.82, length - 0.2, 0.53, frame);

  if (light || bus) {
    const roofLength = bus ? length - 0.2 : car ? 3.65 : pickup ? 2.6 : 4.6;
    const roofY = bus ? 0 : pickup ? 0.58 : car ? -0.16 : -0.44;
    const glassHeight = bus ? 1.02 : 0.68;
    const belt = bus ? 1.58 : 1.15;
    const inset = bus ? 0.06 : 0.34;
    body(0, 0.55, 2.5, length, belt - 0.55, paint, 0.32);
    body(roofY, belt, 2.36, roofLength, glassHeight, glass, 0.23, inset, -inset / 2);
    body(roofY - inset / 2, belt + glassHeight, 2.38 - 2 * inset, roofLength - 2 * inset, 0.16, paint, 0.16, 0.07);
    if (pickup) box(0, -1.71, 1.16, 2, 1.72, 0.05, frame);
    if (bus) for (let y = rear + 1; y < nose; y += 1.25) box(0, y, belt, 2.38, 0.09, glassHeight, frame);
    axle(nose - 1.04, 0.47);
    axle(rear + 1.05, 0.47);
  } else {
    if (!trailer) {
      // Long-nose tractor with a sloped windscreen, sleeper fairing and chrome grille.
      body(nose - 2.06, 0.65, 2.5, 4.08, 0.91, paint, 0.24);
      body(nose - 2.7, 1.56, 2.5, 2.78, 0.52, paint);
      body(nose - 2.7, 2.08, 2.48, 2.78, 0.84, glass, 0.14, 0.12, -0.14);
      body(nose - 3.43, 2.04, 2.52, 1.35, 0.99, paint);
      body(nose - 2.84, 2.92, 2.42, 2.62, 0.48, paint, 0.22, 0.15, -0.1);
      body(nose - 3.23, 3.39, 2.1, 1.55, 0.19, paint, 0.18, 0.08);
      // Sleeper rear panel, grab rails and roof marker lights remain visible in Follow.
      box(0, nose - 4.14, 1.63, 1.62, 0.11, 1.1, frame);
      box(0, nose - 4.21, 1.72, 1.43, 0.06, 0.9, paint);
      for (const side of [-1, 1]) {
        box(side * 1.04, nose - 4.13, 1.46, 0.09, 0.11, 1.41, alloy);
        box(side * 0.84, nose - 4.13, 2.87, 0.26, 0.12, 0.11, tail);
      }
      box(0, nose, 0.5, 2.42, 0.16, 0.24, alloy);
      box(0, nose, 0.76, 1.28, 0.13, 0.76, rubber);
      for (let z = 0.86; z < 1.52; z += 0.19) box(0, nose + 0.07, z, 1.22, 0.03, 0.06, alloy);
      for (const side of [-1, 1]) {
        box(side * 1.32, nose - 1.73, 2.12, 0.38, 0.18, 0.25, frame);
        box(side * 1.09, nose - 3.11, 0.45, 0.42, 1.6, 0.46, alloy);
      }
      axle(nose - 0.83);
      if (combination || tractor) {
        axle(nose - 4.98);
        axle(nose - 6.21);
      }
    }
    if (tractor) {
      body(rear + 1.8, 1, 1.38, 1.36, 0.18, alloy, 0.5);
      box(0, rear + 1.55, 1.18, 0.36, 0.9, 0.07, rubber);
      box(0, rear + 0.32, 0.28, 2.55, 0.22, 0.42, rubber);
      box(0, rear + 0.13, 0.53, 2.5, 0.24, 0.4, frame);
      box(0, rear, 0.61, 0.54, 0.04, 0.22, alloy);
    } else {
      const size = trailer ? length : length - 4.34;
      const center = rear + size / 2;
      axle(rear + 0.96);
      axle(rear + 2.19);
      if (trailer) for (const side of [-1, 1]) box(side * 0.94, nose - 1.6, 0, 0.21, 0.31, 1.2, frame);
      body(center, 1.1, 2.68, size, 0.22, frame);
      if (type === "tanker" || type === "mixer") {
        cylinder(0, center, 2.45, 1.21, size - 0.12, alloy, true);
        cylinder(0, center, 2.45, 1.24, 0.8, paint, true);
      } else {
        const height = type === "dump_truck" ? 1.43 : 2.36;
        body(center, 1.32, 2.62, size, height, paint);
        body(center, 1.32 + height, 2.65, size, 0.1, alloy);
        body(center, 1.42 + height, 2.44, size - 0.18, 0.04, trailer ? paint : white);
        for (const side of [-1, 1]) {
          box(side * 0.66, rear, 1.35, 0.07, 0.12, height - 0.06, alloy);
          for (let y = rear + 0.26; y < rear + size; y += 0.8) box(side * 1.315, y, 1.39, 0.03, 0.06, height - 0.09, alloy);
        }
      }
    }
  }
  for (const side of [-1, 1]) {
    if (!trailer) box(side * 0.89, nose, 0.89, 0.44, 0.14, 0.23, white);
    box(side * 0.91, rear, 0.67, 0.43, 0.14, 0.22, tail);
  }
  return { vertices: new Float32Array(data), length };
}
