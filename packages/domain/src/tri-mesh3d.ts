import { PolyMesh, triangulate } from "./polymesh3d";
import type { Vec3 } from "./scene3d";

/**
 * Triangles that change one edge at a time, and the nearest place on a surface: what the ways to
 * remesh a piece share (SC-0192). Edges that must stay, such as borders and sharp ones, are hard.
 */
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const times = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => { const size = length(a); return size > 0 ? times(a, 1 / size) : [0, 0, 0]; };
export const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Twice the area of a triangle, along its normal. */
export const spread = (a: Vec3, b: Vec3, c: Vec3): Vec3 => cross(minus(b, a), minus(c, a));

const WIDE = 2 ** 26;
/** An edge as one number, the same from both ends. */
export const edgeId = (a: number, b: number) => (a < b ? a * WIDE + b : b * WIDE + a);
export const edgeEnds = (id: number): [number, number] => [Math.floor(id / WIDE), id % WIDE];

export const trianglesOf = (mesh: PolyMesh): number[][] => mesh.faces.flatMap((_, at) => triangulate(mesh, at)).filter(([a, b, c]) => a !== b && b !== c && a !== c);

export class TriMesh {
  readonly around: Set<number>[];
  readonly hard = new Set<number>();
  count: number;
  constructor(readonly points: Vec3[], readonly triangles: (number[] | null)[]) {
    this.around = points.map(() => new Set());
    triangles.forEach((triangle, at) => triangle!.forEach((p) => this.around[p].add(at)));
    this.count = triangles.length;
  }
  /** Marks borders, edges of more than two faces, and those where the surface turns by more than an angle. */
  harden(angle: number): void {
    const least = Math.cos((angle * Math.PI) / 180);
    for (const id of this.edges()) {
      const [a, b] = edgeEnds(id), sides = this.along(a, b);
      if (sides.length !== 2 || dot(this.normal(sides[0]), this.normal(sides[1])) < least) this.hard.add(id);
    }
  }
  edges(): Set<number> {
    const all = new Set<number>();
    for (const triangle of this.triangles) if (triangle) { const [a, b, c] = triangle; all.add(edgeId(a, b)); all.add(edgeId(b, c)); all.add(edgeId(c, a)); }
    return all;
  }
  along(a: number, b: number): number[] { const found: number[] = []; for (const at of this.around[a]) if (this.around[b].has(at)) found.push(at); return found; }
  near(point: number): Set<number> { const found = new Set<number>(); for (const at of this.around[point]) for (const p of this.triangles[at]!) if (p !== point) found.add(p); return found; }
  normal(at: number): Vec3 { const [a, b, c] = this.triangles[at]!; return unit(spread(this.points[a], this.points[b], this.points[c])); }
  pointNormal(point: number): Vec3 { let sum: Vec3 = [0, 0, 0]; for (const at of this.around[point]) { const [a, b, c] = this.triangles[at]!; sum = add(sum, spread(this.points[a], this.points[b], this.points[c])); } return unit(sum); }
  hardOf(point: number): number[] { return [...this.near(point)].filter((other) => this.hard.has(edgeId(point, other))); }
  /** A point inside the surface, on a hard line, or where hard lines meet, end or turn: those last never move. */
  kind(point: number): "free" | "line" | "corner" {
    const hard = this.hardOf(point);
    if (!hard.length) return "free";
    if (hard.length !== 2) return "corner";
    const at = this.points[point];
    return dot(unit(minus(at, this.points[hard[0]])), unit(minus(this.points[hard[1]], at))) > 0.75 ? "line" : "corner";
  }
  /** Whether a point may become another one: the surface keeps its holes, its hard lines and its sides. */
  canCollapse(from: number, to: number, place: Vec3): boolean {
    const shared = this.along(from, to);
    if (!shared.length || shared.length > 2) return false;
    if (this.hardOf(from).length && !this.hard.has(edgeId(from, to))) return false;
    const others = this.near(to), seen = new Set<number>();
    for (const at of this.around[from]) for (const p of this.triangles[at]!) if (p !== from && others.has(p)) seen.add(p);
    if (seen.size !== shared.length) return false;
    for (const at of shared) {
      const third = this.triangles[at]!.find((p) => p !== from && p !== to)!, left = this.around[third].size;
      if (left <= (this.near(third).size === left ? 3 : 1)) return false;
      // Two hard lines that meet the triangle would fall on each other.
      if (this.hard.has(edgeId(from, third)) && this.hard.has(edgeId(to, third))) return false;
    }
    for (const point of [from, to]) for (const at of this.around[point]) {
      if (shared.includes(at)) continue;
      const triangle = this.triangles[at]!, old = triangle.map((p) => this.points[p]), next = triangle.map((p) => (p === point ? place : this.points[p]));
      const was = spread(old[0], old[1], old[2]), is = spread(next[0], next[1], next[2]);
      if (length(is) <= 1e-9 * Math.max(length(was), apart(next[0], next[1]) ** 2, apart(next[1], next[2]) ** 2) || (length(was) > 0 && dot(unit(was), unit(is)) < 0.2)) return false;
    }
    return true;
  }
  collapse(from: number, to: number, place: Vec3): void {
    const lines = this.hardOf(from);
    for (const other of lines) { this.hard.delete(edgeId(from, other)); if (other !== to) this.hard.add(edgeId(to, other)); }
    for (const at of [...this.around[from]]) {
      const triangle = this.triangles[at]!;
      if (triangle.includes(to)) { for (const p of triangle) this.around[p].delete(at); this.triangles[at] = null; this.count--; }
      else { triangle[triangle.indexOf(from)] = to; this.around[to].add(at); }
    }
    this.around[from].clear();
    this.points[to] = place;
  }
  split(a: number, b: number, place: Vec3): number {
    const middle = this.points.push(place) - 1;
    this.around.push(new Set());
    if (this.hard.delete(edgeId(a, b))) { this.hard.add(edgeId(a, middle)); this.hard.add(edgeId(middle, b)); }
    for (const at of this.along(a, b)) {
      const triangle = this.triangles[at]!, second = triangle.map((p) => (p === a ? middle : p)), made = this.triangles.push(second) - 1;
      triangle[triangle.indexOf(b)] = middle;
      this.around[b].delete(at); this.around[middle].add(at);
      for (const p of second) this.around[p].add(made);
      this.count++;
    }
    return middle;
  }
  /** Joins the two points across an edge instead of its ends, unless the surface would fold. */
  flip(a: number, b: number): boolean {
    if (this.hard.has(edgeId(a, b))) return false;
    const pair = this.along(a, b);
    if (pair.length !== 2) return false;
    const runs = (at: number) => { const t = this.triangles[at]!; return t[(t.indexOf(a) + 1) % 3] === b; };
    if (runs(pair[0]) === runs(pair[1])) return false;
    const [one, two] = runs(pair[0]) ? pair : [pair[1], pair[0]], first = this.triangles[one]!;
    const c = first.find((p) => p !== a && p !== b)!, d = this.triangles[two]!.find((p) => p !== a && p !== b)!;
    if (c === d || this.along(c, d).length || this.around[a].size < 4 || this.around[b].size < 4) return false;
    const at = (p: number) => this.points[p], was = unit(add(spread(at(a), at(b), at(c)), spread(at(b), at(a), at(d)))), left = spread(at(a), at(d), at(c)), right = spread(at(d), at(b), at(c));
    if (dot(unit(left), was) < 0.5 || dot(unit(right), was) < 0.5) return false;
    this.triangles[one] = [a, d, c]; this.triangles[two] = [d, b, c];
    this.around[a].delete(two); this.around[b].delete(one); this.around[d].add(one); this.around[c].add(two);
    return true;
  }
  /** What is left, with the points no face uses gone. */
  packed(): { points: Vec3[]; faces: number[][]; from: number[] } {
    const name = new Map<number, number>(), from: number[] = [], faces: number[][] = [];
    for (const triangle of this.triangles) if (triangle) faces.push(triangle.map((p) => { let to = name.get(p); if (to === undefined) { to = from.push(p) - 1; name.set(p, to); } return to; }));
    return { points: from.map((p) => this.points[p]), faces, from };
  }
}

