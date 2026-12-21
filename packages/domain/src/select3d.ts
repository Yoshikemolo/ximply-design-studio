import type { Point } from "./document";
import { AreaSelectionKind, pointInPolygon, selectionAreaPolygon } from "./selection-area";
import { Scene3D, nodeOf } from "./scene3d";

/**
 * Selection in the 3D workspace (SC-0185): what a press chooses (whole linked sets, one level of
 * links at a time, or parts of a piece) and how (a press, or an area dragged over the view).
 */
export type PickWhat = "object" | "group" | "part";
export type PickArea = "click" | AreaSelectionKind;
export type PartKind = "vertex" | "edge" | "face";
/** An area takes what it touches and is seen, or only what lies wholly inside it, hidden or not, as on the page. */
export type AreaMode = "intersect" | "inside";
/** How a new choice meets what was chosen: replaces it, adds to it, takes from it, or turns each one over. */
export type PickMode = "set" | "add" | "remove" | "toggle";
/**
 * Parts of one piece, each by a point that names it in the coordinates of its shape: a corner
 * itself, the middle of the first segment of an edge, the centre of the first triangle of a face.
 */
export interface PartPick { id: string; kind: PartKind; points: number[] }

/** The levels a press on a piece can choose, from the piece up through what it is linked to. */
function chain(scene: Scene3D, id: string): string[] {
  const levels = [id];
  for (let node = nodeOf(scene, id); node?.parent; ) {
    const parent = nodeOf(scene, node.parent);
    if (!parent || parent.locked || !parent.visible || levels.includes(parent.id)) break;
    levels.push(parent.id);
    node = parent;
  }
  return levels;
}
/** The whole linked set a piece belongs to, as the Select tool of the page takes a whole group. */
export function topOf(scene: Scene3D, id: string): string { return chain(scene, id).at(-1)!; }
/**
 * Group selection, as on the page: a press on a piece chooses it, and each further press on the
 * same piece chooses the next level up of what it is linked to, until the top. `from` is the level
 * the last press on this piece reached, while it is still chosen.
 */
export function climb(scene: Scene3D, id: string, from: string | null): string {
  const levels = chain(scene, id), at = from ? levels.indexOf(from) : -1;
  return at < 0 ? id : levels[Math.min(at + 1, levels.length - 1)];
}
/** What a press or an area chooses among the pieces it met: whole linked sets, or each piece met. */
export function resolvePicks(scene: Scene3D, ids: readonly string[], what: PickWhat): string[] {
  return [...new Set(what === "object" ? ids.map((id) => topOf(scene, id)) : ids)];
}
/** A new list of chosen items from the old one, the items met and the way they are met. */
export function combine<T>(now: readonly T[], met: readonly T[], mode: PickMode, key: (item: T) => string = String): T[] {
  const names = new Set(met.map(key));
  if (mode === "set") return [...met];
  if (mode === "remove") return now.filter((item) => !names.has(key(item)));
  const kept = now.filter((item) => !names.has(key(item)));
  if (mode === "add") return [...kept, ...met];
  const had = new Set(now.map(key));
  return [...kept, ...met.filter((item) => !had.has(key(item)))];
}
const rounded = (value: number) => Math.round(value * 1e5);
/** The name of one part: its piece, its kind and its point, rounded. */
export function partKey(id: string, kind: PartKind, at: ArrayLike<number>, offset = 0): string {
  return `${id}|${kind}|${rounded(at[offset])},${rounded(at[offset + 1])},${rounded(at[offset + 2])}`;
}
/** Parts as a list of one per point. */
export function partItems(parts: readonly PartPick[]): { id: string; kind: PartKind; point: [number, number, number]; key: string }[] {
  return parts.flatMap((part) => Array.from({ length: Math.floor(part.points.length / 3) }, (_, i) => {
    const point: [number, number, number] = [part.points[3 * i], part.points[3 * i + 1], part.points[3 * i + 2]];
    return { id: part.id, kind: part.kind, point, key: partKey(part.id, part.kind, point) };
  }));
}
/** Chosen parts after a press or an area: grouped again by piece and kind. */
export function combineParts(now: readonly PartPick[], met: readonly PartPick[], mode: PickMode): PartPick[] {
  const items = combine(partItems(now), partItems(met), mode, (item) => item.key), out: PartPick[] = [];
  for (const item of items) {
    const part = out.find((other) => other.id === item.id && other.kind === item.kind);
    if (part) part.points.push(...item.point); else out.push({ id: item.id, kind: item.kind, points: [...item.point] });
  }
  return out;
}

