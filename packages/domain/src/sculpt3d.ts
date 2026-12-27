import type { Vec3 } from "./scene3d";
import { densify } from "./relief3d";
import { quatFromDegrees } from "./space3d";

/**
 * Organic bodies (SC-0197): forms that melt into each other, as clay does, and become one closed
 * mesh. Whoever describes a body gives anatomy, not triangles: limbs with a thickness at every
 * point, masses, what is carved out of them and the tones painted on the skin.
 */
export type SculptForm = {
  /** What it does to the body made so far: joins it, or is carved out of it. */
  op: "add" | "carve";
  /** How far it melts into the rest, in metres; 0 leaves a sharp meeting. */
  blend: number;
  /** Repeated on the other side of X = 0. */
  mirror: boolean;
  color?: string;
  /** It is alike on both sides of this one of the planes of its body. */
  twin?: number;
  /** The joint it was made in, counted from 0: what hangs from one joint keeps together. */
  part?: number;
  /** Which form of its body, counted from 0, is the same part on the other side; its own number if it lies on the middle. */
  mate?: number;
} & (
  | { kind: "ball"; at: Vec3; radii: Vec3; rotation: Vec3 }
  | { kind: "box"; at: Vec3; size: Vec3; round: number; rotation: Vec3 }
  /** A smooth line of x, y, z points with a radius at each; `flat` thins it along `facing`, as an ear. */
  | { kind: "limb"; path: number[]; radii: number[]; flat: number; facing: Vec3 }
);
/** A tone laid on the skin inside an ellipsoid, fading at its edge. */
export interface SculptPaint { at: Vec3; radii: Vec3; rotation: Vec3; color: string; soft: number; mirror: boolean; /** The joint it was made in. */ part?: number }
export interface Sculpt { forms: SculptForm[]; paint: SculptPaint[]; color: string; detail: number; /** Places whose X = 0 is the middle of parts alike on both sides. */ planes?: number[][]; /** The joint each of those places belongs to, if any. */ parts?: (number | null)[] }
export interface SculptMesh { positions: Float32Array; normals: Float32Array; indices: Uint32Array }

type Rgb = [number, number, number];
interface Solid { distance(x: number, y: number, z: number): number; low: Vec3; high: Vec3; op: "add" | "carve"; blend: number; color: Rgb | null; form?: SculptForm; /** How thick it is, from its middle to its skin. */ thick: number }
/** Colours are mixed as light, not as the numbers of the screen. */
const linear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
export const rgbOf = (hex: string): Rgb => [1, 3, 5].map((at) => linear(parseInt(hex.slice(at, at + 2), 16) / 255)) as Rgb;

