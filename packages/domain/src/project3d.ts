import type { Vec3 } from "./scene3d";
import type { Unwrapped } from "./unwrap3d";

/**
 * Pictures of an object laid on its skin (SC-0197). Each picture shows the object straight from
 * one side, as a drawing of a workshop does; every point of the skin takes its colour from the
 * pictures that see it, the one that faces it most counting most, and points that none sees take
 * the colour of the skin around them.
 */
export type SideName = "front" | "right" | "back" | "left" | "top";
/** Where a side looks from, and which axes run to the right and up in its picture. */
export const SIDE_AXES: Readonly<Record<SideName, { from: Vec3; right: Vec3; up: Vec3 }>> = {
  front: { from: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] }, back: { from: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0] },
  right: { from: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] }, left: { from: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] },
  top: { from: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] },
};
export interface Pixels4 { width: number; height: number; data: Uint8ClampedArray }
/** A side with its picture and the rectangle of it, in pixels, that the whole object fills. */
export interface SidePicture { side: SideName; pixels: Pixels4; box: { x: number; y: number; width: number; height: number }; /** Which of its pixels show the object. */ mask?: Uint8Array }
export interface Body { positions: ArrayLike<number>; indices: ArrayLike<number>; /** It lies on others, whose skin must not take its colours even if it was drawn a little larger. */ covers?: boolean }
const dot = (a: Vec3, x: number, y: number, z: number) => a[0] * x + a[1] * y + a[2] * z;
const toLight = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
export const toScreen = (value: number) => Math.round(255 * (value <= 0.0031308 ? Math.max(0, value) * 12.92 : 1.055 * Math.min(1, value) ** (1 / 2.4) - 0.055));

