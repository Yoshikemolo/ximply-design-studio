import type { Vec3 } from "./scene3d";

/**
 * Free-form deformation (FFD, SC-0186): a box of control points around a piece; moving them bends
 * the space inside, and the piece with it. The kinds are those of 3ds Max: 2, 3 or 4 points on
 * each axis, or a box with 2 to 10 on each one.
 */
export type LatticeKind = "ffd2" | "ffd3" | "ffd4" | "box";
export const LATTICE_KINDS: readonly LatticeKind[] = ["ffd2", "ffd3", "ffd4", "box"];
export const LATTICE_MIN = 2;
export const LATTICE_MAX = 10;
/** Times each triangle is split in four before it is bent, so that few triangles still bend smoothly. */
export const SUBDIVIDE_MAX = 3;
export interface Lattice3D {
  kind: LatticeKind;
  /** Points on each axis. */
  count: [number, number, number];
  /** The box the points stand in at rest, in the coordinates of the shape. */
  min: Vec3;
  max: Vec3;
  /** Where each point is now, in the coordinates of the shape: x fastest, then y, then z. */
  points: number[];
  subdivide: number;
  /** Off leaves the piece as it was, keeping the points. */
  on: boolean;
}
export function kindCount(kind: LatticeKind, box: readonly number[] = [4, 4, 4]): [number, number, number] {
  if (kind === "box") return box.map((n) => Math.max(LATTICE_MIN, Math.min(LATTICE_MAX, Math.round(n)))) as [number, number, number];
  const n = Number(kind.slice(3));
  return [n, n, n];
}
/** Up to 4 points on an axis bend by Bernstein polynomials, as the classic FFD does; more by a cubic B-spline, which keeps each point near its own place. */
const bernstein = (n: number) => n <= 4;
/** The knots of a clamped cubic B-spline with n points. */
function knots(n: number): number[] {
  const spans = n - 3;
  return [0, 0, 0, ...Array.from({ length: spans + 1 }, (_, i) => i / spans), 1, 1, 1];
}
/**
 * Where the points of an axis stand at rest, from 0 to 1: evenly for Bernstein polynomials, at
 * the Greville abscissae for a B-spline, so that a box at rest leaves the piece as it is.
 */
export function restParameters(n: number): number[] {
  if (bernstein(n)) return Array.from({ length: n }, (_, i) => i / (n - 1));
  const t = knots(n);
  return Array.from({ length: n }, (_, i) => (t[i + 1] + t[i + 2] + t[i + 3]) / 3);
}
const binomial = (n: number, k: number) => { let out = 1; for (let i = 1; i <= k; i++) out = (out * (n - k + i)) / i; return out; };
/** The weights of the points of an axis at a place from 0 to 1: the first point that counts and the weights from it on. */
export function weights(n: number, u: number): { from: number; values: number[] } {
  const t = Math.max(0, Math.min(1, u));
  if (bernstein(n)) {
    const d = n - 1;
    return { from: 0, values: Array.from({ length: n }, (_, i) => binomial(d, i) * t ** i * (1 - t) ** (d - i)) };
  }
  // Cox and de Boor for the four functions that are not zero in the span of t.
  const k = knots(n);
  let span = 3;
  while (span < n - 1 && t >= k[span + 1]) span++;
  const left = [0, 0, 0, 0], right = [0, 0, 0, 0], values = [1, 0, 0, 0];
  for (let j = 1; j <= 3; j++) {
    left[j] = t - k[span + 1 - j];
    right[j] = k[span + j] - t;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const term = values[r] / (right[r + 1] + left[j - r]);
      values[r] = saved + right[r + 1] * term;
      saved = left[j - r] * term;
    }
    values[j] = saved;
  }
  return { from: span - 3, values };
}
/** The points of a box at rest. */
export function restPoints(min: Vec3, max: Vec3, count: readonly number[]): number[] {
  const [px, py, pz] = count.map(restParameters), out: number[] = [];
  for (let k = 0; k < count[2]; k++) for (let j = 0; j < count[1]; j++) for (let i = 0; i < count[0]; i++)
    out.push(min[0] + px[i] * (max[0] - min[0]), min[1] + py[j] * (max[1] - min[1]), min[2] + pz[k] * (max[2] - min[2]));
  return out;
}
/**
 * A box around what a piece takes up, a hair larger so no corner sits on its faces; an axis
 * with no size gets a little, so the box always has room to bend.
 */
export function newLattice(kind: LatticeKind, low: Vec3, high: Vec3, box?: readonly number[]): Lattice3D {
  const diagonal = Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]) || 1, margin = diagonal * 0.01;
  const min = low.map((value, axis) => value - Math.max(margin, (diagonal * 0.05 - (high[axis] - low[axis])) / 2)) as Vec3;
  const max = high.map((value, axis) => value + Math.max(margin, (diagonal * 0.05 - (high[axis] - low[axis])) / 2)) as Vec3;
  const count = kindCount(kind, box);
  return { kind, count, min, max, points: restPoints(min, max, count), subdivide: 0, on: true };
}
/** The same box with its points back at rest. */
export function resetLattice(lattice: Lattice3D): Lattice3D { return { ...lattice, points: restPoints(lattice.min, lattice.max, lattice.count) }; }
/** Another kind or other counts: the points start again at rest, as in 3ds Max. */
export function recount(lattice: Lattice3D, kind: LatticeKind, box?: readonly number[]): Lattice3D {
  const count = kindCount(kind, box ?? lattice.count);
  return { ...lattice, kind, count, points: restPoints(lattice.min, lattice.max, count) };
}
/** Whether a box has moved from rest. */
export function bent(lattice: Lattice3D): boolean {
  const rest = restPoints(lattice.min, lattice.max, lattice.count), size = Math.hypot(...lattice.max.map((value, axis) => value - lattice.min[axis]));
  return lattice.points.some((value, i) => Math.abs(value - rest[i]) > size * 1e-9);
}
/**
 * Where points of a piece go, in the coordinates of its shape. A point outside the box moves as
 * the nearest point of its faces does.
 */