// ---- Areas on the screen ----------------------------------------------------------------------
/** The outline of an area dragged over the view, in pixels: as on the page, a circle grows from where the drag began. */
export function areaPolygon(kind: AreaSelectionKind, start: Point, end: Point, points: Point[] = []): Point[] {
  return selectionAreaPolygon({ kind, start, end, points: kind === "lasso" ? points : [start] });
}
function cross(a: Point, b: Point, c: Point): number { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }
function crosses(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p: Point, q: Point, r: Point) => Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
  return (d1 === 0 && on(a, b, c)) || (d2 === 0 && on(a, b, d)) || (d3 === 0 && on(c, d, a)) || (d4 === 0 && on(c, d, b));
}
/** An area ready to be tested against many points, segments and triangles. */
export class Region {
  readonly left: number; readonly right: number; readonly top: number; readonly bottom: number;
  constructor(readonly polygon: Point[]) {
    this.left = Math.min(...polygon.map((p) => p.x)); this.right = Math.max(...polygon.map((p) => p.x));
    this.top = Math.min(...polygon.map((p) => p.y)); this.bottom = Math.max(...polygon.map((p) => p.y));
  }
  get empty(): boolean { return this.polygon.length < 3; }
  contains(p: Point): boolean { return !this.empty && p.x >= this.left && p.x <= this.right && p.y >= this.top && p.y <= this.bottom && pointInPolygon(p, this.polygon); }
  private outside(points: Point[]): boolean {
    return points.every((p) => p.x < this.left) || points.every((p) => p.x > this.right) || points.every((p) => p.y < this.top) || points.every((p) => p.y > this.bottom);
  }
  private edgeCrosses(a: Point, b: Point): boolean {
    const polygon = this.polygon;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) if (crosses(a, b, polygon[j], polygon[i])) return true;
    return false;
  }
  /** Whether a segment of the screen touches the area. */
  touchesSegment(a: Point, b: Point): boolean {
    if (this.empty || this.outside([a, b])) return false;
    return this.contains(a) || this.contains(b) || this.edgeCrosses(a, b);
  }
  /** Whether a triangle of the screen touches the area: a corner inside, an edge across, or the area inside it. */
  touchesTriangle(a: Point, b: Point, c: Point): boolean {
    if (this.empty || this.outside([a, b, c])) return false;
    if (this.contains(a) || this.contains(b) || this.contains(c) || this.edgeCrosses(a, b) || this.edgeCrosses(b, c) || this.edgeCrosses(c, a)) return true;
    const p = this.polygon[0], s1 = cross(a, b, p), s2 = cross(b, c, p), s3 = cross(c, a, p);
    return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
  }
  /**
   * The spans of whole pixels inside the area on each row, by the even-odd rule: the pixel of
   * column x and row y counts when its centre is inside.
   */
  spans(width: number, height: number): { y: number; from: number; to: number }[] {
    const out: { y: number; from: number; to: number }[] = [], polygon = this.polygon;
    if (this.empty) return out;
    for (let y = Math.max(0, Math.floor(this.top)); y <= Math.min(height - 1, Math.ceil(this.bottom)); y++) {
      const centre = y + 0.5, xs: number[] = [];
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[j], b = polygon[i];
        if ((a.y > centre) !== (b.y > centre)) xs.push(a.x + ((centre - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, Math.ceil(xs[k] - 0.5)), to = Math.min(width - 1, Math.floor(xs[k + 1] - 0.5));
        if (to >= from) out.push({ y, from, to });
      }
    }
    return out;
  }
}

// ---- Parts of a piece -------------------------------------------------------------------------
/**
 * The faces, edges and corners of a piece, as a CAD program shows them: its edges are the lines
 * drawn over it (those of a part, or the sharp ones of any other shape), a face is a stretch of
 * triangles that no edge crosses, and a corner is where edges end or meet.
 */
