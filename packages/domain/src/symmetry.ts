/**
 * Drawing about an axis of symmetry: the reflection, how the axis is turned and moved, and the
 * paths a drawn half and its mirror make together. The axis belongs to the session; it is never
 * part of a document.
 */
import { Anchor, CurvePath, mapCurves, rotationFromDrag, snapDirection } from "./curves";
import { Point } from "./document";
import { reversePath } from "./path-edit";

export interface SymmetryAxis { a: Point; b: Point }
export interface Area { x: number; y: number; width: number; height: number }

/** The shortest axis, in page units, so that it always has a direction. */
export const MIN_AXIS = 8;
/** Anchors nearer the axis than this, in page units, are on it: rounding, not distance. */
export const ON_AXIS = 1e-4;

const length = (axis: SymmetryAxis) => Math.hypot(axis.b.x - axis.a.x, axis.b.y - axis.a.y);
const direction = (axis: SymmetryAxis): Point => ({ x: (axis.b.x - axis.a.x) / length(axis), y: (axis.b.y - axis.a.y) / length(axis) });
const along = (point: Point, unit: Point, distance: number): Point => ({ x: point.x + unit.x * distance, y: point.y + unit.y * distance });

export const axisCentre = (axis: SymmetryAxis): Point => ({ x: (axis.a.x + axis.b.x) / 2, y: (axis.a.y + axis.b.y) / 2 });

/** The foot of the perpendicular from a point to the line of the axis, which has no ends here. */
export function projectOnAxis(point: Point, axis: SymmetryAxis): Point {
  const unit = direction(axis);
  return along(axis.a, unit, (point.x - axis.a.x) * unit.x + (point.y - axis.a.y) * unit.y);
}
export function axisDistance(point: Point, axis: SymmetryAxis): number {
  const foot = projectOnAxis(point, axis);
  return Math.hypot(point.x - foot.x, point.y - foot.y);
}
export function reflectPoint(point: Point, axis: SymmetryAxis): Point {
  const foot = projectOnAxis(point, axis);
  return { x: 2 * foot.x - point.x, y: 2 * foot.y - point.y };
}
/** The mirror image of a path, with its anchors in the same order. */
export const mirrorPath = (path: CurvePath, axis: SymmetryAxis): CurvePath => mapCurves([path], (point) => reflectPoint(point, axis))[0];

/** A vertical axis in the middle of an area, short enough to turn about its centre inside it. */
export function defaultAxis(area: Area): SymmetryAxis {
  const x = area.x + area.width / 2, y = area.y + area.height / 2, half = Math.max(MIN_AXIS, Math.min(area.width, area.height) * 0.4);
  return { a: { x, y: y - half }, b: { x, y: y + half } };
}

/** How much of the way from one point to another stays inside an area, from 0 to 1. */
function reach(from: Point, to: Point, area: Area): number {
  let share = 1;
  for (const [start, end, low, high] of [[from.x, to.x, area.x, area.x + area.width], [from.y, to.y, area.y, area.y + area.height]]) {
    if (end > high) share = Math.min(share, (high - start) / (end - start));
    if (end < low) share = Math.min(share, (low - start) / (end - start));
  }
  return Math.max(0, share);
}
const between = (from: Point, to: Point, share: number): Point => ({ x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share });

/**
 * Moves one end while the other stays. With an increment the axis keeps to its multiples, as
 * every constrained direction does. The end stays inside the area, where it can be taken again;
 * null when there would be no axis left.
 */
export function moveAxisEnd(axis: SymmetryAxis, end: "a" | "b", point: Point, area: Area, increment?: number): SymmetryAxis | null {
  const fixed = axis[end === "a" ? "b" : "a"];
  const target = increment ? snapDirection(fixed, point, increment) : point;
  const next = { ...axis, [end]: between(fixed, target, reach(fixed, target, area)) };
  return length(next) < MIN_AXIS ? null : next;
}
/**
 * Turns the axis about its centre by the rule the bounding box turns with: the same angle, and
 * the same increments when constrained. An axis that would leave the area is shortened evenly.
 */