/** Rows that take a point of the body to the axes of a turned form. */
function intoAxes(rotation: Vec3): number[] {
  const [x, y, z, w] = quatFromDegrees(rotation);
  return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)];
}
function boxAround(at: Vec3, half: Vec3, m: number[]): [Vec3, Vec3] {
  const reach = [0, 1, 2].map((axis) => Math.abs(m[axis]) * half[0] + Math.abs(m[3 + axis]) * half[1] + Math.abs(m[6 + axis]) * half[2]);
  return [at.map((value, axis) => value - reach[axis]) as Vec3, at.map((value, axis) => value + reach[axis]) as Vec3];
}
function ellipsoid(at: Vec3, radii: Vec3, rotation: Vec3): Pick<Solid, "distance" | "low" | "high"> {
  const m = intoAxes(rotation), [rx, ry, rz] = radii, [low, high] = boxAround(at, radii, m), least = Math.min(rx, ry, rz);
  return { low, high, distance: (px, py, pz) => {
    const x = px - at[0], y = py - at[1], z = pz - at[2], a = (m[0] * x + m[1] * y + m[2] * z) / rx, b = (m[3] * x + m[4] * y + m[5] * z) / ry, c = (m[6] * x + m[7] * y + m[8] * z) / rz;
    const near = Math.hypot(a, b, c), slope = Math.hypot(a / rx, b / ry, c / rz);
    return slope < 1e-9 ? -least : (near * (near - 1)) / slope;
  } };
}
/** Points of a smooth line through those given, with their radii, close enough to be joined by straight cones. */
function along(path: readonly number[], radii: readonly number[], steps: number): number[] {
  const count = path.length / 3, at = (i: number) => { const k = Math.max(0, Math.min(count - 1, i)); return [path[k * 3], path[k * 3 + 1], path[k * 3 + 2], radii[k]]; }, out: number[] = [];
  for (let i = 0; i < count - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let step = 0; step < steps; step++) {
      const t = step / steps, value = (k: number) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3);
      out.push(value(0), value(1), value(2), Math.max(Math.min(b[3], c[3]) * 0.8, value(3)));
    }
  }
  out.push(...at(count - 1));
  return out;
}
function limb(form: Extract<SculptForm, { kind: "limb" }>): Pick<Solid, "distance" | "low" | "high"> {
  const line = along(form.path, form.radii, form.path.length > 6 ? 10 : 1), count = line.length / 4, long = Math.hypot(...form.facing) || 1, n = form.facing.map((value) => value / long), thin = 1 / form.flat - 1;
  const low: Vec3 = [Infinity, Infinity, Infinity], high: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) for (let axis = 0; axis < 3; axis++) { low[axis] = Math.min(low[axis], line[i * 4 + axis] - line[i * 4 + 3]); high[axis] = Math.max(high[axis], line[i * 4 + axis] + line[i * 4 + 3]); }
  return { low, high, distance: (x, y, z) => {
    let best = Infinity;
    for (let i = 0; i + 1 < count; i++) {
      const o = i * 4, ax = line[o], ay = line[o + 1], az = line[o + 2], bx = line[o + 4] - ax, by = line[o + 5] - ay, bz = line[o + 6] - az, square = bx * bx + by * by + bz * bz;
      const t = square < 1e-18 ? 0 : Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by + (z - az) * bz) / square));
      let dx = x - ax - bx * t, dy = y - ay - by * t, dz = z - az - bz * t;
      if (thin > 0) { const out = (dx * n[0] + dy * n[1] + dz * n[2]) * thin; dx += out * n[0]; dy += out * n[1]; dz += out * n[2]; }
      const reach = Math.sqrt(dx * dx + dy * dy + dz * dz), wide = line[o + 3] + (line[o + 7] - line[o + 3]) * t;
      // A thinned limb measures more than it is across its flat side.
      best = Math.min(best, thin > 0 ? (reach - wide) * (reach > 1e-9 ? Math.hypot(x - ax - bx * t, y - ay - by * t, z - az - bz * t) / reach : form.flat) : reach - wide);
    }
    return best;
  } };
}
function solidOf(form: SculptForm): Pick<Solid, "distance" | "low" | "high"> {
  if (form.kind === "ball") return ellipsoid(form.at, form.radii, form.rotation);
  if (form.kind === "limb") return limb(form);
  const m = intoAxes(form.rotation), half = form.size.map((value) => value / 2) as Vec3, round = Math.min(form.round, ...half), inner = half.map((value) => value - round), [low, high] = boxAround(form.at, half, m), at = form.at;
  return { low, high, distance: (px, py, pz) => {
    const x = px - at[0], y = py - at[1], z = pz - at[2], a = Math.abs(m[0] * x + m[1] * y + m[2] * z) - inner[0], b = Math.abs(m[3] * x + m[4] * y + m[5] * z) - inner[1], c = Math.abs(m[6] * x + m[7] * y + m[8] * z) - inner[2];
    return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) + Math.min(Math.max(a, b, c), 0) - round;
  } };
}
const mirrored = <T extends Pick<Solid, "distance" | "low" | "high">>(solid: T): T => ({ ...solid, distance: (x: number, y: number, z: number) => solid.distance(-x, y, z), low: [-solid.high[0], solid.low[1], solid.low[2]], high: [-solid.low[0], solid.high[1], solid.high[2]] });

