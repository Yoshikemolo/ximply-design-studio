import type { FitBody } from "./fit3d";
import type { Sight } from "./project3d";
import { seenFrom } from "./relief3d";
import type { Vec3 } from "./scene3d";
import { type Sculpt, SculptField } from "./sculpt3d";
import { multiply4 } from "./space3d";

/**
 * What a body has alike on both sides (SC-0200): whoever describes it writes those parts once, for
 * both sides of the middle of a joint. A picture taken from an angle shows one of the two halves
 * better, so each says of the other how deep it lies and what colour it has.
 */
export interface Plane { /** Across it, of length 1. */ way: Vec3; /** How far it is from the origin along that. */ at: number }
export interface Mirror { plane: Plane; /** For each point of the skin, how surely it has a pair, from 0 to 1. */ alike: Float32Array; /** Where the mate of each point lies and how it faces, when the pose bends the two sides differently. */ over?: Float32Array }
/** How much of what a picture shows unlike on both sides is left so: little, for a body is alike. */
const ASKEW = 0.35;
export interface Half extends Mirror { /** Which of the middles of its body it is. */ group: number; /** The face where the pair of each point lies, and its share of each corner. */ corners: Uint32Array; shares: Float32Array }

export function across({ way, at }: Plane, [x, y, z]: Vec3, direction = false): Vec3 {
  const far = 2 * (way[0] * x + way[1] * y + way[2] * z - (direction ? 0 : at));
  return [x - far * way[0], y - far * way[1], z - far * way[2]];
}
/** Finds the pairs on a body as it was described, before any picture changes it: `positions` are those of its mesh in its place. */
export function halvesOf(sculpt: Sculpt, matrix: number[], mesh: { positions: Float32Array; indices: Uint32Array }, positions: Float32Array): Half[] {
  const planes = sculpt.planes ?? [];
  if (!planes.length) return [];
  const count = positions.length / 3, owners = new Int32Array(count), field = new SculptField(sculpt), long = edgeOf(positions, mesh.indices), local = edgeOf(mesh.positions, mesh.indices);
  for (let i = 0; i < count; i++) owners[i] = field.owner(mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2], local * 2)?.twin ?? -1;
  const nearest = nearestOn(positions, mesh.indices, long * 2);
  return planes.flatMap((joint, group) => {
    const m = multiply4(matrix, joint), size = Math.hypot(m[0], m[1], m[2]) || 1, way: Vec3 = [m[0] / size, m[1] / size, m[2] / size], plane = { way, at: way[0] * m[12] + way[1] * m[13] + way[2] * m[14] };
    let alike = new Float32Array(count), some = 0;
    const corners = new Uint32Array(count * 3), shares = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) if (owners[i] === group) {
      const found = nearest(across(plane, [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]));
      if (!found || found.far > long * 1.5) continue;
      corners.set(found.corners, i * 3); shares.set(found.shares, i * 3);
      // Its pair has to be alike too: beside a part of one side only there is none.
      if (found.corners.every((at) => owners[at] === group)) { alike[i] = 1; some++; }
    }
    if (some < 30) return [];
    const has = alike.slice(), sum = new Float32Array(count), near = new Uint16Array(count);
    for (let turn = 0; turn < 8; turn++) {
      sum.fill(0); near.fill(0);
      for (let i = 0; i < mesh.indices.length; i++) { const a = mesh.indices[i], b = mesh.indices[i - (i % 3) + ((i + 1) % 3)]; sum[a] += alike[b]; sum[b] += alike[a]; near[a]++; near[b]++; }
      alike = alike.map((value, i) => (has[i] && near[i] ? Math.min(value, sum[i] / near[i]) : 0));
    }
    return [{ plane, alike, corners, shares, group }];
  });
}
/**
 * Makes the two halves of a body alike again after the pictures changed it. What a picture shows
 * stays where it is seen and only its depth is taken from the pair; what is hidden follows it whole.
 */
