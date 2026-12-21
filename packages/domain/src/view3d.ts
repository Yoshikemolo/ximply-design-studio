import type { Vec3, View3D } from "./scene3d";

/**
 * Turning the point of view of a 3D object about what it looks at (FEAT-0014, SC-0172): the
 * navigation gizmo of the page and of the 3D workspace. Angles are degrees; y is up.
 */
export type ViewAxis = "x" | "-x" | "y" | "-y" | "z" | "-z";
const LIMIT = 89.9;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const length = Math.hypot(...a) || 1; return [a[0] / length, a[1] / length, a[2] / length]; };
const radians = Math.PI / 180;
const clean = (value: number) => (Math.abs(value) < 1e-12 ? 0 : value);

/** Where the view stands about its target: turn about the upright axis, height angle and distance. */
export function viewAngles(view: View3D): { yaw: number; pitch: number; distance: number } {
  const [x, y, z] = sub(view.position, view.target), distance = Math.hypot(x, y, z) || 1;
  return { yaw: Math.atan2(x, z) / radians, pitch: Math.asin(Math.max(-1, Math.min(1, y / distance))) / radians, distance };
}
/** The view at these angles about the same target, never quite straight up or down. */
export function viewAt(view: View3D, yaw: number, pitch: number, distance = viewAngles(view).distance): View3D {
  const height = Math.max(-LIMIT, Math.min(LIMIT, pitch)) * radians, turn = yaw * radians, flat = Math.cos(height) * distance;
  const [tx, ty, tz] = view.target;
  return { ...view, camera: null, position: [clean(tx + Math.sin(turn) * flat), clean(ty + Math.sin(height) * distance), clean(tz + Math.cos(turn) * flat)] };
}
/** Turns the view by so many degrees, as a drag across the gizmo does. */
export function orbitView(view: View3D, yaw: number, pitch: number): View3D {
  const now = viewAngles(view);
  return viewAt(view, now.yaw + yaw, now.pitch + pitch, now.distance);
}
/** The view from one axis, at the same distance: a click on that axis of the gizmo. */
export function axisView(view: View3D, axis: ViewAxis): View3D {
  const yaw = { x: 90, "-x": -90, z: 0, "-z": 180, y: viewAngles(view).yaw, "-y": viewAngles(view).yaw }[axis];
  const pitch = axis === "y" ? 90 : axis === "-y" ? -90 : 0;
  return viewAt(view, yaw, pitch);
}
/**
 * The three axes as the view shows them, for drawing the gizmo: x to the right and y down on
 * the screen, and depth growing away from the eye, so the nearest are drawn last.
 */
export function viewAxes(view: View3D): { axis: ViewAxis; x: number; y: number; depth: number }[] {
  const forward = unit(sub(view.target, view.position)), right = unit(cross(forward, [0, 1, 0])), up = cross(right, forward);
  const axes: [ViewAxis, Vec3][] = [["x", [1, 0, 0]], ["y", [0, 1, 0]], ["z", [0, 0, 1]], ["-x", [-1, 0, 0]], ["-y", [0, -1, 0]], ["-z", [0, 0, -1]]];
  return axes.map(([axis, direction]) => ({ axis, x: clean(dot(direction, right)), y: clean(-dot(direction, up)), depth: clean(dot(direction, forward)) })).sort((a, b) => b.depth - a.depth);
}