/** A head grows out of its neck: what turns on a joint melts into the rest over this part of its own thickness. */
const SEAM = 0.6;
/** The body as something that answers how far a point is from its skin, and which tone it has there. */
export class SculptField {
  private readonly solids: Solid[];
  private readonly spots: { distance: Solid["distance"]; low: Vec3; high: Vec3; color: Rgb; soft: number }[];
  private readonly base: Rgb;
  /** The forms in their order, those of one joint together. */
  private readonly runs: { solids: Solid[]; soft: boolean }[] = [];
  readonly low: Vec3 = [Infinity, Infinity, Infinity];
  readonly high: Vec3 = [-Infinity, -Infinity, -Infinity];
  constructor(sculpt: Sculpt) {
    this.base = rgbOf(sculpt.color);
    this.solids = sculpt.forms.flatMap((form) => {
      const thick = form.kind === "ball" ? Math.min(...form.radii) : form.kind === "box" ? Math.min(...form.size) / 2 : Math.max(...form.radii) * form.flat;
      const solid: Solid = { ...solidOf(form), thick, op: form.op, blend: form.blend, color: form.color ? rgbOf(form.color) : null, form };
      return form.mirror ? [solid, mirrored(solid)] : [solid];
    });
    let last: number | undefined | null = null;
    for (const solid of this.solids) { const part = solid.form?.part; if (part !== last || !this.runs.length) this.runs.push({ solids: [], soft: false }); last = part; const run = this.runs.at(-1)!; run.solids.push(solid); run.soft ||= part !== undefined && solid.op === "add" && solid.blend > 0; }
    this.spots = sculpt.paint.flatMap((spot) => {
      const one = { ...ellipsoid(spot.at, spot.radii, spot.rotation), color: rgbOf(spot.color), soft: spot.soft };
      return spot.mirror ? [one, mirrored(one)] : [one];
    });
    for (const { op, low, high, blend } of this.solids) if (op === "add") for (let axis = 0; axis < 3; axis++) {
      this.low[axis] = Math.min(this.low[axis], low[axis] - blend / 4); this.high[axis] = Math.max(this.high[axis], high[axis] + blend / 4);
    }
  }
  /** Lays the forms one after another on a grid, each only where it reaches. */
  fill(values: Float32Array, size: readonly number[], from: Vec3, step: number): void {
    values.fill(1e3);
    const own = this.runs.some(({ soft }) => soft) ? { values: new Float32Array(values.length), thick: new Float32Array(values.length) } : null;
    for (const run of this.runs) if (run.soft && own) {
      own.values.fill(1e3); own.thick.fill(0);
      this.lay(run.solids, own.values, size, from, step, own.thick);
      for (let at = 0; at < values.length; at++) if (own.values[at] < 1e3) values[at] = melt(values[at], own.values[at], own.thick[at] * SEAM);
    } else this.lay(run.solids, values, size, from, step);
  }
  private lay(solids: readonly Solid[], values: Float32Array, size: readonly number[], from: Vec3, step: number, thick?: Float32Array): void {
    const [nx, ny] = size;
    for (const solid of solids) {
      const { distance, low, high, op, blend } = solid, wide = thick ? solid.thick * SEAM : 0;
      const reach = Math.max(blend, wide) + step * 2.5, first = low.map((value, axis) => Math.max(0, Math.ceil((value - reach - from[axis]) / step))), last = high.map((value, axis) => Math.min(size[axis] - 1, Math.floor((value + reach - from[axis]) / step)));
      for (let k = first[2]; k <= last[2]; k++) for (let j = first[1]; j <= last[1]; j++) for (let i = first[0]; i <= last[0]; i++) {
        const at = i + nx * (j + ny * k), d = distance(from[0] + i * step, from[1] + j * step, from[2] + k * step);
        if (thick && op === "add" && d < values[at]) thick[at] = solid.thick;
        values[at] = op === "add" ? melt(values[at], d, blend) : -melt(-values[at], d, blend);
      }
    }
  }
  distance(x: number, y: number, z: number, near = 0): number {
    let all = 1e3;
    for (const { solids, soft } of this.runs) {
      let value = soft ? 1e3 : all, thick = 0;
      for (const solid of solids) if (reaches(solid, x, y, z, Math.max(solid.blend, soft ? solid.thick * SEAM : 0) + near)) {
        const d = solid.distance(x, y, z);
        if (solid.op === "add" && d < value) thick = solid.thick;
        value = solid.op === "add" ? melt(value, d, solid.blend) : -melt(-value, d, solid.blend);
      }
      all = soft ? melt(all, value, thick * SEAM) : value;
    }
    return all;
  }
  /** How thick the thinnest form beside a point is, if any is thinner than `most`. */
  thinnest(x: number, y: number, z: number, most: number): number | null {
    let least: number | null = null;
    for (const solid of this.solids) if (solid.thick < most && (least === null || solid.thick < least) && reaches(solid, x, y, z, solid.thick) && Math.abs(solid.distance(x, y, z)) < solid.thick) least = solid.thick;
    return least;
  }
  /** The form that a point of the skin belongs to: the one whose own skin is nearest. */
  owner(x: number, y: number, z: number, near: number): SculptForm | undefined {
    let best: SculptForm | undefined, least = Infinity;
    for (const solid of this.solids) if (reaches(solid, x, y, z, solid.blend + near)) { const far = Math.abs(solid.distance(x, y, z)); if (far < least) { least = far; best = solid.form; } }
    return best;
  }
  /** The tone of a point of the skin, as light: that of the forms that made it, mixed where they melt, under what is painted. */
  tone(x: number, y: number, z: number, near: number): Rgb {
    let value = 1e3, [r, g, b] = this.base;
    const mix = (color: Rgb, share: number) => { r += (color[0] - r) * share; g += (color[1] - g) * share; b += (color[2] - b) * share; };
    for (const solid of this.solids) if (reaches(solid, x, y, z, solid.blend + near)) {
      const d = solid.distance(x, y, z), add = solid.op === "add", rest = add ? value : -value, next = add ? melt(value, d, solid.blend) : -melt(-value, d, solid.blend);
      const width = Math.max(solid.blend, near * 0.5), share = Math.max(0, Math.min(1, 0.5 + (rest - d) / (2 * width)));
      if (solid.color ?? add) mix(solid.color ?? this.base, share * share * (3 - 2 * share));
      value = next;
    }
    for (const spot of this.spots) if (reaches(spot, x, y, z, spot.soft)) {
      const share = Math.max(0, Math.min(1, 0.5 - spot.distance(x, y, z) / Math.max(spot.soft, 1e-6)));
      if (share > 0) mix(spot.color, share * share * (3 - 2 * share));
    }
    return [r, g, b];
  }
  /** How the distance grows along each axis; its length is 1 where it is exact. */
  rise(x: number, y: number, z: number, step: number): Vec3 {
    const d = (a: number, b: number, c: number) => this.distance(x + a, y + b, z + c, step * 3);
    return [(d(step, 0, 0) - d(-step, 0, 0)) / (2 * step), (d(0, step, 0) - d(0, -step, 0)) / (2 * step), (d(0, 0, step) - d(0, 0, -step)) / (2 * step)];
  }
}
const reaches = ({ low, high }: { low: Vec3; high: Vec3 }, x: number, y: number, z: number, by: number) => x >= low[0] - by && y >= low[1] - by && z >= low[2] - by && x <= high[0] + by && y <= high[1] + by && z <= high[2] + by;
/** The nearest of two distances, rounded where they meet. */
function melt(a: number, b: number, blend: number): number {
  const near = blend > 0 ? Math.max(blend - Math.abs(a - b), 0) / blend : 0;
  return Math.min(a, b) - (near * near * blend) / 4;
}

