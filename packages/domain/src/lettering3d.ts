import { type CurvePath, flatten } from "./curves";
import type { Outline3D } from "./scene3d";
import { sketchOutlines } from "./sketch3d";

/** Words a generated object carries, to be made as real letters (SC-0198); `into` is where their outlines go. */
export interface Lettering3D { text: string; /** Of a capital letter, in metres. */ height: number; /** The most they may take, in metres. */ width?: number; font: "sans" | "serif" | "mono"; bold: boolean; italic: boolean; into: Outline3D[] }
export const LETTER_FACES: Readonly<Record<Lettering3D["font"], string>> = { sans: "Arial", serif: "Times New Roman", mono: "Courier New" };
/** The outlines of words drawn at size 1000, centred on the origin, with Y up, as tall as asked. `capital` is the height of an H there. */
export function letterOutlines(curves: readonly CurvePath[], capital: number, { height, width }: Pick<Lettering3D, "height" | "width">): Outline3D[] {
  const rings = curves.map((curve) => flatten(curve, 8).flatMap(({ x, y }) => [x, -y])).filter((ring) => ring.length >= 6);
  if (!rings.length || !(capital > 0)) return [];
  const low = [Infinity, Infinity], high = [-Infinity, -Infinity];
  for (const ring of rings) ring.forEach((value, i) => { low[i % 2] = Math.min(low[i % 2], value); high[i % 2] = Math.max(high[i % 2], value); });
  const scale = Math.min(height / capital, width ? width / Math.max(1e-9, high[0] - low[0]) : Infinity);
  return sketchOutlines(rings.map((ring) => clean(ring.map((value, i) => (value - (low[i % 2] + high[i % 2]) / 2) * scale))));
}
/** A ring without points that repeat, which a solid cannot be made of. */
function clean(ring: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < ring.length; i += 2) if (!out.length || Math.hypot(ring[i] - out[out.length - 2], ring[i + 1] - out[out.length - 1]) > 1e-7) out.push(ring[i], ring[i + 1]);
  while (out.length > 6 && Math.hypot(out[0] - out[out.length - 2], out[1] - out[out.length - 1]) <= 1e-7) out.length -= 2;
  return out;
}
