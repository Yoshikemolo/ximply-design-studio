import type { Vec3 } from "./scene3d";

/** A round bar found in a mesh: the middle of one end, the unit direction to the other, and its sizes. */
export interface RoundBar { base: Vec3; axis: Vec3; radius: number; height: number }
/** Sides from which an even prism is taken as a drawn cylinder; a hexagon or an octagon is meant as it is. */
const LEAST_SIDES = 24;
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const plus = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

/**
 * The cylinder a closed surface of triangles was made from, or null when it is anything else
 * (SC-0175). A cylinder turned into a mesh keeps only flat sides; found again, the solid kernel
 * makes it with one round face, so that its rim and its hole can take a thread or a round. The
 * triangles must share their corners.
 */
export function roundBar(points: readonly Vec3[], triangles: ArrayLike<number>): RoundBar | null {
  const ids = [...new Set(Array.from(triangles))];
  if (ids.length < LEAST_SIDES * 2) return null;
  const middle = ids.reduce<Vec3>((sum, id) => plus(sum, points[id], 1 / ids.length), [0, 0, 0]);
  // The ends hold most of the triangles that look the same way.
  const ways = new Map<string, { count: number; normal: Vec3 }>();
  let volume = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const a = minus(points[triangles[i]], middle), b = minus(points[triangles[i + 1]], middle), c = minus(points[triangles[i + 2]], middle), n = cross(minus(b, a), minus(c, a)), long = Math.hypot(...n);
    volume += dot(a, cross(b, c)) / 6;
    if (!(long > 0)) continue;
    const normal: Vec3 = [n[0] / long, n[1] / long, n[2] / long], key = normal.map((v) => Math.round(v * 1000) + 0).join(), way = ways.get(key);
    if (way) { way.count++; way.normal = plus(way.normal, normal, 1); } else ways.set(key, { count: 1, normal });
  }
  const end = [...ways.values()].reduce((best, way) => (way.count > best.count ? way : best), { count: 0, normal: [0, 0, 0] as Vec3 });
  if (end.count < LEAST_SIDES - 2) return null;
  const long = Math.hypot(...end.normal), axis: Vec3 = [end.normal[0] / long, end.normal[1] / long, end.normal[2] / long];
  const placed = ids.map((id) => { const q = minus(points[id], middle), h = dot(q, axis); return { h, out: plus(q, axis, -h) }; });
  const half = Math.max(...placed.map(({ h }) => Math.abs(h))), radius = Math.max(...placed.map(({ out }) => Math.hypot(...out))), near = Math.hypot(half, radius) * 2e-5;
  if (half <= near || radius <= near) return null;
  const across = placed.find(({ out }) => radius - Math.hypot(...out) <= near)!.out, x: Vec3 = [across[0] / radius, across[1] / radius, across[2] / radius], y = cross(axis, x), turns: number[] = [];
  for (const { h, out } of placed) {
    const away = Math.hypot(...out);
    // Every point lies on the round side, but for the middles of the two ends.
    if (radius - away <= near) turns.push(Math.atan2(dot(out, y), dot(out, x))); else if (away > near || half - Math.abs(h) > near) return null;
  }
  // The sides are even: every turn is a whole number of steps, and none is missing.
  turns.sort((a, b) => a - b);
  const slack = (near / radius) * 2, distinct = turns.filter((turn, i) => !i || turn - turns[i - 1] > slack);
  if (distinct.length > 1 && distinct[0] + 2 * Math.PI - distinct.at(-1)! <= slack) distinct.pop();
  const sides = distinct.length, step = (2 * Math.PI) / sides;
  if (sides < LEAST_SIDES || distinct.some((turn, i) => i > 0 && Math.abs(turn - distinct[i - 1] - step) > slack * 2)) return null;
  if (Math.abs(Math.abs(volume) - sides * radius * radius * Math.sin(step) * half) > Math.abs(volume) * 1e-3) return null;
  return { base: plus(middle, axis, -half), axis, radius, height: half * 2 };
}
