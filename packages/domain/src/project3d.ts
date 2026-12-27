import { across as mirrored, type Mirror, type Plane } from "./symmetry3d";
import type { Vec3, View3D } from "./scene3d";
import type { Unwrapped } from "./unwrap3d";

/**
 * Pictures of an object laid on its skin (SC-0197). Each picture shows the object straight from
 * one side, as a drawing of a workshop does; every point of the skin takes its colour from the
 * pictures that see it, the one that faces it most counting most, and points that none sees take
 * the colour of the skin around them.
 */
export type StraightSide = "front" | "right" | "back" | "left" | "top";
/** A straight side, or the view of a picture from any angle: "view" is the one the person gave, the others show the same object from elsewhere. */
export type ViewName = "view" | "view2" | "view3" | "view4" | "view5";
export type SideName = StraightSide | ViewName;
export const isView = (side: SideName): side is ViewName => side.startsWith("view");
interface Axes { from: Vec3; right: Vec3; up: Vec3 }
/** Where a side looks from, and which axes run to the right and up in its picture. */
export const SIDE_AXES: Readonly<Record<StraightSide, Axes>> = {
  front: { from: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] }, back: { from: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0] },
  right: { from: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] }, left: { from: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] },
  top: { from: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] },
};
/** How far a view turns from the front, in degrees: towards the right side of the object, and up. */
export type Turn = readonly [number, number];
/** The axes of a side; those of a view follow from its turn. */
export function axesOf({ side, turn }: { side: SideName; turn?: Turn }): Axes {
  if (!isView(side)) return SIDE_AXES[side];
  const [round, rise] = (turn ?? [0, 0]).map((value) => (value * Math.PI) / 180), [s, c, t, k] = [Math.sin(round), Math.cos(round), Math.sin(rise), Math.cos(rise)];
  return { from: [s * k, t, c * k], right: [c, 0, -s], up: [-s * t, k, -c * t] };
}
/** A camera near the object: the point it looks at and how far it is from it, and how much of it, in metres, it sees there. What is nearer is seen larger. */
export interface Station { mid: Vec3; far: number; reach: number }
/** The view of the scene from such a camera, wide enough for `reach` of the object. */
export const viewFrom = ({ mid, far }: Station, from: Vec3, reach: number): View3D => ({ position: from.map((value, axis) => mid[axis] + value * far) as Vec3, target: mid, fov: Math.min(100, (Math.atan(reach / 2 / far) * 360) / Math.PI), orthographic: false, camera: null });
export type Sighted = { side: SideName; turn?: Turn; station?: Station };
/** What a side sees of a point: across and up, in metres at the depth of what the camera looks at, how near it is, and how much larger than there it looks. */
export interface Sight extends Axes { see(x: number, y: number, z: number, out: number[] | Float32Array): void; /** The way from a point to the camera. */ toward(x: number, y: number, z: number): Vec3 }
export function sightOf(side: Sighted): Sight {
  const axes = axesOf(side), { from, right, up } = axes, { station } = side;
  if (!station) return { ...axes, toward: () => from, see: (x, y, z, out) => { out[0] = dot(right, x, y, z); out[1] = dot(up, x, y, z); out[2] = dot(from, x, y, z); out[3] = 1; } };
  const { mid, far } = station, across = dot(right, ...mid), rise = dot(up, ...mid), deep = dot(from, ...mid), eye = mid.map((value, axis) => value + from[axis] * far);
  return { ...axes,
    toward: (x, y, z) => { const a = eye[0] - x, b = eye[1] - y, c = eye[2] - z, long = Math.hypot(a, b, c) || 1; return [a / long, b / long, c / long]; },
    see: (x, y, z, out) => {
      const depth = dot(from, x, y, z), larger = far / Math.max(far * 0.05, far - (depth - deep));
      out[0] = across + (dot(right, x, y, z) - across) * larger; out[1] = rise + (dot(up, x, y, z) - rise) * larger; out[2] = depth; out[3] = larger;
    } };
}
export interface Pixels4 { width: number; height: number; data: Uint8ClampedArray }
/** A side with its picture and the rectangle of it, in pixels, that the whole object fills. */
export interface SidePicture { side: SideName; /** Of a view only. */ turn?: Turn; /** How wide the camera of a view sees the object, in degrees: 0 from very far. */ lens?: number; /** Where that camera is, once it is known. */ station?: Station; pixels: Pixels4; box: { x: number; y: number; width: number; height: number }; /** Which of its pixels show the object. */ mask?: Uint8Array; /** What its box covers of the object, across and up in the axes of the side; without it, all that is seen of it. */ frame?: { low: [number, number]; span: [number, number] }; /** Its light was taken away: only the colours of the object are left. */ bare?: boolean }
export interface Body { positions: ArrayLike<number>; indices: ArrayLike<number>; /** It lies on others, whose skin must not take its colours even if it was drawn a little larger. */ covers?: boolean; /** Its own plain colour, as light, if it has one: the skin under it is not that colour. */ tint?: Vec3; /** Nothing of the picture around it belongs to it, such as the lids of an eye. */ snug?: boolean }
const dot = (a: Vec3, x: number, y: number, z: number) => a[0] * x + a[1] * y + a[2] * z;
export const toLight = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
export const toScreen = (value: number) => Math.round(255 * (value <= 0.0031308 ? Math.max(0, value) * 12.92 : 1.055 * Math.min(1, value) ** (1 / 2.4) - 0.055));