/** Finds the nearest place on a set of triangles, through a tree of boxes. */
export class Surface {
  private readonly order: Uint32Array;
  private readonly boxes: Float64Array;
  private readonly leaf = 4;
  constructor(private readonly points: readonly Vec3[], private readonly triangles: readonly number[][]) {
    const count = triangles.length, middles = triangles.map(([a, b, c]) => times(add(add(points[a], points[b]), points[c]), 1 / 3));
    this.order = Uint32Array.from({ length: count }, (_, i) => i);
    this.boxes = new Float64Array(6 * 4 * Math.max(1, 2 ** Math.ceil(Math.log2(Math.max(1, count / this.leaf)))));
    const build = (node: number, from: number, to: number): void => {
      const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
      for (let i = from; i < to; i++) for (const p of triangles[this.order[i]]) for (let k = 0; k < 3; k++) { low[k] = Math.min(low[k], points[p][k]); high[k] = Math.max(high[k], points[p][k]); }
      this.boxes.set([...low, ...high], node * 6);
      if (to - from <= this.leaf) return;
      const size = high.map((h, k) => h - low[k]), axis = size.indexOf(Math.max(...size)), middle = (from + to) >> 1;
      this.order.subarray(from, to).sort((a, b) => middles[a][axis] - middles[b][axis]);
      build(node * 2 + 1, from, middle); build(node * 2 + 2, middle, to);
    };
    if (count) build(0, 0, count);
  }
  private distance(node: number, p: Vec3): number {
    let sum = 0;
    for (let k = 0; k < 3; k++) { const d = Math.max(this.boxes[node * 6 + k] - p[k], 0, p[k] - this.boxes[node * 6 + 3 + k]); sum += d * d; }
    return sum;
  }
  nearest(p: Vec3): { place: Vec3; triangle: number } {
    let best = Infinity, place = p, triangle = -1;
    const look = (node: number, from: number, to: number): void => {
      if (to - from <= this.leaf) {
        for (let i = from; i < to; i++) { const at = this.order[i], [a, b, c] = this.triangles[at], q = onTriangle(p, this.points[a], this.points[b], this.points[c]), d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2; if (d < best) { best = d; place = q; triangle = at; } }
        return;
      }
      const middle = (from + to) >> 1, one = node * 2 + 1, two = one + 1, a = this.distance(one, p), b = this.distance(two, p);
      const first = () => { if (a < best) look(one, from, middle); }, second = () => { if (b < best) look(two, middle, to); };
      if (a < b) { first(); second(); } else { second(); first(); }
    };
    if (this.triangles.length) look(0, 0, this.triangles.length);
    return { place, triangle };
  }
  normal(triangle: number): Vec3 { const [a, b, c] = this.triangles[triangle]; return unit(spread(this.points[a], this.points[b], this.points[c])); }
}
/** The place of a triangle nearest to a point, by the regions of its corners, sides and inside. */
function onTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ab = minus(b, a), ac = minus(c, a), ap = minus(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = minus(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, times(ab, d1 / (d1 - d3 || 1)));
  const cp = minus(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, times(ac, d2 / (d2 - d6 || 1)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 >= d3 && d5 >= d6) return add(b, times(minus(c, b), (d4 - d3) / (d4 - d3 + d5 - d6 || 1)));
  const sum = va + vb + vc || 1;
  return add(a, add(times(ab, vb / sum), times(ac, vc / sum)));
}

/** Solves three equations of a symmetric matrix [xx, xy, xz, yy, yz, zz]; null when they do not fix one place. */
export function solve3(m: readonly number[], v: Vec3): Vec3 | null {
  const [a, b, c, d, e, f] = m, x = d * f - e * e, y = c * e - b * f, z = b * e - c * d, size = a * x + b * y + c * z, scale = (Math.abs(a) + Math.abs(d) + Math.abs(f)) / 3;
  if (!(Math.abs(size) > 1e-6 * scale ** 3)) return null;
  return [(x * v[0] + y * v[1] + z * v[2]) / size, (y * v[0] + (a * f - c * c) * v[1] + (b * c - a * e) * v[2]) / size, (z * v[0] + (b * c - a * e) * v[1] + (a * d - b * b) * v[2]) / size];
}

/** Only the points the faces use, numbered again. */
export function packFaces(points: readonly Vec3[], faces: readonly number[][]): { points: Vec3[]; faces: number[][] } {
  const name = new Map<number, number>(), kept: Vec3[] = [];
  return { faces: faces.map((face) => face.map((p) => { let to = name.get(p); if (to === undefined) { to = kept.push(points[p]) - 1; name.set(p, to); } return to; })), points: kept };
}
/** The faces worked on again, with the loose lines and points of the mesh they came from. */
export function withLoose({ points, faces }: { points: Vec3[]; faces: number[][] }, mesh: PolyMesh): PolyMesh {
  const used = new Set(mesh.faces.flat()), name = new Map<number, number>(), next = [...points], bring = (p: number) => { let to = name.get(p); if (to === undefined) { to = next.push([...mesh.points[p]] as Vec3) - 1; name.set(p, to); } return to; };
  const edges = mesh.edges.map(([a, b]): [number, number] => [bring(a), bring(b)]);
  mesh.points.forEach((_, p) => { if (!used.has(p)) bring(p); });
  return { points: next, faces, edges };
}
/** Joins pairs of triangles into the squarest quads first; hard edges and those that turn more than an angle stay. */
export function toQuads(points: readonly Vec3[], faces: readonly number[][], angle: number, hard: ReadonlySet<number> = new Set()): number[][] {
  const uses = new Map<number, number[]>(), least = Math.cos((angle * Math.PI) / 180), normals = faces.map(([a, b, c]) => unit(spread(points[a], points[b], points[c])));
  faces.forEach((face, at) => { if (face.length === 3) face.forEach((p, i) => { const id = edgeId(p, face[(i + 1) % 3]), list = uses.get(id); if (list) list.push(at); else uses.set(id, [at]); }); });
  const pairs = [...uses].flatMap(([id, sides]) => {
    if (sides.length !== 2 || hard.has(id) || dot(normals[sides[0]], normals[sides[1]]) < least) return [];
    const [one, two] = sides, first = faces[one], [p, q] = edgeEnds(id), at = first.findIndex((v) => v !== p && v !== q), other = faces[two].find((v) => v !== p && v !== q)!, quad = [first[at], first[(at + 1) % 3], other, first[(at + 2) % 3]];
    if (quad[0] === other) return [];
    const n = unit(add(normals[one], normals[two])), turns = quad.map((v, i) => { const a = unit(minus(points[quad[(i + 3) % 4]], points[v])), b = unit(minus(points[quad[(i + 1) % 4]], points[v])); return Math.abs(dot(a, b)) + (dot(cross(b, a), n) <= 0.1 ? 9 : 0); }), worst = Math.max(...turns);
    return worst < 0.88 ? [{ one, two, quad, worst: worst + turns.reduce((sum, v) => sum + v, 0) / 4 }] : [];
  }).sort((a, b) => a.worst - b.worst), taken = new Set<number>(), made: number[][] = [];
  for (const { one, two, quad } of pairs) if (!taken.has(one) && !taken.has(two)) { taken.add(one); taken.add(two); made.push(quad); }
  return [...faces.filter((_, at) => !taken.has(at)), ...made];
}