/** Takes the small steps out of a mesh without shrinking it: each turn smooths, then gives back the volume. */
function relax(positions: Float32Array, indices: ArrayLike<number>, turns: number): void {
  const count = positions.length / 3, sum = new Float32Array(positions.length), near = new Uint16Array(count);
  for (let turn = 0; turn < turns * 2; turn++) {
    sum.fill(0); near.fill(0);
    for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < 3; k++) {
      const a = indices[i + k], b = indices[i + ((k + 1) % 3)];
      for (let axis = 0; axis < 3; axis++) sum[a * 3 + axis] += positions[b * 3 + axis];
      near[a]++;
    }
    const by = turn % 2 ? -0.53 : 0.5;
    for (let i = 0; i < count; i++) if (near[i]) for (let axis = 0; axis < 3; axis++) positions[i * 3 + axis] += (sum[i * 3 + axis] / near[i] - positions[i * 3 + axis]) * by;
  }
}
/** Smooth normals, each face counting by its size. */
export function shade(positions: Float32Array, indices: ArrayLike<number>, normals: Float32Array): void {
  normals.fill(0);
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3], ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2], vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const at of [a, b, c]) for (let axis = 0; axis < 3; axis++) normals[at + axis] += n[axis];
  }
  for (let i = 0; i < normals.length; i += 3) { const long = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1; for (let axis = 0; axis < 3; axis++) normals[i + axis] /= long; }
}