export interface Topology {
  /** For each triangle, its face. Faces are numbered in the order of their first triangle. */
  faceOf: Int32Array;
  faces: number;
  /** For each face, the centre of its first triangle. */
  faceSeeds: Float64Array;
  /** For each edge, its segments; edges are numbered in the order of their first segment. */
  chains: number[][];
  chainOf: Int32Array;
  /** For each edge, the middle of its first segment. */
  chainSeeds: Float64Array;
  corners: Float64Array;
  /** The faces each edge and each corner borders, to tell whether one is seen through a face of its own. */
  chainFaces: Set<number>[];
  cornerFaces: Set<number>[];
}
/** A grid over space that finds what lies near a point without looking at everything. */
class Grid {
  private readonly cells = new Map<string, number[]>();
  constructor(private readonly size: number) {}
  private name(x: number, y: number, z: number) { return `${Math.floor(x / this.size)},${Math.floor(y / this.size)},${Math.floor(z / this.size)}`; }
  add(item: number, min: readonly number[], max: readonly number[]): void {
    for (let x = Math.floor(min[0] / this.size); x <= Math.floor(max[0] / this.size); x++)
      for (let y = Math.floor(min[1] / this.size); y <= Math.floor(max[1] / this.size); y++)
        for (let z = Math.floor(min[2] / this.size); z <= Math.floor(max[2] / this.size); z++) {
          const name = `${x},${y},${z}`, cell = this.cells.get(name);
          if (cell) cell.push(item); else this.cells.set(name, [item]);
        }
  }
  near(x: number, y: number, z: number): number[] { return this.cells.get(this.name(x, y, z)) ?? []; }
}
function segmentGap(values: ArrayLike<number>, segment: number, x: number, y: number, z: number): number {
  const at = segment * 6, ax = values[at], ay = values[at + 1], az = values[at + 2], dx = values[at + 3] - ax, dy = values[at + 4] - ay, dz = values[at + 5] - az;
  const length = dx * dx + dy * dy + dz * dz, t = length > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / length)) : 0;
  return Math.hypot(ax + t * dx - x, ay + t * dy - y, az + t * dz - z);
}
/**
 * The topology of a piece from its triangles (positions, and an index or none) and its edges as
 * segments, both in the same coordinates.
 */
