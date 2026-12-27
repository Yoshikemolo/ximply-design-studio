import { rgbOf } from "./sculpt3d";
import { toScreen } from "./project3d";

/** An eye as one ball, with its iris, its pupil and its lights painted on it under a clear bulge (SC-0198). */
export interface Eye3D {
  radius: number;
  white: string;
  /** Sizes are parts of the ball: 1 is an iris as wide as the eye. */
  iris: { size: number; color: string; inner: string; ring: string };
  /** Its size is a part of the iris. */
  pupil: { size: number; color: string; shape: "round" | "slit" | "bar" };
  /** Each light is placed from the middle of the iris, right and up, in radii of the iris. */
  lights: { at: [number, number]; size: number }[];
  /** Where it looks, in degrees to its right and up from straight ahead, +Z. */
  gaze: [number, number];
  /** How much the threads of a real iris show; 0 for a drawing. */
  threads: number;
  /** How much the upper lid darkens the eye. */
  shade: number;
}
const RINGS = 40, TURNS = 64;
/** The ball about +Z, its picture laid from the middle of the iris outwards, with more room for the iris. */
const spread = (angle: number) => 0.5 * (angle / Math.PI) ** 0.6;
export function eyeMesh({ radius, iris, gaze }: Eye3D): { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array } {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [], half = Math.asin(Math.min(0.98, iris.size)), across = (gaze[0] * Math.PI) / 180, upward = (gaze[1] * Math.PI) / 180;
  const turned = ([x, y, z]: number[]) => { const b = y * Math.cos(upward) + z * Math.sin(upward), c = z * Math.cos(upward) - y * Math.sin(upward); return [x * Math.cos(across) + c * Math.sin(across), b, c * Math.cos(across) - x * Math.sin(across)]; };
  for (let i = 0; i <= RINGS; i++) for (let j = 0; j <= TURNS; j++) {
    const angle = Math.PI * (i / RINGS) ** 1.4, turn = (j / TURNS) * 2 * Math.PI, way = [Math.sin(angle) * Math.cos(turn), Math.sin(angle) * Math.sin(turn), Math.cos(angle)];
    // The cornea stands out a little over the iris.
    const bulge = 1 + 0.07 * Math.max(0, 1 - (angle / (half * 1.15)) ** 2);
    positions.push(...turned(way.map((value) => value * radius * bulge))); normals.push(...turned(way));
    uvs.push(0.5 + spread(angle) * Math.cos(turn), 0.5 + spread(angle) * Math.sin(turn));
    if (i < RINGS && j < TURNS) { const a = i * (TURNS + 1) + j, b = a + TURNS + 1; if (i) indices.push(a, b, a + 1); if (i < RINGS - 1) indices.push(a + 1, b, b + 1); }
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
}
/** The picture of the eye, laid on it from the middle of the iris outwards. */
export function eyePicture(eye: Eye3D, size: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(size * size * 4), { iris, pupil } = eye, half = Math.asin(Math.min(0.98, iris.size)), [white, color, inner, ring, dark] = [eye.white, iris.color, iris.inner, iris.ring, pupil.color].map(rgbOf);
  const soft = (edge: number, value: number, wide: number) => { const t = Math.max(0, Math.min(1, 0.5 + (edge - value) / wide)); return t * t * (3 - 2 * t); };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = ((x + 0.5) / size - 0.5) * 2, v = (0.5 - (y + 0.5) / size) * 2, away = Math.hypot(u, v), angle = Math.PI * Math.min(1, away) ** (1 / 0.6);
    // Distances as seen from the front, with the radius of the iris as 1.
    const far = Math.sin(Math.min(Math.PI / 2, angle)) / Math.sin(half) + Math.max(0, angle - Math.PI / 2), a = away ? (u / away) * far : 0, b = away ? (v / away) * far : 0, turn = Math.atan2(v, u);
    const tone = [...white], mix = (to: readonly number[], share: number) => { for (let k = 0; k < 3; k++) tone[k] += (to[k] - tone[k]) * share; }, on = soft(1, far, 0.06);
    if (on > 0) {
      const thread = eye.threads * 0.35 * (Math.sin(turn * 47 + 3 * Math.sin(turn * 5)) * 0.6 + Math.sin(turn * 83 + far * 6) * 0.4) * Math.min(1, far * 1.6), body = color.map((value) => value * (1 + thread));
      // The light that comes in from above gathers in the lower half.
      const low = Math.max(0, Math.min(1, 0.5 - b * 0.75)) * soft(0.92, far, 0.5), here = body.map((value, k) => value + (inner[k] - value) * low);
      mix(here, on); mix(ring, on * (1 - soft(0.86, far, 0.24)));
      const within = pupil.shape === "round" ? far / pupil.size : pupil.shape === "slit" ? Math.hypot(a / (pupil.size * 0.32), b / Math.min(0.95, pupil.size * 1.5)) : Math.hypot(a / Math.min(0.95, pupil.size * 1.5), b / (pupil.size * 0.4));
      mix(dark, soft(1, within, 0.1));
    }
    const lid = 1 - eye.shade * 0.55 * soft(0, 0.75 - b * iris.size, 0.7), out = tone.map((value) => value * lid);
    for (const light of eye.lights) { const share = soft(1, Math.hypot(a - light.at[0], b - light.at[1]) / light.size, 0.35); for (let k = 0; k < 3; k++) out[k] += (1 - out[k]) * share; }
    data.set([toScreen(out[0]), toScreen(out[1]), toScreen(out[2]), 255], (y * size + x) * 4);
  }
  return data;
}