interface Eye { sight: Sight; /** Pixels of what lies on the skin, by its strong colour. */ foreign: Uint8Array | null; low: [number, number]; span: [number, number]; depth: Float32Array; /** The nearest skin of all around each place, close by and a little further. */ ahead: Float32Array[]; wide: number; tall: number; slack: number; picture: SidePicture; /** What brings the tones of a drawing to those of the picture of the person. */ gain: number[]; veil: Float32Array | null }
const GRID = 768;
/** What a side sees of all the bodies together: the size they take and the nearest skin at each place. */
function eyeOf(picture: SidePicture, bodies: readonly Body[]): Eye {
  const sight = sightOf(picture), low: [number, number] = [Infinity, Infinity], high = [-Infinity, -Infinity], deep = [Infinity, -Infinity], at = [0, 0, 0, 0];
  for (const { positions } of bodies) for (let i = 0; i < positions.length; i += 3) {
    sight.see(positions[i], positions[i + 1], positions[i + 2], at);
    const [u, v, d] = at;
    low[0] = Math.min(low[0], u); high[0] = Math.max(high[0], u); low[1] = Math.min(low[1], v); high[1] = Math.max(high[1], v); deep[0] = Math.min(deep[0], d); deep[1] = Math.max(deep[1], d);
  }
  const span: [number, number] = [Math.max(1e-9, high[0] - low[0]), Math.max(1e-9, high[1] - low[1])], scale = GRID / Math.max(...span), wide = Math.ceil(span[0] * scale) + 1, tall = Math.ceil(span[1] * scale) + 1, depth = new Float32Array(wide * tall).fill(-Infinity), cover = bodies.some((body) => body.covers) ? new Uint16Array(wide * tall) : null;
  for (const [number, { positions, indices, covers }] of bodies.entries()) for (let i = 0; i < indices.length; i += 3) {
    const p = [0, 1, 2].map((k) => { const o = indices[i + k] * 3; sight.see(positions[o], positions[o + 1], positions[o + 2], at); return [(at[0] - low[0]) * scale, (at[1] - low[1]) * scale, at[2]]; });
    fillTriangle(p, wide, tall, (at, a, b, c) => { const d = a * p[0][2] + b * p[1][2] + c * p[2][2]; if (d > depth[at]) { depth[at] = d; if (cover) cover[at] = covers ? number + 1 : 0; } });
  }
  return { sight, foreign: foreignOf(picture, bodies), low, span, depth, ahead: [4, 8].map((by) => nearestAround(depth, wide, tall, by)), wide, tall, slack: Math.max(...span, deep[1] - deep[0]) * 0.012, picture, gain: [1, 1, 1], veil: cover && veilOf(cover, wide, tall, bodies) };
}
/** The most of each place and of those around it. */
function nearestAround(depth: Float32Array, wide: number, tall: number, by: number): Float32Array {
  let from = depth;
  for (const [step, length] of [[1, wide], [wide, tall]]) {
    const out = new Float32Array(from.length), lines = step === 1 ? tall : wide;
    for (let line = 0; line < lines; line++) for (let i = 0; i < length; i++) { const start = step === 1 ? line * wide : line; let most = -Infinity; for (let k = Math.max(0, i - by); k <= Math.min(length - 1, i + by); k++) most = Math.max(most, from[start + k * step]); out[start + i * step] = most; }
    from = out;
  }
  return from;
}
/** The pixels with the strong colour of something that lies on the skin, wherever a drawing shows it, and a margin around them. */
function foreignOf({ pixels: { width, height, data } }: SidePicture, bodies: readonly Body[]): Uint8Array | null {
  const share = (r: number, g: number, b: number) => { const all = r + g + b || 1; return [r / all, g / all, b / all]; }, strong = bodies.flatMap(({ covers, tint }) => { if (!covers || !tint) return []; const hue = share(...tint); return Math.max(...hue) - Math.min(...hue) > 0.5 ? [hue] : []; });
  if (!strong.length) return null;
  const mask = new Uint8Array(width * height);
  for (let at = 0; at < mask.length; at++) {
    if (!data[at * 4 + 3]) continue;
    const hue = share(toLight[data[at * 4]], toLight[data[at * 4 + 1]], toLight[data[at * 4 + 2]]);
    if (strong.some((one) => Math.hypot(one[0] - hue[0], one[1] - hue[1], one[2] - hue[2]) < 0.16)) mask[at] = 1;
  }
  return grown(mask, width, height, Math.ceil(Math.max(width, height) / 120));
}
/** Each thing that lies on the skin hides a margin of it that goes with its own size: a claw much less than a strap. */
function veilOf(cover: Uint16Array, wide: number, tall: number, bodies: readonly Body[]): Float32Array {
  const veil = new Float32Array(cover.length), sizes = new Map<number, number>();
  for (const at of cover) if (at) sizes.set(at, (sizes.get(at) ?? 0) + 1);
  const margins = new Map<number, number[]>();
  for (const [at, size] of sizes) { const by = bodies[at - 1].snug ? 1 : Math.min(Math.ceil(GRID * 0.03), Math.ceil(0.25 * Math.sqrt(size))); margins.set(by, [...(margins.get(by) ?? []), at]); }
  for (const [by, some] of margins) { const mask = Uint8Array.from(cover, (at) => (some.includes(at) ? 1 : 0)), wider = grown(mask, wide, tall, by), fade = Math.min(6, by + 1), soft = faded(grown(wider, wide, tall, fade), wide, tall, fade);
    // It ends little by little: a sharp end would draw a line around the thing.
    for (let at = 0; at < veil.length; at++) veil[at] = Math.max(veil[at], wider[at] ? 1 : soft[at]);
  }
  return veil;
}
/** A mask whose edge fades over so many cells to each side. */
function faded(mask: Uint8Array, wide: number, tall: number, by: number): Float32Array {
  let from: ArrayLike<number> = mask, out = new Float32Array(mask.length);
  for (const [step, length] of [[1, wide], [wide, tall]]) {
    out = new Float32Array(mask.length);
    const lines = step === 1 ? tall : wide;
    for (let line = 0; line < lines; line++) {
      const start = step === 1 ? line * wide : line;
      let sum = 0;
      for (let i = -by; i < length; i++) { if (i + by < length) sum += from[start + (i + by) * step]; if (i - by - 1 >= 0) sum -= from[start + (i - by - 1) * step]; if (i >= 0) out[start + i * step] = sum / (2 * by + 1); }
    }
    from = out;
  }
  return out;
}
/** A mask with a margin around it. */
function grown(mask: Uint8Array, wide: number, tall: number, by: number): Uint8Array {
  let from = mask;
  for (const [step, length] of [[1, wide], [wide, tall]]) {
    const out = new Uint8Array(from.length), lines = step === 1 ? tall : wide;
    for (let line = 0; line < lines; line++) { const start = step === 1 ? line * wide : line; let last = -Infinity; for (let i = 0; i < length; i++) { if (from[start + i * step]) last = i; if (i - last <= by) out[start + i * step] = 1; } last = Infinity; for (let i = length - 1; i >= 0; i--) { if (from[start + i * step]) last = i; if (last - i <= by) out[start + i * step] = 1; } }
    from = out;
  }
  return from;
}
/** Every point of a grid inside a triangle, with its share of each corner. */
export function fillTriangle(p: readonly (readonly number[])[], wide: number, tall: number, put: (at: number, a: number, b: number, c: number) => void, edge = 0): void {
  const [[ax, ay], [bx, by], [cx, cy]] = p, area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (Math.abs(area) < 1e-12) return;
  const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - edge)), x1 = Math.min(wide - 1, Math.floor(Math.max(ax, bx, cx) + edge)), y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - edge)), y1 = Math.min(tall - 1, Math.floor(Math.max(ay, by, cy) + edge));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const b = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / area, c = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area, a = 1 - b - c;
    if (a >= -1e-6 && b >= -1e-6 && c >= -1e-6) put(y * wide + x, a, b, c);
  }
}
/** How much light a skin gets under a new scene by the way it faces, against what most of it gets: fitted to a white ball. */
function sceneLight(x: number, y: number, z: number): number { return (1.246 + 0.076 * x + 0.57 * y + 0.486 * z - 0.384 * x * x - 0.191 * y * y + 0.051 * x * y + 0.298 * y * z - 0.094 * x * z) / 1.5; }
/** The picture of the person counts far more than drawings made from it. */
const TRUE_VIEW = 40, AT = [0, 0, 0, 0];
/** The colour, as light, and the weight a point of the skin takes from the sides that see it. */
function seen(eyes: readonly Eye[], x: number, y: number, z: number, nx: number, ny: number, nz: number, out: Float32Array, under = false, twin?: Twin): void {
  out.fill(0);
  // How surely the picture of the person sees it: that is the truth, and what was drawn from it only fills in the rest.
  let sure = 0, shown = 0, paired = !twin || twin.alike < 0.05;
  for (const eye of eyes) {
    // What it hides of a body alike on both sides, it may show on the other one: that is truer than a drawing.
    if (!paired && eye.picture.side !== "view") { paired = true; sure = Math.max(sure, fromPair(eyes, x, y, z, nx, ny, nz, out, under, twin!, shown)); }
    const front = dot(eye.sight.toward(x, y, z), nx, ny, nz);
    if (front < 0.12) continue;
    eye.sight.see(x, y, z, AT);
    const u = (AT[0] - eye.low[0]) / eye.span[0], v = (AT[1] - eye.low[1]) / eye.span[1];
    if (u < 0 || v < 0 || u > 1 || v > 1) continue;
    const cell = Math.round(v * (eye.tall - 1)) * eye.wide + Math.round(u * (eye.wide - 1));
    // Beside something that lies on it, the skin takes the colour around it and not that of a drawing that has the thing elsewhere.
    const veiled = under && eye.veil ? eye.veil[cell] : 0;
    // Skin right behind the edge of something nearer would take the colour of that edge if it was drawn a little larger.
    const behind = eye.ahead.map((ahead) => ahead[cell] - AT[2] > eye.slack * 5);
    if (behind[0] && veiled < 1) continue;
    const hidden = Math.max(veiled, behind[1] ? 0.6 : 0);
    if (hidden >= 1) { if (eye.picture.side === "view" && eye.depth[cell] - AT[2] < eye.slack * 8) { out.fill(0); return; } continue; }
    const near = eye.depth[cell], away = near - AT[2];
    if (away > eye.slack / front) continue;
    const { box, pixels, frame } = eye.picture, across = frame ? (AT[0] - frame.low[0]) / frame.span[0] : u, rise = frame ? (AT[1] - frame.low[1]) / frame.span[1] : v, px = Math.max(0, Math.min(pixels.width - 1, box.x + across * (box.width - 1))), py = Math.max(0, Math.min(pixels.height - 1, box.y + (1 - rise) * (box.height - 1))), own = eye.picture.side === "view", weight = front ** 4 * (own ? TRUE_VIEW : 1 - sure);
    if (own) { const t = Math.max(0, Math.min(1, (front - 0.2) / 0.3)); sure = t * t * (3 - 2 * t); shown = Math.max(0, Math.min(1, (front - 0.12) / 0.16)); }
    if (under && eye.foreign?.[Math.round(py) * pixels.width + Math.round(px)]) continue;
    const x0 = Math.min(pixels.width - 2, Math.max(0, Math.floor(px))), y0 = Math.min(pixels.height - 2, Math.max(0, Math.floor(py))), fx = Math.min(1, Math.max(0, px - x0)), fy = Math.min(1, Math.max(0, py - y0));
    out[4] = Math.max(out[4], hidden > 0 ? Math.min(front, 0.15 + 0.3 * (1 - hidden)) : front);
    // The person's own picture holds its light already: what the scene darkens again is laid on lighter.
    const even = isView(eye.picture.side) && !eye.picture.bare ? Math.max(0.75, Math.min(1.45, 1 / sceneLight(nx, ny, nz))) : 1;
    for (let k = 0; k < 4; k++) {
      const o = ((y0 + (k >> 1)) * pixels.width + x0 + (k & 1)) * 4, share = weight * (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy);
      if (!pixels.data[o + 3]) continue;
      for (let c = 0; c < 3; c++) out[c] += toLight[pixels.data[o + c]] * share * even * eye.gain[c];
      out[3] += share;
    }
  }
  if (!paired && eyes.length) fromPair(eyes, x, y, z, nx, ny, nz, out, under, twin!, shown);
  // What nothing shows well is as its mate is, with all that is known of that one: both flanks have one coat.
  if (twin && twin.alike > 0.05 && out[4] < 0.45) {
    const { plane, over } = twin;
    if (over) seen(eyes, over[0], over[1], over[2], over[3], over[4], over[5], WHOLE, under); else seen(eyes, ...mirrored(plane, [x, y, z]), ...mirrored(plane, [nx, ny, nz], true), WHOLE, under);
    const t = Math.max(0, Math.min(1, (0.45 - out[4]) / 0.25)), share = t * t * (3 - 2 * t) * twin.alike * (1 - shown);
    if (WHOLE[3] > 0.02 && WHOLE[4] > out[4]) {
      const own = out[3] || 1;
      for (let k = 0; k < 3; k++) out[k] = (out[k] / own) * (out[3] ? 1 - share : 0) + (WHOLE[k] / WHOLE[3]) * (out[3] ? share : 1);
      out[3] = 1; out[4] += (WHOLE[4] - out[4]) * share;
    }
  }
}
const PAIR = new Float32Array(5), WHOLE = new Float32Array(5);
/** The same part on the other side: across a plane, or right where it is. */
interface Twin { plane: Plane; alike: number; over?: number[] }
/** Adds what the picture of the person shows of the other half of the body, and says how sure all is then. */
function fromPair(eyes: readonly Eye[], x: number, y: number, z: number, nx: number, ny: number, nz: number, out: Float32Array, under: boolean, { plane, alike, over }: Twin, sure: number): number {
  if (sure >= 1 || eyes[0].picture.side !== "view") return sure;
  if (over) seen([eyes[0]], over[0], over[1], over[2], over[3], over[4], over[5], PAIR, under);
  else seen([eyes[0]], ...mirrored(plane, [x, y, z]), ...mirrored(plane, [nx, ny, nz], true), PAIR, under);
  const front = PAIR[4], t = Math.max(0, Math.min(1, (front - 0.3) / 0.3)), much = t * t * (3 - 2 * t) * alike * (1 - sure);
  if (!PAIR[3] || !much) return sure;
  // As much as a point seen from the front, whatever its own angle.
  for (let k = 0; k < 3; k++) out[k] += (PAIR[k] / PAIR[3]) * much * TRUE_VIEW;
  out[3] += much * TRUE_VIEW; out[4] = Math.max(out[4], front * alike);
  return sure + much;
}
/** Drawings of the same object come darker or warmer than its picture: they take its tones from the skin that both see. */
function matchTones(eyes: readonly Eye[], targets: readonly Unwrapped[], under: boolean): void {
  const [first, ...others] = eyes, a = new Float32Array(5), b = new Float32Array(5);
  if (first?.picture.side !== "view") return;
  for (const other of others) {
    const sums = [0, 0, 0, 0, 0, 0];
    let count = 0;
    for (const { positions: p, normals: n } of targets) for (let i = 0; i < p.length; i += 9) {
      seen([first], p[i], p[i + 1], p[i + 2], n[i], n[i + 1], n[i + 2], a, under);
      if (a[4] < 0.45 || !a[3]) continue;
      seen([other], p[i], p[i + 1], p[i + 2], n[i], n[i + 1], n[i + 2], b, under);
      if (b[4] < 0.45 || !b[3]) continue;
      count++;
      for (let c = 0; c < 3; c++) { sums[c] += a[c] / a[3]; sums[c + 3] += b[c] / b[3]; }
    }
    if (count > 40) other.gain = [0, 1, 2].map((c) => Math.max(0.6, Math.min(1.7, sums[c] / Math.max(1e-6, sums[c + 3]))));
  }
}
/** The hollow where an eye lies: its skin, and the edge of the lids that touch the eye, are dark. */
export interface Socket { at: Vec3; radius: number; tone: Vec3 }
/** Pictures of colour for some bodies, in place: `bodies` are all that hide each other, in the axes of the object. */
export function projectSides(sides: readonly SidePicture[], bodies: readonly Body[], targets: readonly Unwrapped[], size: number, plain: (target: number, x: number, y: number, z: number) => Vec3, under = false, mirrors: readonly Mirror[] = [], sockets: readonly Socket[] = []): Uint8ClampedArray[] {
  const eyes = [...sides].sort((a, b) => Number(b.side === "view") - Number(a.side === "view")).map((side) => eyeOf(side, bodies)), sample = new Float32Array(5);
  matchTones(eyes, targets, under);
  const known = mirrors.some(({ over }) => over) ? mirrors.filter(({ over }) => over) : mirrors, twinAt = (alike: (values: Float32Array, wide?: number, k?: number) => number) => { let best: Twin | undefined; for (const { plane, alike: values, over } of known) { const value = alike(values); if (value > (best?.alike ?? 0)) best = { plane, alike: value, ...(over ? { over: [0, 1, 2, 3, 4, 5].map((k) => alike(over, 6, k)) } : {}) }; } return best; };
  return targets.map((mesh, target) => {
    // First at the corners, spreading over the skin what is seen to what is not.
    const count = mesh.from.length, shared = mesh.from.reduce((most, at) => Math.max(most, at + 1), 0), tone = new Float32Array(shared * 3), known = new Float32Array(shared);
    for (let i = 0; i < count; i++) {
      const at = mesh.from[i], [x, y, z] = mesh.positions.subarray(i * 3, i * 3 + 3), [nx, ny, nz] = mesh.normals.subarray(i * 3, i * 3 + 3);
      if (known[at]) continue;
      seen(eyes, x, y, z, nx, ny, nz, sample, under, twinAt((values, wide = 1, k = 0) => values[at * wide + k]));
      // What is seen from the edge holds the shadow of the edge: it does not colour what is behind.
      if (sample[3] > 0.02 && sample[4] > 0.4) { for (let c = 0; c < 3; c++) tone[at * 3 + c] = sample[c] / sample[3]; known[at] = 1; }
    }
    spread(mesh, tone, known);
    const data = new Uint8ClampedArray(size * size * 4), { positions: p, normals: n, uvs, indices, from } = mesh;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]];
      const corners = [a, b, c].map((at) => [uvs[at * 2] * size - 0.5, (1 - uvs[at * 2 + 1]) * size - 0.5]);
      fillTriangle(corners, size, size, (at, wa, wb, wc) => {
        const mix = (list: ArrayLike<number>, axis: number) => list[a * 3 + axis] * wa + list[b * 3 + axis] * wb + list[c * 3 + axis] * wc, x = mix(p, 0), y = mix(p, 1), z = mix(p, 2);
        let nx = mix(n, 0), ny = mix(n, 1), nz = mix(n, 2);
        const long = Math.hypot(nx, ny, nz) || 1; nx /= long; ny /= long; nz /= long;
        seen(eyes, x, y, z, nx, ny, nz, sample, under, mirrors.length ? twinAt((values, wide = 1, k = 0) => values[from[a] * wide + k] * wa + values[from[b] * wide + k] * wb + values[from[c] * wide + k] * wc) : undefined);
        const sure = Math.min(1, sample[3] / 0.05, Math.max(0, (sample[4] - 0.15) / 0.2)), around: number[] = known[from[a]] && known[from[b]] && known[from[c]] ? [0, 1, 2].map((axis) => tone[from[a] * 3 + axis] * wa + tone[from[b] * 3 + axis] * wb + tone[from[c] * 3 + axis] * wc) : plain(target, x, y, z);
        const mixed: number[] = [0, 1, 2].map((k) => sure * (sample[3] ? sample[k] / sample[3] : 0) + (1 - sure) * around[k]);
        for (const socket of sockets) {
          const far = Math.hypot(x - socket.at[0], y - socket.at[1], z - socket.at[2]) / socket.radius;
          if (far < 1.07) { const t = Math.min(1, (1.07 - far) / 0.05), share = t * t * (3 - 2 * t) * 0.92; for (let k = 0; k < 3; k++) mixed[k] += (socket.tone[k] - mixed[k]) * share; }
        }
        for (let k = 0; k < 3; k++) data[at * 4 + k] = toScreen(mixed[k]);
        data[at * 4 + 3] = 255;
      });
    }
    bleed(data, size, 3);
    return data;
  });
}
/**
 * Gives each corner that no side sees the colour of the seen skin nearest to it along the surface,
 * the more like the whole body the further it is, so that no shadow at an edge runs over a back.
 */
