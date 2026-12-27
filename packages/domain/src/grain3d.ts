import { fillTriangle } from "./project3d";
import type { Unwrapped } from "./unwrap3d";

/** The fine surface of a material seen from close (SC-0198): hair, cloth, the pebbles of leather or of a nose, or a plain roughness. */
export interface Grain { kind: "fur" | "weave" | "pebble" | "rough"; /** Of a hair, a thread, a pebble or a speck, in metres. */ size: number; depth: number }
export const GRAINS = ["fur", "weave", "pebble", "rough"] as const;
const hash = (x: number, y: number, z: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** A smooth chance value in space, from 0 to 1. */
function chance(x: number, y: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), fx = x - i, fy = y - j, fz = z - k, a = fx * fx * (3 - 2 * fx), b = fy * fy * (3 - 2 * fy), c = fz * fz * (3 - 2 * fz);
  const row = (m: number, n: number) => hash(i, j + m, k + n) * (1 - a) + hash(i + 1, j + m, k + n) * a;
  return (row(0, 0) * (1 - b) + row(1, 0) * b) * (1 - c) + (row(0, 1) * (1 - b) + row(1, 1) * b) * c;
}
/** How far the nearest of many scattered points is, from 0 to 1. */
function pebble(x: number, y: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  let least = 1;
  for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (let c = k - 1; c <= k + 1; c++) least = Math.min(least, Math.hypot(a + hash(a, b, c) - x, b + hash(b, c, a + 7) - y, c + hash(c, a, b + 13) - z));
  return least;
}
/**
 * The height of the grain at each point of the picture of a mesh, from 0 to 1. It is made in space, so
 * it has no seams. Hair lies downwards and backwards along the skin; cloth follows `across`, the
 * lengths along and across a strap, when there are any.
 */
export function grainHeights(mesh: Unwrapped, { kind, size }: Grain, side: number, across?: ArrayLike<number>): Float32Array {
  const out = new Float32Array(side * side), { positions: p, normals: n, uvs, indices, from } = mesh;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]], corners = [a, b, c].map((at) => [uvs[at * 2] * side - 0.5, (1 - uvs[at * 2 + 1]) * side - 0.5]);
    const face = [0, 1, 2].map((axis) => n[a * 3 + axis] + n[b * 3 + axis] + n[c * 3 + axis]), long = Math.hypot(...face) || 1, [nx, ny, nz] = face.map((value) => value / long);
    // Down and back, along the skin.
    const fall = -ny - 0.35 * nz, way = [-nx * fall, -1 - ny * fall, -0.35 - nz * fall], far = Math.hypot(...way) || 1, [wx, wy, wz] = way.map((value) => (value / far) * 1.1), flat = Math.abs(ny) > Math.abs(nx) && Math.abs(ny) > Math.abs(nz) ? [0, 2] : Math.abs(nx) > Math.abs(nz) ? [2, 1] : [0, 1];
    fillTriangle(corners, side, side, (at, wa, wb, wc) => {
      const mix = (axis: number) => p[a * 3 + axis] * wa + p[b * 3 + axis] * wb + p[c * 3 + axis] * wc, q = [mix(0) / size, mix(1) / size, mix(2) / size], [x, y, z] = q;
      if (kind === "fur") { let sum = 0; for (let k = -3; k <= 3; k++) sum += chance(x + wx * k, y + wy * k, z + wz * k); out[at] = Math.max(0, Math.min(1, (sum / 7 - 0.5) * 2 + 0.5)); }
      else if (kind === "pebble") out[at] = 1 - pebble(x, y, z);
      else if (kind === "rough") out[at] = 0.65 * chance(x, y, z) + 0.35 * chance(x * 2.3, y * 2.3, z * 2.3);
      else {
        const [u, v] = across ? [0, 1].map((k) => (across[from[a] * 2 + k] * wa + across[from[b] * 2 + k] * wb + across[from[c] * 2 + k] * wc) / size) : [q[flat[0]], q[flat[1]]];
        const over = (Math.floor(u) + Math.floor(v)) & 1, s = over ? u - Math.floor(u) : v - Math.floor(v);
        out[at] = Math.sqrt(Math.sin(Math.PI * Math.max(0, Math.min(1, s))));
      }
    });
  }
  return out;
}
/** Tones a picture with its grain: what is deep is darker. */
export function toneGrain(color: Uint8ClampedArray, heights: Float32Array, depth: number): void {
  for (let at = 0; at < heights.length; at++) { const by = 1 + (heights[at] - 0.5) * 0.35 * depth; for (let k = 0; k < 3; k++) color[at * 4 + k] = Math.round(color[at * 4 + k] * by); }
}
