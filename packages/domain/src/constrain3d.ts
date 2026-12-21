import type { Vec3 } from "./scene3d";

/**
 * Shift on the handles of the 3D workspace, as it constrains a drag on the page (SC-0176): a
 * move on a plane keeps to one of its two axes or to the exact diagonal between them, like the
 * 0°, 45° and 90° of the page; a scale on a plane or on the centre changes its axes alike. A
 * handle of one axis is already constrained, so it is left as it is.
 *
 * Axes are named as the handles name them: X, Y, Z, two of them for a plane, XYZ for the centre.
 * Values are measured along the axes of the handles.
 */
const index = { X: 0, Y: 1, Z: 2 } as const;
const axesOf = (handle: string) => [...handle].flatMap((letter) => (letter in index ? [index[letter as keyof typeof index]] : []));
/** tan(67.5°): beyond it a move is nearer one axis than the diagonal. */
const DIAGONAL = 1 + Math.SQRT2;

export function constrainMove(delta: Vec3, handle: string): Vec3 {
  const axes = axesOf(handle);
  if (axes.length < 2) return delta;
  const out: Vec3 = [0, 0, 0];
  if (axes.length === 3) {
    // The free handle keeps to the axis along which it went furthest.
    const main = axes.reduce((best, axis) => (Math.abs(delta[axis]) > Math.abs(delta[best]) ? axis : best), axes[0]);
    out[main] = delta[main];
    return out;
  }
  const [a, b] = axes, x = delta[a], y = delta[b];
  if (Math.abs(x) >= DIAGONAL * Math.abs(y)) out[a] = x;
  else if (Math.abs(y) >= DIAGONAL * Math.abs(x)) out[b] = y;
  else {
    // On the diagonal both go as far, keeping their directions.
    const far = (Math.abs(x) + Math.abs(y)) / 2;
    out[a] = Math.sign(x) * far;
    out[b] = Math.sign(y) * far;
  }
  return out;
}
/** A scale whose axes on the handle change alike: by the factor that changed most, the others kept. */
export function constrainScale(scale: Vec3, handle: string): Vec3 {
  const axes = axesOf(handle);
  if (axes.length < 2) return scale;
  const lead = axes.reduce((best, axis) => (Math.abs(scale[axis] - 1) > Math.abs(scale[best] - 1) ? axis : best), axes[0]);
  const out: Vec3 = [...scale];
  for (const axis of axes) out[axis] = scale[lead];
  return out;
}
/** Shift turns in steps of 45°, as on the page. */
export const SHIFT_TURN = 45;