export function rotateAxis(axis: SymmetryAxis, start: Point, point: Point, area: Area, constrain = false, increment = 45): SymmetryAxis {
  const centre = axisCentre(axis), half = length(axis) / 2;
  const rotation = (Math.atan2(axis.b.y - axis.a.y, axis.b.x - axis.a.x) * 180) / Math.PI;
  const angle = (rotationFromDrag({ rotation, x: centre.x, y: centre.y, width: 0, height: 0 }, start, point, constrain, increment) * Math.PI) / 180;
  const unit = { x: Math.cos(angle), y: Math.sin(angle) };
  const a = along(centre, unit, -half), b = along(centre, unit, half);
  const share = Math.max(Math.min(reach(centre, a, area), reach(centre, b, area)), Math.min(1, MIN_AXIS / 2 / half));
  return { a: between(centre, a, share), b: between(centre, b, share) };
}
/** Where the rotation handle stands: off the centre, on the side where it stays in the area. */
export function axisRotationHandle(axis: SymmetryAxis, distance: number, area: Area): Point {
  const unit = direction(axis), centre = axisCentre(axis), normal = { x: -unit.y, y: unit.x };
  const handle = along(centre, normal, -distance);
  return reach(centre, handle, area) === 1 ? handle : along(centre, normal, distance);
}

/**
 * Where a constrained segment meets the axis, when that is within reach of where it ends:
 * an anchor can then lie on the axis without leaving its angle.
 */
export function axisCrossing(from: Point, to: Point, axis: SymmetryAxis, radius: number): Point | null {
  const unit = direction(axis), dx = to.x - from.x, dy = to.y - from.y, cross = dx * unit.y - dy * unit.x;
  if (Math.abs(cross) < 1e-9) return null;
  const share = ((axis.a.x - from.x) * unit.y - (axis.a.y - from.y) * unit.x) / cross;
  const point = between(from, to, share);
  return Math.hypot(point.x - to.x, point.y - to.y) <= radius ? point : null;
}

/** The anchor where the half meets its mirror, with each handle the reflection of the other. */
function seam(node: Anchor, kept: "incoming" | "outgoing", axis: SymmetryAxis): Anchor {
  const point = projectOnAxis(node.point, axis), handle = node[kept], mirrored = reflectPoint(handle, axis);
  const dx = handle.x - point.x, dy = handle.y - point.y, unit = direction(axis), size = Math.hypot(dx, dy);
  return {
    point,
    incoming: kept === "incoming" ? { ...handle } : mirrored,
    outgoing: kept === "outgoing" ? { ...handle } : mirrored,
    // Only handles square to the axis make a straight line through it.
    smooth: size > ON_AXIS && Math.abs(dx * unit.x + dy * unit.y) <= size * 1e-6,
  };
}

/**
 * What a drawn half makes with its mirror. Ends on the axis are shared, never doubled: with both
 * on it the result is one closed path, with one it is one open path, and with none, or with a
 * half that is closed already, it is two paths. A half that lies on the axis is its own mirror.
 */
export function symmetricPaths(half: CurvePath, axis: SymmetryAxis, tolerance = ON_AXIS): CurvePath[] {
  const on = (point: Point) => axisDistance(point, axis) <= tolerance;
  const { nodes } = half;
  if (nodes.length < 2 || nodes.every((node) => on(node.point) && on(node.incoming) && on(node.outgoing))) return [structuredClone(half)];
  const first = on(nodes[0].point), last = on(nodes[nodes.length - 1].point);
  if (half.closed || (!first && !last)) return [structuredClone(half), mirrorPath(half, axis)];
  if (!first) return symmetricPaths(reversePath(half), axis, tolerance).map(reversePath);
  const start = seam(nodes[0], "outgoing", axis);
  if (!last) {
    const back = reversePath(mirrorPath(half, axis)).nodes.slice(0, -1);
    return [{ closed: false, nodes: [...back, start, ...structuredClone(nodes.slice(1))] }];
  }
  const middle = nodes.slice(1, -1), back = reversePath(mirrorPath({ closed: false, nodes: middle }, axis)).nodes;
  return [{ closed: true, nodes: [start, ...structuredClone(middle), seam(nodes[nodes.length - 1], "incoming", axis), ...back] }];
}
