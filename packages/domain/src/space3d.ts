import type { Node3D, Quat, Vec3 } from "./scene3d";

/** Arithmetic of places in space and of the numbers of stored geometry, without Three.js (ADR-0043). */

// ---- Numbers in base64 ------------------------------------------------------------------------
const little = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
function swapped(bytes: Uint8Array): Uint8Array {
  if (little) return bytes;
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[(i & ~3) + 3 - (i & 3)];
  return out;
}
export function packNumbers(values: ArrayLike<number>, kind: "float" | "index" = "float"): string {
  const typed = kind === "float" ? Float32Array.from(values) : Uint32Array.from(values), bytes = swapped(new Uint8Array(typed.buffer));
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
function unpack(text: string): ArrayBuffer {
  const raw = atob(text), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return swapped(bytes).buffer as ArrayBuffer;
}
export const unpackFloats = (text: string): Float32Array => new Float32Array(unpack(text));
export const unpackIndices = (text: string): Uint32Array => new Uint32Array(unpack(text));
/** How many 32-bit numbers a base64 text holds, or -1 when it is not a whole number of them. */
export function packedLength(text: string): number {
  if (text.length % 4) return -1;
  const bytes = (text.length / 4) * 3 - (text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0);
  return bytes % 4 ? -1 : bytes / 4;
}

// ---- Places -----------------------------------------------------------------------------------
/** A place in space as a column-major 4 by 4 matrix. */
export type Matrix4 = number[];
export type Place = Pick<Node3D, "position" | "rotation" | "scale">;
export function multiply4(a: Matrix4, b: Matrix4): Matrix4 {
  const out = new Array<number>(16);
  for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++)
    out[column * 4 + row] = a[row] * b[column * 4] + a[4 + row] * b[column * 4 + 1] + a[8 + row] * b[column * 4 + 2] + a[12 + row] * b[column * 4 + 3];
  return out;
}
export function localMatrix({ rotation: [x, y, z, w], scale: [sx, sy, sz], position: [px, py, pz] }: Place): Matrix4 {
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    px, py, pz, 1,
  ];
}
/** The inverse of a place, whose last row is always 0, 0, 0, 1, or null when it flattens space. */
export function invert4(m: Matrix4): Matrix4 | null {
  const [a, b, c, , d, e, f, , g, h, i, , x, y, z] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  if (!Number.isFinite(1 / det)) return null;
  const r = [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((value) => value / det);
  return [r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0,
    -(r[0] * x + r[3] * y + r[6] * z), -(r[1] * x + r[4] * y + r[7] * z), -(r[2] * x + r[5] * y + r[8] * z), 1];
}
export function unitQuat([x, y, z, w]: Quat): Quat {
  const length = Math.hypot(x, y, z, w);
  return length > 1e-12 ? [x / length, y / length, z / length, w / length] : [0, 0, 0, 1];
}
/** Position, turn and size of a matrix. A slant, which a turned piece inside a stretched one may have, is left out. */
export function decompose4(m: Matrix4): Place {
  const mirrored = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]) < 0;
  const sx = Math.hypot(m[0], m[1], m[2]) * (mirrored ? -1 : 1), sy = Math.hypot(m[4], m[5], m[6]), sz = Math.hypot(m[8], m[9], m[10]);
  const r = [m[0] / (sx || 1), m[1] / (sx || 1), m[2] / (sx || 1), m[4] / (sy || 1), m[5] / (sy || 1), m[6] / (sy || 1), m[8] / (sz || 1), m[9] / (sz || 1), m[10] / (sz || 1)];
  const trace = r[0] + r[4] + r[8];
  let q: Quat;
  if (trace > 0) { const s = 0.5 / Math.sqrt(trace + 1); q = [(r[5] - r[7]) * s, (r[6] - r[2]) * s, (r[1] - r[3]) * s, 0.25 / s]; }
  else if (r[0] > r[4] && r[0] > r[8]) { const s = 2 * Math.sqrt(1 + r[0] - r[4] - r[8]); q = [0.25 * s, (r[3] + r[1]) / s, (r[6] + r[2]) / s, (r[5] - r[7]) / s]; }
  else if (r[4] > r[8]) { const s = 2 * Math.sqrt(1 + r[4] - r[0] - r[8]); q = [(r[3] + r[1]) / s, 0.25 * s, (r[7] + r[5]) / s, (r[6] - r[2]) / s]; }
  else { const s = 2 * Math.sqrt(1 + r[8] - r[0] - r[4]); q = [(r[6] + r[2]) / s, (r[7] + r[5]) / s, 0.25 * s, (r[1] - r[3]) / s]; }
  return { position: [m[12], m[13], m[14]], rotation: unitQuat(q), scale: [sx, sy, sz] };
}
/** Turns about X, then Y, then Z in degrees, the order Blender shows by default. */
export function quatFromDegrees([x, y, z]: Vec3): Quat {
  const half = Math.PI / 360, cx = Math.cos(x * half), sx = Math.sin(x * half), cy = Math.cos(y * half), sy = Math.sin(y * half), cz = Math.cos(z * half), sz = Math.sin(z * half);
  return unitQuat([sx * cy * cz - cx * sy * sz, cx * sy * cz + sx * cy * sz, cx * cy * sz - sx * sy * cz, cx * cy * cz + sx * sy * sz]);
}
export function degreesFromQuat([x, y, z, w]: Quat): Vec3 {
  const degrees = 180 / Math.PI, sine = Math.max(-1, Math.min(1, 2 * (w * y - z * x)));
  // Looking straight along Y the other two turns are one, which Z takes.
  if (Math.abs(sine) > 0.9999999) return [0, Math.sign(sine) * 90, -2 * Math.sign(sine) * Math.atan2(x, w) * degrees];
  return [Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * degrees, Math.asin(sine) * degrees, Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * degrees];
}
