import type { SketchPlane } from "./part3d";
import type { Outline3D, Vec3 } from "./scene3d";

/**
 * Sketches on a face of a part, as a CAD program draws them (FEAT-0014, SC-0177): a plane on the
 * face, shapes drawn in its own two coordinates, and outlines with their holes for an extrusion
 * that adds to the part or cuts it. The plane follows the kernel: y = normal × x.
 */
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const length = Math.hypot(...a) || 1; return [a[0] / length, a[1] / length, a[2] / length]; };
const clean = (value: number) => (Math.abs(value) < 1e-12 ? 0 : value);

/** The plane of a face through a point of it: its x runs along the x of space, or along z when the face looks along x. */
export function facePlane(point: Vec3, normal: Vec3): SketchPlane {
  const n = unit(normal), seed: Vec3 = Math.abs(n[0]) > 0.9 ? [0, 0, -Math.sign(n[0]) || -1] : [1, 0, 0];
  const along = dot(seed, n), x = unit([seed[0] - along * n[0], seed[1] - along * n[1], seed[2] - along * n[2]]);
  return { origin: [...point] as Vec3, normal: n.map(clean) as Vec3, xAxis: x.map(clean) as Vec3 };
}
export function planeY(plane: SketchPlane): Vec3 { return cross(plane.normal, plane.xAxis); }
/** A point of space in the two coordinates of the plane. */
export function toPlane(plane: SketchPlane, point: Vec3): [number, number] {
  const d: Vec3 = [point[0] - plane.origin[0], point[1] - plane.origin[1], point[2] - plane.origin[2]];
  return [dot(d, plane.xAxis), dot(d, planeY(plane))];
}
/** A point of the plane in space. */
export function fromPlane(plane: SketchPlane, u: number, v: number): Vec3 {
  const y = planeY(plane);
  return [0, 1, 2].map((axis) => plane.origin[axis] + u * plane.xAxis[axis] + v * y[axis]) as Vec3;
}

/** A closed outline as x, y pairs of the plane. */
export type Ring = number[];
export function rectangle(a: [number, number], b: [number, number]): Ring {
  return [a[0], a[1], b[0], a[1], b[0], b[1], a[0], b[1]];
}
/** A circle as a polygon fine enough to look round: about one corner every 4°, never fewer than 24. */
export function circle(centre: [number, number], radius: number, sides = 96): Ring {
  const n = Math.max(24, Math.round(sides));
  return Array.from({ length: n }, (_, i) => { const turn = (i / n) * Math.PI * 2; return [centre[0] + Math.cos(turn) * radius, centre[1] + Math.sin(turn) * radius]; }).flat();
}
/** A regular polygon of so many sides, one corner pointing to where the drag ended. */
export function polygon(centre: [number, number], corner: [number, number], sides: number): Ring {
  const radius = Math.hypot(corner[0] - centre[0], corner[1] - centre[1]), start = Math.atan2(corner[1] - centre[1], corner[0] - centre[0]);
  return Array.from({ length: sides }, (_, i) => { const turn = start + (i / sides) * Math.PI * 2; return [centre[0] + Math.cos(turn) * radius, centre[1] + Math.sin(turn) * radius]; }).flat();
}
const area = (ring: Ring) => { let sum = 0; for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; sum += ring[i] * ring[j + 1] - ring[j] * ring[i + 1]; } return sum / 2; };
function inside(ring: Ring, x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, ay, bx, by] = [ring[i], ring[i + 1], ring[j], ring[j + 1]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}
/** Whether a ring has some size, so that a slip of the hand draws nothing. */
export function usable(ring: Ring, least = 1e-6): boolean { return ring.length >= 6 && Math.abs(area(ring)) > least; }
/**
 * The rings of a sketch as outlines with holes: a ring inside another is a hole of it, and one
 * inside a hole is solid again. Outlines turn counterclockwise and holes clockwise.
 */
export function sketchOutlines(rings: readonly Ring[]): Outline3D[] {
  const sorted = rings.filter((ring) => usable(ring)).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
  const holders = sorted.map((ring, index) => sorted.slice(0, index).flatMap((other, at) => (inside(other, ring[0], ring[1]) ? [at] : [])));
  const turned = (ring: Ring, counter: boolean): number[] => {
    if ((area(ring) > 0) === counter) return [...ring];
    const out: number[] = [];
    for (let i = ring.length - 2; i >= 0; i -= 2) out.push(ring[i], ring[i + 1]);
    return out;
  };
  return sorted.flatMap((ring, index) => (holders[index].length % 2 ? [] : [{
    points: turned(ring, true),
    holes: sorted.flatMap((other, at) => (holders[at].length === holders[index].length + 1 && holders[at].includes(index) ? [turned(other, false)] : [])),
  }]));
}

