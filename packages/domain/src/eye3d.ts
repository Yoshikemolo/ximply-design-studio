import { rgbOf } from "./sculpt3d";
import { toScreen } from "./project3d";

/** An eye (SC-0198, SC-0200): a ball whose front is pushed in as an iris and a pupil, a clear dome over them, and the lights seen on it. */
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
  /** How deep the iris is sunk, as a dish: 0 for an eye only painted, 1 for the deepest. */
  depth: number;
  /** How much the upper lid darkens the eye. */
  shade: number;
}
const RINGS = 40, TURNS = 64;
/** The ball about +Z, its picture laid from the middle of the iris outwards, with more room for the iris. */
const spread = (angle: number) => 0.5 * (angle / Math.PI) ** 0.6;
export interface EyeMesh { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array }
/** How far the edge of a pupil is from its middle on each side, in radii of the iris. */
function pupilAt({ size, shape }: Eye3D["pupil"], turn: number): number {
  if (shape === "round") return Math.min(0.95, size);
  const [wide, tall] = shape === "slit" ? [size * 0.32, Math.min(0.95, size * 1.5)] : [Math.min(0.95, size * 1.5), size * 0.4];
  return 1 / Math.hypot(Math.cos(turn) / wide, Math.sin(turn) / tall);
}
/** Turns rings of points around +Z into a mesh that looks where the eye does; its faces look away from the ball. */
function ringed(rings: { /** How far from the axis, and along it, on each side. */ at: (turn: number) => [number, number]; /** The way its skin faces, out from the axis and along it. */ way: (turn: number) => [number, number]; /** Where its picture is, as an angle of the ball. */ angle: (turn: number) => number; /** It starts another skin, so that the edge before it stays sharp. */ fresh?: boolean }[], gaze: [number, number]): EyeMesh {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [], across = (gaze[0] * Math.PI) / 180, upward = (gaze[1] * Math.PI) / 180;
  const turned = (x: number, y: number, z: number) => { const b = y * Math.cos(upward) + z * Math.sin(upward), c = z * Math.cos(upward) - y * Math.sin(upward); return [x * Math.cos(across) + c * Math.sin(across), b, c * Math.cos(across) - x * Math.sin(across)]; };
  rings.forEach(({ at, way, angle, fresh }, i) => {
    for (let j = 0; j <= TURNS; j++) {
      const turn = (j / TURNS) * 2 * Math.PI, [far, deep] = at(turn), [out, along] = way(turn), long = Math.hypot(out, along) || 1, u = spread(angle(turn));
      positions.push(...turned(far * Math.cos(turn), far * Math.sin(turn), deep)); normals.push(...turned((out / long) * Math.cos(turn), (out / long) * Math.sin(turn), along / long));
      uvs.push(0.5 + u * Math.cos(turn), 0.5 + u * Math.sin(turn));
      if (!i || j === TURNS || fresh) continue;
      const a = (i - 1) * (TURNS + 1) + j, b = a + TURNS + 1;
      if (i > 1) indices.push(a, b, a + 1);
      if (i < rings.length - 1 || at(0)[0] > 1e-9) indices.push(a + 1, b, b + 1);
    }
  });
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
}
const halfOf = ({ iris }: Eye3D) => Math.asin(Math.min(0.98, iris.size));
/**
 * The ball of the eye, as modellers make it (SC-0200): the end of a sphere is pushed in, first as a
 * shallow dish, the iris, and in its middle as a dark well, the pupil. The dish takes the light on
 * the side opposite to where it comes from, which paint cannot do.
 */
