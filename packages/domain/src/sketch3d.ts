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