// ---- Snapping while sketching, as a CAD program offers it (SC-0177) ---------------------------------
export type SnapKind = "vertex" | "midpoint" | "intersection" | "centre" | "tangent";
export const SNAP_KINDS: readonly SnapKind[] = ["vertex", "midpoint", "intersection", "centre", "tangent"];
export interface SnapTarget { at: [number, number]; kind: SnapKind }
/** Segments of the plane as u1, v1, u2, v2. */
export type Segment = [number, number, number, number];
/** The ring of a circle drawn in a sketch: its centre and radius, or null for any other ring. */
export function ringCircle(ring: Ring): { centre: [number, number]; radius: number } | null {
  const n = ring.length / 2;
  if (n < 24) return null;
  let cu = 0, cv = 0;
  for (let i = 0; i < ring.length; i += 2) { cu += ring[i]; cv += ring[i + 1]; }
  cu /= n; cv /= n;
  const radius = Math.hypot(ring[0] - cu, ring[1] - cv);
  for (let i = 0; i < ring.length; i += 2) if (Math.abs(Math.hypot(ring[i] - cu, ring[i + 1] - cv) - radius) > 1e-7 * Math.max(1, radius)) return null;
  return { centre: [cu, cv], radius };
}
/** The sides of a ring, its circle left out: a circle has no sides to snap to, only its centre. */
export function ringSides(ring: Ring): Segment[] {
  if (ringCircle(ring)) return [];
  const out: Segment[] = [];
  for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; out.push([ring[i], ring[i + 1], ring[j], ring[j + 1]]); }
  return out;
}
/** Where two segments cross, if they do. */
function crossing([a, b, c, d]: Segment, [e, f, g, h]: Segment): [number, number] | null {
  const den = (c - a) * (h - f) - (d - b) * (g - e);
  if (Math.abs(den) < 1e-15) return null;
  const t = ((e - a) * (h - f) - (f - b) * (g - e)) / den, s = ((e - a) * (d - b) - (f - b) * (c - a)) / den;
  return t >= -1e-9 && t <= 1 + 1e-9 && s >= -1e-9 && s <= 1 + 1e-9 ? [a + t * (c - a), b + t * (d - b)] : null;
}
/**
 * The points a drawn point may snap to: corners and ends, middles of sides and of the edges of
 * the face, crossings, and centres of circles and of the face. Only the kinds asked for.
 */
export function snapTargets(rings: readonly Ring[], edges: readonly Segment[], faceCentre: [number, number] | null, kinds: ReadonlySet<SnapKind>): SnapTarget[] {
  const out: SnapTarget[] = [], sides = [...rings.flatMap(ringSides), ...edges];
  if (kinds.has("vertex")) {
    for (const ring of rings) if (!ringCircle(ring)) for (let i = 0; i < ring.length; i += 2) out.push({ at: [ring[i], ring[i + 1]], kind: "vertex" });
    for (const [a, b, c, d] of edges) out.push({ at: [a, b], kind: "vertex" }, { at: [c, d], kind: "vertex" });
  }
  if (kinds.has("midpoint")) for (const [a, b, c, d] of sides) out.push({ at: [(a + c) / 2, (b + d) / 2], kind: "midpoint" });
  if (kinds.has("centre")) {
    for (const ring of rings) { const round = ringCircle(ring); if (round) out.push({ at: round.centre, kind: "centre" }); }
    if (faceCentre) out.push({ at: faceCentre, kind: "centre" });
  }
  if (kinds.has("intersection") && sides.length <= 600) for (let i = 0; i < sides.length; i++) for (let j = i + 1; j < sides.length; j++) {
    const hit = crossing(sides[i], sides[j]);
    // Corners where two sides of one ring meet are vertices already.
    if (hit && !out.some((target) => Math.hypot(target.at[0] - hit[0], target.at[1] - hit[1]) < 1e-9)) out.push({ at: hit, kind: "intersection" });
  }
  return out;
}
/** The nearest target within reach of a point, or null. */
export function snapTo(at: [number, number], targets: readonly SnapTarget[], reach: number): SnapTarget | null {
  let best: SnapTarget | null = null, gap = reach;
  for (const target of targets) { const d = Math.hypot(target.at[0] - at[0], target.at[1] - at[1]); if (d <= gap) { gap = d; best = target; } }
  return best;
}
/** A radius that makes a circle touch a straight side, when the drawn one comes within reach of it. */
export function tangentRadius(centre: [number, number], radius: number, sides: readonly Segment[], reach: number): number | null {
  let best: number | null = null, gap = reach;
  for (const [a, b, c, d] of sides) {
    const length = Math.hypot(c - a, d - b);
    if (length < 1e-12) continue;
    const t = ((centre[0] - a) * (c - a) + (centre[1] - b) * (d - b)) / (length * length);
    if (t < 0 || t > 1) continue;
    const distance = Math.abs((c - a) * (centre[1] - b) - (d - b) * (centre[0] - a)) / length;
    if (Math.abs(distance - radius) <= gap) { gap = Math.abs(distance - radius); best = distance; }
  }
  return best;
}
/** A ring moved by an offset in the plane. */
export function moveRing(ring: Ring, du: number, dv: number): Ring { return ring.map((value, i) => value + (i % 2 ? dv : du)); }
/** The ring under a point: inside it, or within reach of its outline; the smallest one wins. */
export function ringAt(rings: readonly Ring[], at: [number, number], reach: number): number | null {
  let best: number | null = null, size = Infinity;
  rings.forEach((ring, index) => {
    const near = inside(ring, at[0], at[1]) || ringSides(ring.length >= 48 && ringCircle(ring) ? ring.slice(0, 0) : ring).some(([a, b, c, d]) => {
      const length = Math.hypot(c - a, d - b) || 1, t = Math.max(0, Math.min(1, ((at[0] - a) * (c - a) + (at[1] - b) * (d - b)) / (length * length)));
      return Math.hypot(a + t * (c - a) - at[0], b + t * (d - b) - at[1]) <= reach;
    });
    const round = ringCircle(ring), nearCircle = round ? Math.abs(Math.hypot(at[0] - round.centre[0], at[1] - round.centre[1]) - round.radius) <= reach : false;
    if ((near || nearCircle) && Math.abs(area(ring)) < size) { size = Math.abs(area(ring)); best = index; }
  });
  return best;
}