export function eyeMesh(eye: Eye3D): EyeMesh {
  const { radius, pupil, depth, gaze } = eye, half = halfOf(eye), rim = radius * Math.sin(half), front = radius * Math.cos(half), sunk = depth * 0.45 * rim, floor = sunk + 0.5 * rim;
  const angleAt = (part: number) => Math.asin(Math.min(1, part * Math.sin(half))), rings: Parameters<typeof ringed>[0] = [], edge = (turn: number) => pupilAt(pupil, turn), hole = depth > 0;
  // The dish: deepest around the pupil, rising faster near its edge.
  const dish = (part: number) => (hole ? front - sunk * (1 - part ** 2) : radius * Math.sqrt(Math.max(0, 1 - (part * Math.sin(half)) ** 2)));
  if (hole) {
    for (const [part, deep] of [[0, 1], [0.6, 1], [0.92, 0.9]] as const) rings.push({ at: (turn) => [edge(turn) * part * rim, front - floor * deep], way: () => [0, 1], angle: (turn) => angleAt(edge(turn) * part * 0.8) });
    rings.push({ at: (turn) => [edge(turn) * rim, dish(edge(turn)) - 0.04 * rim], way: () => [-1, 0.3], angle: (turn) => angleAt(edge(turn) * 0.85) });
  }
  for (let i = 0; i <= 14; i++) {
    const part = (turn: number) => (hole ? edge(turn) + (1 - edge(turn)) * (i / 14) : i / 14);
    rings.push({ at: (turn) => [part(turn) * rim, dish(part(turn))], way: (turn) => (hole ? [(-2 * sunk * part(turn)) / rim, 1] : [part(turn) * rim, dish(part(turn))]), angle: (turn) => angleAt(part(turn)), ...(hole && !i ? { fresh: true } : {}) });
  }
  for (let i = 0; i <= RINGS; i++) { const angle = half + (Math.PI - half) * (i / RINGS) ** 1.2; rings.push({ at: () => [i === RINGS ? 0 : radius * Math.sin(angle), radius * Math.cos(angle)], way: () => [Math.sin(angle), Math.cos(angle)], angle: () => angle, ...(i ? {} : { fresh: true }) }); }
  return ringed(rings, gaze);
}
/** The clear dome over the iris, as half a lens: it starts under the skin of the ball a little outside the iris and stands out over it. */
export function corneaMesh(eye: Eye3D): EyeMesh {
  const { radius, gaze } = eye, last = Math.min(Math.PI * 0.6, halfOf(eye) * 1.16), long = (part: number) => radius * (0.996 + 0.1 * (1 - part * part) ** 1.3), count = 24;
  return ringed(Array.from({ length: count + 1 }, (_, i) => {
    const part = i / count, angle = part * last, far = long(part), step = 1e-3, slope = i ? (long(Math.min(1, part)) - long(part - step)) / (step * last) : 0;
    return { at: (): [number, number] => [far * Math.sin(angle), far * Math.cos(angle)], way: (): [number, number] => [far * Math.sin(angle) - slope * Math.cos(angle), far * Math.cos(angle) + slope * Math.sin(angle)], angle: () => angle };
  }), gaze);
}
/** The lights seen on the dome, white on black, laid as the picture of the eye. */
export function glintPicture(eye: Eye3D, size: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(size * size * 4), half = halfOf(eye);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = ((x + 0.5) / size - 0.5) * 2, v = (0.5 - (y + 0.5) / size) * 2, away = Math.hypot(u, v), angle = Math.PI * Math.min(1, away) ** (1 / 0.6), far = Math.sin(Math.min(Math.PI / 2, angle)) / Math.sin(half) + Math.max(0, angle - Math.PI / 2), a = away ? (u / away) * far : 0, b = away ? (v / away) * far : 0;
    let most = 0;
    for (const light of eye.lights) { const t = Math.max(0, Math.min(1, 0.5 + (1 - Math.hypot(a - light.at[0], b - light.at[1]) / light.size) / 0.35)); most = Math.max(most, t * t * (3 - 2 * t)); }
    const value = Math.round(most * 255);
    data.set([value, value, value, 255], (y * size + x) * 4);
  }
  return data;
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
      // Threads that run from the pupil to the edge, some long and some short, and a paler wavy crown around the pupil.
      const thread = eye.threads * 0.45 * (Math.sin(turn * 47 + 3 * Math.sin(turn * 5)) * 0.45 + Math.sin(turn * 83 + far * 6) * 0.3 + Math.sin(turn * 131 + 4 * Math.sin(turn * 9 + far * 5)) * 0.25) * Math.min(1, far * 1.6);
      const crown = pupil.size + (0.96 - pupil.size) * (0.38 + 0.05 * Math.sin(turn * 11 + 2 * Math.sin(turn * 3))), paler = 1 + eye.threads * (0.3 * soft(crown, far, 0.12) - 0.12), body = color.map((value) => value * paler * (1 + thread));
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