function spread(mesh: Unwrapped, tone: Float32Array, known: Float32Array): void {
  const { indices, from, positions: p } = mesh, count = known.length, fixed = known.slice(), place = new Uint32Array(count), away = new Float64Array(count).fill(Infinity), mean = [0, 0, 0], low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < from.length; i++) { place[from[i]] = i; for (let axis = 0; axis < 3; axis++) { low[axis] = Math.min(low[axis], p[i * 3 + axis]); high[axis] = Math.max(high[axis], p[i * 3 + axis]); } }
  let seeds = 0;
  for (let at = 0; at < count; at++) if (known[at]) { seeds++; away[at] = 0; for (let c = 0; c < 3; c++) mean[c] += tone[at * 3 + c]; }
  if (!seeds) return;
  for (let c = 0; c < 3; c++) mean[c] /= seeds;
  // Only the edges that reach an unseen corner matter, each as what receives and what gives.
  const pairs: number[] = [], long: number[] = [];
  for (let i = 0; i < indices.length; i++) {
    const a = from[indices[i]], b = from[indices[i - (i % 3) + ((i + 1) % 3)]];
    if (fixed[a] && fixed[b]) continue;
    const [m, n] = [place[a] * 3, place[b] * 3], far = Math.hypot(p[m] - p[n], p[m + 1] - p[n + 1], p[m + 2] - p[n + 2]);
    if (!fixed[a]) { pairs.push(a, b); long.push(far); }
    if (!fixed[b]) { pairs.push(b, a); long.push(far); }
  }
  const reach = Math.max(...high.map((value, axis) => value - low[axis])) * 0.12;
  for (let moved = true, turn = 0; moved && turn < 4000; turn++) {
    moved = false;
    for (let step = 0; step < long.length; step++) {
      // Back and forth, so that a colour crosses the body in few turns.
      const i = turn & 1 ? long.length - 1 - step : step, to = pairs[i * 2], of = pairs[i * 2 + 1], far = away[of] + long[i];
      if (far < away[to] - 1e-9) { away[to] = far; known[to] = 1; for (let c = 0; c < 3; c++) tone[to * 3 + c] = tone[of * 3 + c]; moved = true; }
    }
  }
  for (let at = 0; at < count; at++) if (!fixed[at] && known[at]) { const share = Math.min(1, away[at] / reach) * 0.85; for (let c = 0; c < 3; c++) tone[at * 3 + c] += (mean[c] - tone[at * 3 + c]) * share; }
  const sum = new Float32Array(tone.length), near = new Float32Array(count);
  for (let turn = 0; turn < 80; turn++) {
    sum.fill(0); near.fill(0);
    for (let i = 0; i < pairs.length; i += 2) {
      const to = pairs[i], of = pairs[i + 1];
      if (known[of]) { for (let c = 0; c < 3; c++) sum[to * 3 + c] += tone[of * 3 + c]; near[to]++; }
    }
    for (let at = 0; at < count; at++) if (!fixed[at] && near[at]) for (let c = 0; c < 3; c++) tone[at * 3 + c] = sum[at * 3 + c] / near[at];
  }
}
/** Lets the colour of each patch run a little past its edge, so that no seam shows from afar. */
export function bleed(data: Uint8ClampedArray, size: number, turns: number): void {
  for (let turn = 0; turn < turns; turn++) {
    const before = data.slice();
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const at = (y * size + x) * 4;
      if (before[at + 3]) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const u = x + dx, v = y + dy, o = (v * size + u) * 4;
        if (u >= 0 && v >= 0 && u < size && v < size && before[o + 3]) { for (let k = 0; k < 4; k++) data[at + k] = before[o + k]; break; }
      }
    }
  }
}
/** Draws a body in the tones of its own description, when there are no pictures of its sides. */
export function paintSkin(mesh: Unwrapped, size: number, tone: (x: number, y: number, z: number) => Vec3): Uint8ClampedArray {
  return projectSides([], [], [mesh], size, (_, x, y, z) => tone(x, y, z))[0];
}
