import { axesOf, fillTriangle, type SidePicture } from "./project3d";
import type { Vec3 } from "./scene3d";

/** A fold, a hollow or a swelling traced on a picture of the object (SC-0198); a path of one point is a dent or a bump. */
export interface Stroke { /** Across and up in the axes of the side, in metres. */ path: [number, number][]; /** Across the whole of it, in metres. */ width: number; /** How far it stands out, or goes in if negative. */ depth: number }
const GRID = 700;
/** Raises or sinks, along the way it faces, the skin that a side sees under some strokes: they lie on it wherever it is. */
export function traceRelief(bodies: readonly { positions: Float32Array; normals: Float32Array; indices: Uint32Array }[], side: Pick<SidePicture, "side" | "turn">, strokes: readonly Stroke[]): void {
  if (!strokes.length || !bodies.length) return;
  const { from, right, up } = axesOf(side), along = (axis: Vec3, p: ArrayLike<number>, i: number) => axis[0] * p[i] + axis[1] * p[i + 1] + axis[2] * p[i + 2], low = [Infinity, Infinity], high = [-Infinity, -Infinity];
  for (const { positions: p } of bodies) for (let i = 0; i < p.length; i += 3) for (const [k, axis] of [right, up].entries()) { const value = along(axis, p, i); low[k] = Math.min(low[k], value); high[k] = Math.max(high[k], value); }
  const unit = Math.max(high[0] - low[0], high[1] - low[1], 1e-9) / GRID, wide = Math.ceil((high[0] - low[0]) / unit) + 2, tall = Math.ceil((high[1] - low[1]) / unit) + 2, near = new Float32Array(wide * tall).fill(-Infinity);
  for (const { positions: p, indices } of bodies) for (let i = 0; i < indices.length; i += 3) {
    const corners = [0, 1, 2].map((k) => { const o = indices[i + k] * 3; return [(along(right, p, o) - low[0]) / unit, (along(up, p, o) - low[1]) / unit, along(from, p, o)]; });
    fillTriangle(corners, wide, tall, (at, a, b, c) => { near[at] = Math.max(near[at], a * corners[0][2] + b * corners[1][2] + c * corners[2][2]); });
  }
  const boxes = strokes.map(({ path, width }) => ({ low: [0, 1].map((k) => Math.min(...path.map((point) => point[k])) - width / 2), high: [0, 1].map((k) => Math.max(...path.map((point) => point[k])) + width / 2) }));
  for (const { positions: p, normals: n } of bodies) for (let i = 0; i < p.length; i += 3) {
    const front = along(from, n, i);
    if (front < 0.1) continue;
    const u = along(right, p, i), v = along(up, p, i), cell = Math.round((v - low[1]) / unit) * wide + Math.round((u - low[0]) / unit);
    // What is behind something else is not what was traced.
    if (near[cell] - along(from, p, i) > (unit * 6) / front) continue;
    let step = 0;
    for (const [k, { path, width, depth }] of strokes.entries()) {
      const box = boxes[k];
      if (u < box.low[0] || v < box.low[1] || u > box.high[0] || v > box.high[1]) continue;
      const far = distanceTo(path, u, v) / (width / 2);
      if (far < 1) step += depth * (1 - far * far) ** 2;
    }
    if (step) { const share = Math.min(1, front * 2); for (let axis = 0; axis < 3; axis++) p[i + axis] += n[i + axis] * step * share; }
  }
}
function distanceTo(path: readonly [number, number][], u: number, v: number): number {
  if (path.length === 1) return Math.hypot(u - path[0][0], v - path[0][1]);
  let least = Infinity;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], dx = path[i][0] - ax, dy = path[i][1] - ay, t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1)));
    least = Math.min(least, Math.hypot(u - ax - dx * t, v - ay - dy * t));
  }
  return least;
}
/** Splits the faces of a mesh where a form is finer than they are, so that it has points enough; the mesh stays closed. */
export function densify(body: { positions: Float32Array; normals: Float32Array; indices: Uint32Array }, wanted: (x: number, y: number, z: number, long: number) => boolean, turns = 2, most = 400_000): void {
  for (let turn = 0; turn < turns && body.indices.length / 3 < most; turn++) {
    const { positions: p, normals: n, indices } = body, count = p.length / 3, middles = new Map<number, number>(), points: number[] = [], ways: number[] = [], faces: number[] = [];
    const middle = (a: number, b: number): number => {
      const key = Math.min(a, b) * count + Math.max(a, b), known = middles.get(key);
      if (known !== undefined) return known;
      const at = [0, 1, 2].map((k) => (p[a * 3 + k] + p[b * 3 + k]) / 2), long = Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
      const made = wanted(at[0], at[1], at[2], long) ? count + points.length / 3 : -1;
      if (made >= 0) { points.push(...at); const way = [0, 1, 2].map((k) => n[a * 3 + k] + n[b * 3 + k]), size = Math.hypot(...way) || 1; ways.push(...way.map((value) => value / size)); }
      middles.set(key, made);
      return made;
    };
    for (let i = 0; i < indices.length; i += 3) {
      const corners = [indices[i], indices[i + 1], indices[i + 2]], cut = [0, 1, 2].map((k) => middle(corners[k], corners[(k + 1) % 3])), many = cut.filter((at) => at >= 0).length;
      if (!many) { faces.push(...corners); continue; }
      if (many === 3) { faces.push(corners[0], cut[0], cut[2], cut[0], corners[1], cut[1], cut[2], cut[1], corners[2], cut[0], cut[1], cut[2]); continue; }
      // Turned so that the first edge is cut, and with two of them the second one too.
      const start = many === 1 ? cut.findIndex((at) => at >= 0) : [0, 1, 2].find((k) => cut[k] >= 0 && cut[(k + 1) % 3] >= 0)!, [a, b, c] = [0, 1, 2].map((k) => corners[(start + k) % 3]), x = cut[start], y = cut[(start + 1) % 3];
      if (many === 1) faces.push(a, x, c, x, b, c); else faces.push(x, b, y, a, x, y, a, y, c);
    }
    if (!points.length) return;
    const join = (old: Float32Array, more: number[]) => { const out = new Float32Array(old.length + more.length); out.set(old); out.set(more, old.length); return out; };
    body.positions = join(p, points); body.normals = join(n, ways); body.indices = Uint32Array.from(faces);
  }
}
/** Whether a point lies under a stroke much finer than an edge there. */
export function finerThan(side: Pick<SidePicture, "side" | "turn">, strokes: readonly Stroke[]): (x: number, y: number, z: number, long: number) => boolean {
  const { right, up } = axesOf(side);
  return (x, y, z, long) => {
    const u = right[0] * x + right[1] * y + right[2] * z, v = up[0] * x + up[1] * y + up[2] * z;
    return strokes.some(({ path, width }) => width < long * 5 && distanceTo(path, u, v) < width * 0.7);
  };
}