export function topology(positions: ArrayLike<number>, index: ArrayLike<number> | null, segments: ArrayLike<number>): Topology {
  const corner = (triangle: number, k: number) => (index ? index[triangle * 3 + k] : triangle * 3 + k);
  const triangles = Math.floor((index ? index.length : positions.length / 3) / 3), count = Math.floor(segments.length / 6);
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) for (let axis = 0; axis < 3; axis++) { min[axis] = Math.min(min[axis], positions[i + axis]); max[axis] = Math.max(max[axis], positions[i + axis]); }
  if (!Number.isFinite(min[0])) { min = [0, 0, 0]; max = [0, 0, 0]; }
  const size = Math.max(1e-9, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2])), near = size * 1e-5, key = (x: number, y: number, z: number) => `${Math.round(x / near)},${Math.round(y / near)},${Math.round(z / near)}`;
  // Edges: chains of segments, running on through each end that meets exactly one other.
  const ends = new Map<string, number[]>(), endKey = (segment: number, end: number) => { const at = segment * 6 + end * 3; return key(segments[at], segments[at + 1], segments[at + 2]); };
  for (let segment = 0; segment < count; segment++) for (const end of [0, 1]) { const name = endKey(segment, end), list = ends.get(name); if (list) list.push(segment); else ends.set(name, [segment]); }
  const chainOf = new Int32Array(count).fill(-1), chains: number[][] = [];
  for (let start = 0; start < count; start++) {
    if (chainOf[start] >= 0) continue;
    const label = chains.length, members = [start], queue = [start];
    chainOf[start] = label;
    while (queue.length) {
      const segment = queue.pop()!;
      for (const end of [0, 1]) {
        const meeting = ends.get(endKey(segment, end)) ?? [];
        if (meeting.length !== 2) continue;
        for (const other of meeting) if (chainOf[other] < 0) { chainOf[other] = label; members.push(other); queue.push(other); }
      }
    }
    chains.push(members.sort((a, b) => a - b));
  }
  const chainSeeds = new Float64Array(chains.length * 3);
  chains.forEach((members, label) => { const at = members[0] * 6; for (let axis = 0; axis < 3; axis++) chainSeeds[label * 3 + axis] = (segments[at + axis] + segments[at + 3 + axis]) / 2; });
  // Corners: ends where an edge stops or where edges meet.
  const cornerNames: string[] = [], cornerList: number[] = [];
  for (const [name, meeting] of ends) if (meeting.length !== 2) {
    const segment = meeting[0], at = segment * 6 + (endKey(segment, 0) === name ? 0 : 3);
    cornerNames.push(name); cornerList.push(segments[at], segments[at + 1], segments[at + 2]);
  }
  // Faces: triangles joined across every side that no edge runs along.
  const cell = size / 64, grid = new Grid(cell), tolerance = size * 1e-4;
  for (let segment = 0; segment < count; segment++) {
    const at = segment * 6, lo = [0, 1, 2].map((axis) => Math.min(segments[at + axis], segments[at + 3 + axis]) - tolerance), hi = [0, 1, 2].map((axis) => Math.max(segments[at + axis], segments[at + 3 + axis]) + tolerance);
    grid.add(segment, lo, hi);
  }
  const onEdge = (x: number, y: number, z: number): number => {
    let best = -1, gap = tolerance;
    for (const segment of grid.near(x, y, z)) { const d = segmentGap(segments, segment, x, y, z); if (d <= gap) { gap = d; best = segment; } }
    return best;
  };
  const vertexKey = (i: number) => key(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
  const sides = new Map<string, number[]>(), names: string[][] = [];
  for (let triangle = 0; triangle < triangles; triangle++) {
    const ids = [corner(triangle, 0), corner(triangle, 1), corner(triangle, 2)], own = ids.map(vertexKey);
    names.push(own);
    for (const [p, q] of [[0, 1], [1, 2], [2, 0]]) {
      if (own[p] === own[q]) continue;
      const name = own[p] < own[q] ? own[p] + "|" + own[q] : own[q] + "|" + own[p], list = sides.get(name);
      if (list) list.push(triangle); else sides.set(name, [triangle]);
    }
  }
  // Which edge each side of a triangle lies along, if any: its two ends and its middle on one segment's chain.
  const sideEdge = new Map<string, number>();
  for (const [name] of sides) {
    const [p, q] = name.split("|").map((part) => part.split(",").map((value) => Number(value) * near));
    const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2], segment = onEdge(mid[0], mid[1], mid[2]);
    if (segment >= 0 && onEdge(p[0], p[1], p[2]) >= 0 && onEdge(q[0], q[1], q[2]) >= 0) sideEdge.set(name, chainOf[segment]);
  }
  const faceOf = new Int32Array(triangles).fill(-1);
  let faces = 0;
  const seeds: number[] = [];
  for (let start = 0; start < triangles; start++) {
    if (faceOf[start] >= 0) continue;
    const label = faces++, queue = [start];
    faceOf[start] = label;
    for (let axis = 0; axis < 3; axis++) seeds.push((positions[corner(start, 0) * 3 + axis] + positions[corner(start, 1) * 3 + axis] + positions[corner(start, 2) * 3 + axis]) / 3);
    while (queue.length) {
      const triangle = queue.pop()!, own = names[triangle];
      for (const [p, q] of [[0, 1], [1, 2], [2, 0]]) {
        if (own[p] === own[q]) continue;
        const name = own[p] < own[q] ? own[p] + "|" + own[q] : own[q] + "|" + own[p];
        if (sideEdge.has(name)) continue;
        for (const other of sides.get(name) ?? []) if (faceOf[other] < 0) { faceOf[other] = label; queue.push(other); }
      }
    }
  }
  const chainFaces = chains.map(() => new Set<number>());
  for (const [name, label] of sideEdge) for (const triangle of sides.get(name) ?? []) chainFaces[label].add(faceOf[triangle]);
  const cornerAt = new Map(cornerNames.map((name, i) => [name, i])), cornerFaces = cornerNames.map(() => new Set<number>());
  for (let triangle = 0; triangle < triangles; triangle++) for (const name of names[triangle]) { const i = cornerAt.get(name); if (i !== undefined) cornerFaces[i].add(faceOf[triangle]); }
  return { faceOf, faces, faceSeeds: Float64Array.from(seeds), chains, chainOf, chainSeeds, corners: Float64Array.from(cornerList), chainFaces, cornerFaces };
}
/** The nearest of a list of x, y, z points to a point, or -1 when none is within reach. */
export function nearestPoint(points: ArrayLike<number>, x: number, y: number, z: number, reach = Infinity): number {
  let best = -1, gap = reach;
  for (let i = 0; i * 3 + 2 < points.length; i++) { const d = Math.hypot(points[i * 3] - x, points[i * 3 + 1] - y, points[i * 3 + 2] - z); if (d <= gap) { gap = d; best = i; } }
  return best;
}