export function balance(body: FitBody, halves: Half[], bodies: readonly FitBody[], sight: Sight | null, between: { at: Vec3; wide: number } | null = null): void {
  const p = body.positions, n = body.normals, count = p.length / 3, visible = sight && seenFrom(bodies, sight);
  const shown = Float32Array.from({ length: count }, (_, i) => (visible?.(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], n[i * 3], n[i * 3 + 1], n[i * 3 + 2]) ? 1 : 0));
  spreadOut(shown, 1, body.indices, 6);
  for (const half of halves) {
    const { alike, corners, shares } = half, pair = (i: number, list: Float32Array, axis: number) => { let sum = 0; for (let k = 0; k < 3; k++) sum += list[corners[i * 3 + k] * 3 + axis] * shares[i * 3 + k]; return sum; };
    // The middle went along with the body: it is found again halfway between the pairs.
    const old = half.plane.way, way: Vec3 = [0, 0, 0], middle = [0, 0, 0];
    let all = 0;
    for (let i = 0; i < count; i++) if (alike[i] > 0.5) {
      const by = [0, 1, 2].map((axis) => p[i * 3 + axis] - pair(i, p, axis)), sign = Math.sign(by[0] * old[0] + by[1] * old[1] + by[2] * old[2]);
      for (let axis = 0; axis < 3; axis++) { way[axis] += by[axis] * sign; middle[axis] += p[i * 3 + axis] - by[axis] / 2; }
      all++;
    }
    const size = Math.hypot(...way);
    if (!all || size < 1e-12) continue;
    for (let axis = 0; axis < 3; axis++) way[axis] /= size;
    const at = (way[0] * middle[0] + way[1] * middle[1] + way[2] * middle[2]) / all, mid = between && way[0] * between.at[0] + way[1] * between.at[1] + way[2] * between.at[2];
    // Only the middle of what has the eyes on it goes between them.
    half.plane = { way, at: mid !== null && between && Math.abs(mid - at) < between.wide * 0.35 && holds(between.at) ? mid : at };
    function holds(p: Vec3): boolean { for (let i = 0; i < count; i++) if (alike[i] > 0.5 && Math.hypot(body.positions[i * 3] - p[0], body.positions[i * 3 + 1] - p[1], body.positions[i * 3 + 2] - p[2]) < between!.wide * 0.5) return true; return false; }
    const moved = new Float32Array(p.length);
    for (let i = 0; i < count; i++) if (alike[i] > 0) {
      const here: Vec3 = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], other = across(half.plane, [pair(i, p, 0), pair(i, p, 1), pair(i, p, 2)]);
      let seen = 0;
      for (let k = 0; k < 3; k++) seen += shown[corners[i * 3 + k]] * shares[i * 3 + k];
      const share = (0.1 + seen) / (0.2 + seen + shown[i]), by = [0, 1, 2].map((axis) => (other[axis] - here[axis]) * share), front = sight?.toward(...here) ?? [0, 0, 0], deep = by[0] * front[0] + by[1] * front[1] + by[2] * front[2];
      for (let axis = 0; axis < 3; axis++) moved[i * 3 + axis] = alike[i] * (front[axis] * deep + (by[axis] - front[axis] * deep) * (1 - ASKEW * shown[i]));
    }
    // Where what is seen meets what is hidden the change goes little by little, without a step.
    spreadOut(moved, 3, body.indices, 20);
    for (let i = 0; i < p.length; i++) p[i] += moved[i];
  }
}
/** Evens the values of the points of a skin with those of their neighbours. */
function spreadOut(values: Float32Array, wide: number, indices: Uint32Array, turns: number): void {
  const sum = new Float32Array(values.length), near = new Uint16Array(values.length / wide);
  for (const at of indices) near[at] += 2;
  for (let turn = 0; turn < turns; turn++) {
    sum.fill(0);
    for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < wide; k++) { const a = indices[i] * wide + k, b = indices[i + 1] * wide + k, c = indices[i + 2] * wide + k; sum[a] += values[b] + values[c]; sum[b] += values[a] + values[c]; sum[c] += values[a] + values[b]; }
    for (let i = 0; i < values.length; i++) { const many = near[Math.floor(i / wide)]; if (many) values[i] = (values[i] + sum[i] / many) / 2; }
  }
}
function edgeOf(p: Float32Array, indices: Uint32Array): number {
  let sum = 0;
  const step = Math.max(3, Math.floor(indices.length / 3000) * 3);
  let count = 0;
  for (let i = 0; i < indices.length; i += step) { const a = indices[i] * 3, b = indices[i + 1] * 3; sum += Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]); count++; }
  return count ? sum / count : 1;
}
/** Answers which face of a mesh is nearest to a point, looking around it in cells of the size given. */
export function nearestOn(p: Float32Array, indices: Uint32Array, cell: number): (at: Vec3) => { corners: number[]; shares: number[]; far: number } | null {
  const count = p.length / 3, cells = new Map<string, number[]>(), first = new Uint32Array(count + 1), key = (x: number, y: number, z: number) => `${x},${y},${z}`, of = (value: number) => Math.floor(value / cell);
  for (let i = 0; i < count; i++) { const name = key(of(p[i * 3]), of(p[i * 3 + 1]), of(p[i * 3 + 2])), list = cells.get(name); if (list) list.push(i); else cells.set(name, [i]); }
  for (const at of indices) first[at + 1]++;
  for (let i = 0; i < count; i++) first[i + 1] += first[i];
  const faces = new Uint32Array(indices.length), next = first.slice();
  for (let i = 0; i < indices.length; i++) faces[next[indices[i]]++] = i - (i % 3);
  return ([x, y, z]) => {
    let best = -1, least = Infinity;
    for (let i = of(x) - 1; i <= of(x) + 1; i++) for (let j = of(y) - 1; j <= of(y) + 1; j++) for (let k = of(z) - 1; k <= of(z) + 1; k++) for (const at of cells.get(key(i, j, k)) ?? []) { const far = (p[at * 3] - x) ** 2 + (p[at * 3 + 1] - y) ** 2 + (p[at * 3 + 2] - z) ** 2; if (far < least) { least = far; best = at; } }
    if (best < 0) return null;
    let found = { corners: [best, best, best], shares: [1, 0, 0], far: Math.sqrt(least) };
    for (let i = first[best]; i < first[best + 1]; i++) {
      const corners = [indices[faces[i]], indices[faces[i] + 1], indices[faces[i] + 2]], [a, b, c] = corners.map((at) => at * 3), u = [0, 1, 2].map((k) => p[b + k] - p[a + k]), v = [0, 1, 2].map((k) => p[c + k] - p[a + k]), w = [x - p[a], y - p[a + 1], z - p[a + 2]];
      const uu = u[0] ** 2 + u[1] ** 2 + u[2] ** 2, vv = v[0] ** 2 + v[1] ** 2 + v[2] ** 2, uv = u[0] * v[0] + u[1] * v[1] + u[2] * v[2], wu = w[0] * u[0] + w[1] * u[1] + w[2] * u[2], wv = w[0] * v[0] + w[1] * v[1] + w[2] * v[2], all = uu * vv - uv * uv;
      if (all < 1e-24) continue;
      const s = Math.max(0, (vv * wu - uv * wv) / all), t = Math.max(0, (uu * wv - uv * wu) / all), r = Math.max(0, 1 - s - t), sum = r + s + t, shares = [r / sum, s / sum, t / sum];
      const far = Math.hypot(...[0, 1, 2].map((k) => p[a + k] * shares[0] + p[b + k] * shares[1] + p[c + k] * shares[2] - [x, y, z][k]));
      if (far < found.far) found = { corners, shares, far };
    }
    return found;
  };
}
