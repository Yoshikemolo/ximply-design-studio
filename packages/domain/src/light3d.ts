import type { Vec3 } from "./scene3d";
import { toLight, toScreen } from "./project3d";

/**
 * The colours of a picture already hold the light it was made in. The renderer lights a skin again
 * and passes it through the tone curve of film (ACES), which makes it paler. This undoes both, so
 * that a skin under the light of a new scene looks as in the picture (SC-0198).
 */
/** How much light a matte skin gives back under a new scene, for each part of its colour. */
export const SCENE_GIVES = 1.3;
/** What the surface itself shines back, whatever its colour. */
const SHEEN = 0.01;
/** The two steps of colour of the curve as the renderer has them, row by row, and their inverses. */
const INTO = [0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777], OUT = [1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602];
const EXPOSED = 0.6, UNDO_IN = inverse(INTO), UNDO_OUT = inverse(OUT);
/** The light that the curve turns into a colour of the screen, both from 0 to 1. */
export function beforeFilm(shown: Vec3): Vec3 {
  const bent = times(UNDO_OUT, shown).map((value) => {
    // y = (x (x + a) - b) / (x (c x + d) + e), solved for x.
    const y = Math.max(0, Math.min(0.99, value)), a = 1 - 0.983729 * y, b = 0.0245786 - 0.432951 * y, c = -0.000090537 - 0.238081 * y;
    return (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a);
  }) as Vec3;
  return times(UNDO_IN, bent).map((value) => Math.max(0, value * EXPOSED)) as Vec3;
}
/** The colour of the screen that the curve makes of some light, both from 0 to 1. */
export function onFilm(light: Vec3): Vec3 {
  const bent = times(INTO, light.map((value) => Math.max(0, value) / EXPOSED) as Vec3).map((x) => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081)) as Vec3;
  return times(OUT, bent).map((value) => Math.max(0, Math.min(1, value))) as Vec3;
}
const asked = (shown: Vec3): Vec3 => beforeFilm(shown).map((value) => Math.max(0, value - SHEEN) / SCENE_GIVES) as Vec3;
const back = (r: number, g: number, b: number): Vec3 => {
  const shown: Vec3 = [toLight[r], toLight[g], toLight[b]], light = asked(shown);
  if (Math.max(...light) <= 1) return light;
  // Brighter than any skin can be: the brightest one that is still seen with the same hue.
  let low = 0, high = 1;
  for (let turn = 0; turn < 12; turn++) { const middle = (low + high) / 2; if (Math.max(...asked(shown.map((value) => value * middle) as Vec3)) > 1) high = middle; else low = middle; }
  return asked(shown.map((value) => value * low) as Vec3);
};
/** A colour as it has to be stored to be seen as given. */
export function litBack(hex: string): string { return `#${back(...([1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Vec3)).map((value) => toScreen(value).toString(16).padStart(2, "0")).join("")}`; }
/** The same for a whole picture, in place. */
export function litPixels(data: Uint8ClampedArray): Uint8ClampedArray {
  const known = new Map<number, Vec3>();
  for (let at = 0; at < data.length; at += 4) {
    const key = (data[at] << 16) | (data[at + 1] << 8) | data[at + 2];
    let tone = known.get(key);
    if (!tone) { tone = back(data[at], data[at + 1], data[at + 2]).map(toScreen) as Vec3; known.set(key, tone); }
    data[at] = tone[0]; data[at + 1] = tone[1]; data[at + 2] = tone[2];
  }
  return data;
}
function times(m: readonly number[], [x, y, z]: Vec3): Vec3 { return [0, 3, 6].map((row) => m[row] * x + m[row + 1] * y + m[row + 2] * z) as Vec3; }
function inverse([a, b, c, d, e, f, g, h, i]: number[]): number[] {
  const whole = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((value) => value / whole);
}
