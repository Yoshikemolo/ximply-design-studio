import { XY_PLANE, type Feature3D, type SketchPlane } from "./part3d";
import type { Outline3D } from "./scene3d";

/**
 * Procedural spur gears for parts (FEAT-0014): the outline of a standard involute gear, exact to
 * the sampling of its curves, and the extrusion that makes it a solid of the part.
 *
 * A standard spur gear of z teeth and module m has its pitch circle at m z / 2, its teeth reaching
 * one module above it (the addendum) and its gaps 1.25 modules below it (the dedendum). The
 * flanks are involutes of the base circle, the pitch radius times the cosine of the pressure
 * angle, so two gears of one module and pressure angle roll on each other at m (z1 + z2) / 2.
 * Below the base circle, when the root is lower, the flank goes on straight towards the centre, as
 * drawings of gears show it; the root fillet that a cutting tool leaves is not drawn.
 */
export interface GearOptions {
  teeth: number;
  /** Module, in metres: the pitch diameter divided by the number of teeth. */
  module: number;
  /** Degrees; 20 by default, as in ISO 53. */
  pressureAngle?: number;
  /** Radius of a round hole in the middle, in metres; 0 for none. */
  bore?: number;
  /** How much thinner each tooth is than half the circular pitch, measured along the pitch circle, in metres. */
  backlash?: number;
}
export const MIN_TEETH = 6;
export const MAX_TEETH = 300;
/** Samples along each involute flank, closer together near the base circle where it bends most. */
const FLANK_SAMPLES = 16;
/** Corners of the circle of a bore: as many as the kernel needs to take a ring for a true circle. */
const BORE_CORNERS = 96;

export interface GearGeometry { pitch: number; base: number; outer: number; root: number }
/** The circles of a gear, in metres: pitch, base, outer (addendum) and root (dedendum). */
export function gearGeometry(teeth: number, module: number, pressureAngle = 20): GearGeometry {
  const pitch = (module * teeth) / 2;
  return { pitch, base: pitch * Math.cos((pressureAngle * Math.PI) / 180), outer: pitch + module, root: pitch - 1.25 * module };
}

/** The involute function: the polar angle the involute has turned when its pressure angle is a. */
const involute = (angle: number) => Math.tan(angle) - angle;

/**
 * The outline of a spur gear, its points counterclockwise and the bore, when there is one, a
 * clockwise hole. The first tooth points along +x; the outline is symmetric about that line and
 * repeats every 360 / teeth degrees. Throws a RangeError for a gear that cannot be made.
 */
export function gearOutline({ teeth, module, pressureAngle = 20, bore = 0, backlash = 0 }: GearOptions): Outline3D {
  if (!Number.isInteger(teeth) || teeth < MIN_TEETH || teeth > MAX_TEETH) throw new RangeError(`A gear has ${MIN_TEETH} to ${MAX_TEETH} teeth`);
  if (!(Number.isFinite(module) && module > 0)) throw new RangeError("The module of a gear must be positive");
  if (!(Number.isFinite(pressureAngle) && pressureAngle >= 14.5 && pressureAngle <= 30)) throw new RangeError("The pressure angle of a gear is 14.5 to 30 degrees");
  if (!(Number.isFinite(bore) && bore >= 0)) throw new RangeError("The bore of a gear cannot be negative");
  if (!(Number.isFinite(backlash) && backlash >= 0)) throw new RangeError("The backlash of a gear cannot be negative");
  const { pitch, base, outer, root } = gearGeometry(teeth, module, pressureAngle);
  const alpha = (pressureAngle * Math.PI) / 180, step = (2 * Math.PI) / teeth;
  // Half the angle a tooth fills at the pitch circle, then at any radius on its involute.
  const halfAtPitch = (Math.PI * module / 2 - backlash) / (2 * pitch);
  const halfAt = (radius: number) => halfAtPitch + involute(alpha) - involute(Math.acos(Math.min(1, base / radius)));
  const low = Math.max(base, root), halfLow = halfAt(low), halfTip = halfAt(outer);
  if (!(halfTip > 0)) throw new RangeError("The teeth of this gear would come to a point below the outer circle");
  if (!(halfLow < step / 2)) throw new RangeError("The teeth of this gear would leave no gap at the root");
  if (bore >= root) throw new RangeError("The bore of a gear must be smaller than its root circle");
  // One flank from the bottom up, as radius and half angle; the other is its mirror image.
  const flank: [number, number][] = [];
  if (root < base) flank.push([root, halfAt(base)]);
  for (let i = 0; i <= FLANK_SAMPLES; i++) {
    const t = (1 - Math.cos((Math.PI * i) / FLANK_SAMPLES)) / 2, radius = low + (outer - low) * t;
    flank.push([radius, halfAt(radius)]);
  }
  const tipSamples = 4, rootSamples = 6, points: number[] = [];
  const put = (radius: number, angle: number) => points.push(radius * Math.cos(angle), radius * Math.sin(angle));
  for (let tooth = 0; tooth < teeth; tooth++) {
    const middle = tooth * step;
    // The half of the root gap before the tooth, from the middle of the gap.
    for (let i = 0; i < rootSamples; i++) put(root, middle - step / 2 + (step / 2 - halfLow) * (i / rootSamples));
    for (const [radius, half] of flank) put(radius, middle - half);
    for (let i = 1; i < tipSamples; i++) put(outer, middle - halfTip + 2 * halfTip * (i / tipSamples));
    for (const [radius, half] of [...flank].reverse()) put(radius, middle + half);
    for (let i = 1; i < rootSamples; i++) put(root, middle + halfLow + (step / 2 - halfLow) * (i / rootSamples));
  }
  const holes = bore > 0 ? [Array.from({ length: BORE_CORNERS }, (_, i) => [bore * Math.cos((-2 * Math.PI * i) / BORE_CORNERS), bore * Math.sin((-2 * Math.PI * i) / BORE_CORNERS)]).flat()] : [];
  return { points, holes };
}

/**
 * A gear as the first feature of a part: its outline extruded by the face width along the normal
 * of the plane, as a new solid.
 */
export function gearFeature(options: GearOptions & { id: string; name: string; width: number; plane?: SketchPlane }): Feature3D {
  const { id, name, width, plane = XY_PLANE, ...gear } = options;
  if (!(Number.isFinite(width) && width > 0)) throw new RangeError("The face width of a gear must be positive");
  return { id, name, suppressed: false, type: "extrude", plane, profile: [gearOutline(gear)], depth: width, back: 0, symmetric: false, draft: 0, operation: "new" };
}