export function deformPoints(lattice: Lattice3D, positions: ArrayLike<number>): Float32Array {
  const out = Float32Array.from(positions);
  if (!lattice.on) return out;
  const [nx, ny, nz] = lattice.count, size = lattice.max.map((value, axis) => value - lattice.min[axis]), p = lattice.points;
  for (let v = 0; v + 2 < positions.length; v += 3) {
    const u = [0, 1, 2].map((axis) => (positions[v + axis] - lattice.min[axis]) / size[axis]);
    const clamped = u.map((value) => Math.max(0, Math.min(1, value)));
    const wx = weights(nx, clamped[0]), wy = weights(ny, clamped[1]), wz = weights(nz, clamped[2]);
    let x = 0, y = 0, z = 0;
    for (let c = 0; c < wz.values.length; c++) for (let b = 0; b < wy.values.length; b++) {
      const wyz = wz.values[c] * wy.values[b];
      if (!wyz) continue;
      const row = ((wz.from + c) * ny + wy.from + b) * nx;
      for (let a = 0; a < wx.values.length; a++) {
        const w = wyz * wx.values[a], at = (row + wx.from + a) * 3;
        x += w * p[at]; y += w * p[at + 1]; z += w * p[at + 2];
      }
    }
    // Outside the box the rest of the way is added unbent.
    out[v] = x + (u[0] - clamped[0]) * size[0];
    out[v + 1] = y + (u[1] - clamped[1]) * size[1];
    out[v + 2] = z + (u[2] - clamped[2]) * size[2];
  }
  return out;
}
/** The points of a box moved by a matrix of the coordinates of the shape, column by column as Three.js keeps them. */
export function movePoints(lattice: Lattice3D, chosen: readonly number[], matrix: readonly number[], from: readonly number[] = lattice.points): Lattice3D {
  const points = [...from], m = matrix;
  for (const i of chosen) {
    const at = i * 3, x = from[at], y = from[at + 1], z = from[at + 2];
    points[at] = m[0] * x + m[4] * y + m[8] * z + m[12];
    points[at + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    points[at + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  return { ...lattice, points };
}
/**
 * Triangles split in four at the middles of their sides, the middles shared between neighbours
 * so no crack opens; other lists of values per corner are carried to the middles.
 */
export function subdivide(positions: ArrayLike<number>, index: ArrayLike<number>, extras: readonly { values: ArrayLike<number>; width: number }[] = []): { positions: Float32Array; index: Uint32Array; extras: Float32Array[] } {
  const out = Array.from(positions), more = extras.map((extra) => Array.from(extra.values)), faces: number[] = [], middles = new Map<string, number>();
  const middle = (a: number, b: number) => {
    const name = a < b ? `${a}|${b}` : `${b}|${a}`;
    let at = middles.get(name);
    if (at === undefined) {
      at = out.length / 3;
      for (let axis = 0; axis < 3; axis++) out.push((out[a * 3 + axis] + out[b * 3 + axis]) / 2);
      extras.forEach((extra, e) => { for (let k = 0; k < extra.width; k++) more[e].push((more[e][a * extra.width + k] + more[e][b * extra.width + k]) / 2); });
      middles.set(name, at);
    }
    return at;
  };
  for (let f = 0; f + 2 < index.length; f += 3) {
    const a = index[f], b = index[f + 1], c = index[f + 2], ab = middle(a, b), bc = middle(b, c), ca = middle(c, a);
    faces.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  return { positions: Float32Array.from(out), index: Uint32Array.from(faces), extras: more.map((values) => Float32Array.from(values)) };
}
/** A stored box: a known kind with its counts, a box with room, as many points as the counts ask, all finite. */
export function validLattice(value: unknown): value is Lattice3D {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const l = value as Record<string, unknown>, keys = ["kind", "count", "min", "max", "points", "subdivide", "on"];
  if (Object.keys(l).some((key) => !keys.includes(key)) || !LATTICE_KINDS.includes(l.kind as LatticeKind) || typeof l.on !== "boolean") return false;
  const finite = (item: unknown) => typeof item === "number" && Number.isFinite(item) && Math.abs(item) <= 1e6;
  const triple = (item: unknown) => Array.isArray(item) && item.length === 3 && item.every(finite);
  if (!triple(l.count) || !triple(l.min) || !triple(l.max) || !Number.isInteger(l.subdivide) || (l.subdivide as number) < 0 || (l.subdivide as number) > SUBDIVIDE_MAX) return false;
  const count = l.count as number[], min = l.min as number[], max = l.max as number[];
  if (count.some((n) => !Number.isInteger(n) || n < LATTICE_MIN || n > LATTICE_MAX) || max.some((value, axis) => !(value > min[axis]))) return false;
  if (l.kind !== "box" && count.some((n) => n !== Number((l.kind as string).slice(3)))) return false;
  return Array.isArray(l.points) && l.points.length === count[0] * count[1] * count[2] * 3 && l.points.every(finite);
}