interface Eye { from: Vec3; right: Vec3; up: Vec3; low: [number, number]; span: [number, number]; depth: Float32Array; wide: number; tall: number; slack: number; picture: SidePicture; veil: Uint8Array | null }
const GRID = 768;
/** What a side sees of all the bodies together: the size they take and the nearest skin at each place. */
function eyeOf(picture: SidePicture, bodies: readonly Body[]): Eye {
  const { from, right, up } = SIDE_AXES[picture.side], low: [number, number] = [Infinity, Infinity], high = [-Infinity, -Infinity], deep = [Infinity, -Infinity];
  for (const { positions } of bodies) for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]], u = dot(right, x, y, z), v = dot(up, x, y, z), d = dot(from, x, y, z);
    low[0] = Math.min(low[0], u); high[0] = Math.max(high[0], u); low[1] = Math.min(low[1], v); high[1] = Math.max(high[1], v); deep[0] = Math.min(deep[0], d); deep[1] = Math.max(deep[1], d);
  }
  const span: [number, number] = [Math.max(1e-9, high[0] - low[0]), Math.max(1e-9, high[1] - low[1])], scale = GRID / Math.max(...span), wide = Math.ceil(span[0] * scale) + 1, tall = Math.ceil(span[1] * scale) + 1, depth = new Float32Array(wide * tall).fill(-Infinity), cover = bodies.some((body) => body.covers) ? new Uint8Array(wide * tall) : null;
  for (const { positions, indices, covers } of bodies) for (let i = 0; i < indices.length; i += 3) {
    const p = [0, 1, 2].map((k) => { const o = indices[i + k] * 3, [x, y, z] = [positions[o], positions[o + 1], positions[o + 2]]; return [(dot(right, x, y, z) - low[0]) * scale, (dot(up, x, y, z) - low[1]) * scale, dot(from, x, y, z)]; });
    fillTriangle(p, wide, tall, (at, a, b, c) => { const d = a * p[0][2] + b * p[1][2] + c * p[2][2]; if (d > depth[at]) { depth[at] = d; if (cover) cover[at] = covers ? 1 : 0; } });
  }
  return { from, right, up, low, span, depth, wide, tall, slack: Math.max(...span, deep[1] - deep[0]) * 0.012, picture, veil: cover && grown(cover, wide, tall, Math.ceil(GRID * 0.03)) };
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
/** The colour, as light, and the weight a point of the skin takes from the sides that see it. */
function seen(eyes: readonly Eye[], x: number, y: number, z: number, nx: number, ny: number, nz: number, out: Float32Array, under = false): void {
  out.fill(0);
  for (const eye of eyes) {
    const front = dot(eye.from, nx, ny, nz);
    if (front < 0.12) continue;
    const u = (dot(eye.right, x, y, z) - eye.low[0]) / eye.span[0], v = (dot(eye.up, x, y, z) - eye.low[1]) / eye.span[1];
    if (u < 0 || v < 0 || u > 1 || v > 1) continue;
    const cell = Math.round(v * (eye.tall - 1)) * eye.wide + Math.round(u * (eye.wide - 1));
    if (under && eye.veil?.[cell]) continue;
    const near = eye.depth[cell], away = near - dot(eye.from, x, y, z);
    if (away > eye.slack / front) continue;
    const { box, pixels } = eye.picture, px = box.x + u * (box.width - 1), py = box.y + (1 - v) * (box.height - 1), weight = front ** 4;
    const x0 = Math.min(pixels.width - 2, Math.max(0, Math.floor(px))), y0 = Math.min(pixels.height - 2, Math.max(0, Math.floor(py))), fx = Math.min(1, Math.max(0, px - x0)), fy = Math.min(1, Math.max(0, py - y0));
    for (let k = 0; k < 4; k++) {
      const o = ((y0 + (k >> 1)) * pixels.width + x0 + (k & 1)) * 4, share = weight * (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy);
      if (!pixels.data[o + 3]) continue;
      for (let c = 0; c < 3; c++) out[c] += toLight[pixels.data[o + c]] * share;
      out[3] += share;
    }
  }
}
/** Pictures of colour for some bodies, in place: `bodies` are all that hide each other, in the axes of the object. */
export function projectSides(sides: readonly SidePicture[], bodies: readonly Body[], targets: readonly Unwrapped[], size: number, plain: (target: number, x: number, y: number, z: number) => Vec3, under = false): Uint8ClampedArray[] {
  const eyes = sides.map((side) => eyeOf(side, bodies)), sample = new Float32Array(4);
  return targets.map((mesh, target) => {
    // First at the corners, spreading over the skin what is seen to what is not.
    const count = mesh.from.length, shared = mesh.from.reduce((most, at) => Math.max(most, at + 1), 0), tone = new Float32Array(shared * 3), known = new Float32Array(shared);
    for (let i = 0; i < count; i++) {
      const at = mesh.from[i], [x, y, z] = mesh.positions.subarray(i * 3, i * 3 + 3), [nx, ny, nz] = mesh.normals.subarray(i * 3, i * 3 + 3);
      if (known[at]) continue;
      seen(eyes, x, y, z, nx, ny, nz, sample, under);
      if (sample[3] > 0.02) { for (let c = 0; c < 3; c++) tone[at * 3 + c] = sample[c] / sample[3]; known[at] = 1; }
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
        seen(eyes, x, y, z, nx, ny, nz, sample, under);
        const sure = Math.min(1, sample[3] / 0.05), around = known[from[a]] && known[from[b]] && known[from[c]] ? [0, 1, 2].map((axis) => tone[from[a] * 3 + axis] * wa + tone[from[b] * 3 + axis] * wb + tone[from[c] * 3 + axis] * wc) : plain(target, x, y, z);
        for (let k = 0; k < 3; k++) data[at * 4 + k] = toScreen(sure * (sample[3] ? sample[k] / sample[3] : 0) + (1 - sure) * around[k]);
        data[at * 4 + 3] = 255;
      });
    }
    bleed(data, size, 3);
    return data;
  });
}
/** Gives each corner that no side sees the mean of its neighbours, from the seen ones inwards, and evens them. */
function spread(mesh: Unwrapped, tone: Float32Array, known: Float32Array): void {
  const { indices, from } = mesh, fixed = known.slice(), sum = new Float32Array(tone.length), near = new Float32Array(known.length);
  // Only the edges that reach an unseen corner matter, each as what receives and what gives.
  const pairs: number[] = [];
  if (known.some((value) => value > 0)) for (let i = 0; i < indices.length; i++) {
    const a = from[indices[i]], b = from[indices[i - (i % 3) + ((i + 1) % 3)]];
    if (!fixed[a]) pairs.push(a, b);
    if (!fixed[b]) pairs.push(b, a);
  }
  if (!pairs.length) return;
  for (let turn = 0; turn < 160; turn++) {
    sum.fill(0); near.fill(0);
    for (let i = 0; i < pairs.length; i += 2) {
      const to = pairs[i] * 3, of = pairs[i + 1] * 3;
      if (known[pairs[i + 1]]) { sum[to] += tone[of]; sum[to + 1] += tone[of + 1]; sum[to + 2] += tone[of + 2]; near[pairs[i]]++; }
    }
    let left = 0;
    for (let at = 0; at < known.length; at++) if (!fixed[at]) { if (near[at]) { for (let c = 0; c < 3; c++) tone[at * 3 + c] = sum[at * 3 + c] / near[at]; known[at] = 1; } else left++; }
    if (!left && turn > 60) break;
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
