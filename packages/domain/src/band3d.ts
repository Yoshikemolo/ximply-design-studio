import type { Vec3 } from "./scene3d";

/** A flat strap that lies on what it goes round, as a real one does (SC-0198): a collar, a belt, a cuff. */
export interface Band { path: number[]; width: number; thickness: number; /** How much of its thickness its edges are rounded, from 0 to 1. */ round: number; closed: boolean }
const STEPS = 8;
/**
 * The mesh of a strap. `faces` says where the skin under each point of the path looks: the strap lies flat
 * on it, with its inner side at the path. Without them it looks away from the middle of the path.
 */
export function bandMesh({ path, width, thickness, round, closed }: Band, faces?: ArrayLike<number>): { positions: Float32Array; normals: Float32Array; indices: Uint32Array; uvs: Float32Array } {
  const count = path.length / 3, at = (list: ArrayLike<number>, i: number): Vec3 => { const k = (closed ? (i + count) % count : Math.max(0, Math.min(count - 1, i))) * 3; return [list[k], list[k + 1], list[k + 2]]; };
  const middle = [0, 1, 2].map((axis) => { let sum = 0; for (let i = axis; i < path.length; i += 3) sum += path[i]; return sum / count; }), looks: number[] = [];
  for (let i = 0; i < count; i++) {
    const own = faces ? at(faces, i) : (at(path, i).map((value, axis) => value - middle[axis]) as Vec3);
    looks.push(...unit(own, [0, 0, 1]));
  }
  // The skin has small bumps that a strap bridges.
  for (let turn = 0; turn < 2; turn++) { const before = looks.slice(); for (let i = 0; i < count; i++) { const [a, b, c] = [at(before, i - 1), at(before, i), at(before, i + 1)]; looks.splice(i * 3, 3, ...unit([a[0] + 2 * b[0] + c[0], a[1] + 2 * b[1] + c[1], a[2] + 2 * b[2] + c[2]], b)); } }
  const smooth = (list: ArrayLike<number>, i: number, t: number): Vec3 => { const [a, b, c, d] = [at(list, i - 1), at(list, i), at(list, i + 1), at(list, i + 2)]; return [0, 1, 2].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3)) as Vec3; };
  const section = sectionOf(width, thickness, Math.max(0, Math.min(1, round))), sides = section.length, rows = (closed ? count : count - 1) * STEPS + (closed ? 0 : 1), positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  let along = 0, last: Vec3 | null = null;
  const rings = closed ? rows + 1 : rows;
  for (let row = 0; row < rings; row++) {
    const i = Math.floor(row / STEPS), t = (row % STEPS) / STEPS, p = smooth(path, i, t), q = t < 1 ? smooth(path, i, Math.min(1, t + 0.05)) : p, o = smooth(path, i, Math.max(0, t - 0.05));
    if (last) along += Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]);
    last = p;
    const way = unit([q[0] - o[0], q[1] - o[1], q[2] - o[2]], [1, 0, 0]), rough = smooth(looks, i, t), off = rough[0] * way[0] + rough[1] * way[1] + rough[2] * way[2], out = unit([rough[0] - off * way[0], rough[1] - off * way[1], rough[2] - off * way[2]], [0, 1, 0]);
    const wide: Vec3 = [way[1] * out[2] - way[2] * out[1], way[2] * out[0] - way[0] * out[2], way[0] * out[1] - way[1] * out[0]];
    for (const [x, y, nx, ny, u] of section) {
      for (let axis = 0; axis < 3; axis++) { positions.push(p[axis] + wide[axis] * x + out[axis] * y); normals.push(wide[axis] * nx + out[axis] * ny); }
      uvs.push(along / width, u);
    }
    if (row) for (let s = 0; s < sides - 1; s++) { const a = (row - 1) * sides + s, b = a + 1, c = a + sides, d = c + 1; indices.push(a, c, b, b, c, d); }
  }
  if (!closed) for (const [row, sense] of [[0, -1], [rings - 1, 1]] as const) {
    // Each end is closed by a fan about its middle.
    const start = row * sides, centre = positions.length / 3, next = row ? row - 1 : 1, away = unit([0, 1, 2].map((axis) => positions[start * 3 + axis] - positions[next * sides * 3 + axis]) as Vec3, [1, 0, 0]);
    for (let s = 0; s < sides; s++) { positions.push(...positions.slice((start + s) * 3, (start + s) * 3 + 3)); normals.push(...away); uvs.push(0, 0); }
    const middleOf = [0, 1, 2].map((axis) => { let sum = 0; for (let s = 0; s < sides - 1; s++) sum += positions[(start + s) * 3 + axis]; return sum / (sides - 1); });
    positions.push(...middleOf); normals.push(...away); uvs.push(0, 0);
    for (let s = 0; s < sides - 1; s++) indices.push(...(sense < 0 ? [centre + s, centre + s + 1, centre + sides] : [centre + s + 1, centre + s, centre + sides]));
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices), uvs: new Float32Array(uvs) };
}
/** Across the strap and out of the skin: where each corner is, where it looks and how far round it lies. */
function sectionOf(width: number, thickness: number, round: number): [number, number, number, number, number][] {
  const r = Math.max(1e-6, (Math.min(width, thickness) / 2) * Math.max(0.05, round)), out: [number, number, number, number][] = [];
  for (const [cx, cy, from] of [[width / 2 - r, thickness - r, 0], [-width / 2 + r, thickness - r, 1], [-width / 2 + r, r, 2], [width / 2 - r, r, 3]]) for (let k = 0; k <= 4; k++) { const turn = ((from + k / 4) * Math.PI) / 2; out.push([cx + r * Math.cos(turn), cy + r * Math.sin(turn), Math.cos(turn), Math.sin(turn)]); }
  out.push(out[0]);
  let long = 0;
  return out.map((corner, i) => { if (i) long += Math.hypot(corner[0] - out[i - 1][0], corner[1] - out[i - 1][1]); return [...corner, long / width]; });
}
function unit([x, y, z]: Vec3, other: Vec3): Vec3 { const long = Math.hypot(x, y, z); return long > 1e-9 ? [x / long, y / long, z / long] : other; }