export const SCULPT_DETAIL = { least: 24, most: 200, cells: 5_000_000 } as const;
/** The skin of a body as one closed mesh of even faces, with its corners on the skin itself. */
export function sculptMesh(sculpt: Sculpt, field = new SculptField(sculpt)): SculptMesh {
  const span = field.high.map((value, axis) => value - field.low[axis]);
  if (!span.every((value) => Number.isFinite(value) && value > 0)) return { positions: new Float32Array(), normals: new Float32Array(), indices: new Uint32Array() };
  let step = Math.max(...span) / Math.max(SCULPT_DETAIL.least, Math.min(SCULPT_DETAIL.most, sculpt.detail));
  step = Math.max(step, Math.cbrt((span[0] * span[1] * span[2]) / SCULPT_DETAIL.cells));
  const size = span.map((value) => Math.ceil(value / step) + 5), from = field.low.map((value) => value - step * 2) as Vec3, [nx, ny, nz] = size, plane = nx * ny;
  const values = new Float32Array(plane * nz), corner = new Int32Array(plane * nz).fill(-1), points: number[] = [], indices: number[] = [];
  field.fill(values, size, from, step);
  const offsets = [0, 1, nx, nx + 1, plane, plane + 1, plane + nx, plane + nx + 1], edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  // One corner in each cell the skin goes through, at the middle of where it crosses the sides.
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const at = i + nx * j + plane * k, inside = values[at] < 0;
    if (offsets.every((offset) => values[at + offset] < 0 === inside)) continue;
    let x = 0, y = 0, z = 0, count = 0;
    for (const [a, b] of edges) {
      const va = values[at + offsets[a]], vb = values[at + offsets[b]];
      if (va < 0 === vb < 0) continue;
      const t = va / (va - vb);
      x += (a & 1) + ((b & 1) - (a & 1)) * t; y += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; z += (a >> 2) + ((b >> 2) - (a >> 2)) * t; count++;
    }
    corner[at] = points.length / 3;
    points.push(from[0] + (i + x / count) * step, from[1] + (j + y / count) * step, from[2] + (k + z / count) * step);
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const at = i + nx * j + plane * k, inside = values[at] < 0;
    for (const [next, u, v] of [[1, nx, plane], [nx, plane, 1], [plane, 1, nx]]) if (values[at + next] < 0 !== inside) {
      const quad = [corner[at], corner[at - u], corner[at - u - v], corner[at - v]];
      const [a, b, c, d] = inside ? quad : quad.reverse();
      indices.push(a, b, c, a, c, d);
    }
  }
  const positions = new Float32Array(points), normals = new Float32Array(points.length);
  relax(positions, indices, 2);
  for (let i = 0; i < positions.length; i += 3) settle(field, positions, i, step);
  relax(positions, indices, 2);
  shade(positions, indices, normals);
  const made = { positions, normals, indices: new Uint32Array(indices) };
  // A lip, a crease or the rim of an ear thinner than the grid gets points of its own, laid on its true form.
  const fine = step * 2.4, wanted = (x: number, y: number, z: number, long: number) => { if (long < step * 0.3) return false; const thick = field.thinnest(x, y, z, fine); return thick !== null && long > thick * 0.4; };
  densify(made, wanted, 2, FINEST);
  if (made.positions.length > positions.length) {
    for (let i = 0; i < made.positions.length; i += 3) { const thick = i < positions.length ? field.thinnest(made.positions[i], made.positions[i + 1], made.positions[i + 2], fine) : fine; if (thick !== null) settle(field, made.positions, i, Math.min(step, thick) * 0.5); }
    relax(made.positions, made.indices, 1);
    shade(made.positions, made.indices, made.normals);
  }
  return made;
}
/** The most faces a body may have before its finest forms get more. */
const FINEST = 300_000;
/** Brings a point near the skin of a body onto it. */
function settle(field: SculptField, positions: Float32Array, i: number, step: number): void {
  let [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]];
  // Forms are measured only nearly, so each step is divided by how fast the distance really grows.
  for (let turn = 0; turn < 3; turn++) {
    const n = field.rise(x, y, z, step * 0.5), steep = Math.hypot(...n);
    if (steep < 0.05) break;
    const away = Math.max(-step, Math.min(step, field.distance(x, y, z, step * 3) / steep)) / steep;
    x -= n[0] * away; y -= n[1] * away; z -= n[2] * away;
  }
  positions.set([x, y, z], i);
}