// ---- Dimensions of sketch shapes ------------------------------------------------------------------
/** What a shape measures: the diameter of a circle, or the width and height of any other shape. */
export type RingSize = { kind: "circle"; diameter: number } | { kind: "box"; width: number; height: number };
function box(ring: Ring): { minU: number; minV: number; maxU: number; maxV: number } {
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (let i = 0; i < ring.length; i += 2) { minU = Math.min(minU, ring[i]); maxU = Math.max(maxU, ring[i]); minV = Math.min(minV, ring[i + 1]); maxV = Math.max(maxV, ring[i + 1]); }
  return { minU, minV, maxU, maxV };
}
export function ringSize(ring: Ring): RingSize {
  const round = ringCircle(ring);
  if (round) return { kind: "circle", diameter: round.radius * 2 };
  const { minU, minV, maxU, maxV } = box(ring);
  return { kind: "box", width: maxU - minU, height: maxV - minV };
}
/**
 * A shape given a new size: a circle keeps its centre, any other shape keeps its lower left
 * corner and stretches along each axis of the plane to the width and height asked for.
 */
export function resizeRing(ring: Ring, size: RingSize): Ring {
  const round = ringCircle(ring);
  if (round && size.kind === "circle") return circle(round.centre, Math.max(1e-9, size.diameter / 2), ring.length / 2);
  if (size.kind !== "box") return ring;
  const { minU, minV, maxU, maxV } = box(ring), su = maxU - minU > 1e-12 ? size.width / (maxU - minU) : 1, sv = maxV - minV > 1e-12 ? size.height / (maxV - minV) : 1;
  return ring.map((value, i) => (i % 2 ? minV + (value - minV) * sv : minU + (value - minU) * su));
}
/** Where the measures of a shape are written in the view: under its bottom side and beside its right one, or across a circle. */
export function sizeLabels(ring: Ring): { at: [number, number]; value: number }[] {
  const size = ringSize(ring);
  if (size.kind === "circle") { const round = ringCircle(ring)!; return [{ at: [round.centre[0], round.centre[1] - round.radius * 0.15], value: size.diameter }]; }
  const { minU, minV, maxU, maxV } = box(ring), gap = Math.max(maxU - minU, maxV - minV) * 0.08;
  return [{ at: [(minU + maxU) / 2, minV - gap], value: size.width }, { at: [maxU + gap, (minV + maxV) / 2], value: size.height }];
}

/**
 * A point added to a line drawn point by point, as the Pen tool of Illustrator draws straight
 * segments (SC-0182). A point within reach of the first one, once there are three, closes the line
 * into a shape; one that falls on the last point is left out. A closed line without area is
 * dropped. The line is x, y pairs of the plane.
 */
export function addPathPoint(path: readonly number[], at: [number, number], reach: number): { path: number[]; ring: Ring | null } {
  const count = path.length / 2;
  if (count >= 3 && Math.hypot(at[0] - path[0], at[1] - path[1]) <= reach) return { path: [], ring: usable(path as Ring) ? [...path] : null };
  if (count && Math.hypot(at[0] - path[path.length - 2], at[1] - path[path.length - 1]) <= reach * 1e-3) return { path: [...path], ring: null };
  return { path: [...path, at[0], at[1]], ring: null };
}
/** A line still open closed into a shape, as pressing Enter does; null when it has no area. */
export function closePath(path: readonly number[]): Ring | null {
  return path.length >= 6 && usable(path as Ring) ? [...path] : null;
}
/**
 * A point moved onto the nearest direction from another that is a multiple of 45 degrees, at the
 * same distance along it, as Shift constrains a segment in Illustrator.
 */
export function constrain45(from: [number, number], to: [number, number]): [number, number] {
  const dx = to[0] - from[0], dy = to[1] - from[1], step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step, along = dx * Math.cos(angle) + dy * Math.sin(angle);
  return [from[0] + Math.cos(angle) * along, from[1] + Math.sin(angle) * along];
}
