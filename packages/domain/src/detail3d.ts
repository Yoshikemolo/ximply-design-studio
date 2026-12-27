import type { SidePicture } from "./project3d";

/**
 * Joins the close picture of a part, such as the head, to the picture of the whole object from the
 * same side (SC-0198). Where the part is in the whole is found by comparing them, not asked.
 */
export interface Place { /** The box of the close picture in pixels of the whole one. */ x: number; y: number; width: number; height: number; error: number }

/** Where the close picture lies in the whole one, or null if it is not found there with certainty. */
export function findPart(whole: SidePicture, close: SidePicture): Place | null {
  if (!whole.mask || !close.mask) return null;
  const { box } = whole, small = 150 / Math.max(box.width, box.height), wide = Math.max(8, Math.round(box.width * small)), tall = Math.max(8, Math.round(box.height * small)), shrunk = shrink(whole, box, wide, tall), ratio = close.box.width / close.box.height;
  let best: Place | null = null;
  const tryAt = (samples: Float32Array, side: number, w: number, h: number, x0: number, y0: number, limit: number): number => {
    let sum = 0;
    const most = limit * side * side;
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) {
        const o = (j * side + i) * 4, x = Math.floor(x0 + ((i + 0.5) / side) * w), y = Math.floor(y0 + ((j + 0.5) / side) * h), at = x < 0 || y < 0 || x >= wide || y >= tall ? -1 : (y * wide + x) * 4, here = at >= 0 && shrunk[at + 3] > 0.5;
        if (samples[o + 3] > 0.5 !== here) sum += 0.6;
        else if (here) sum += (Math.abs(samples[o] - shrunk[at]) + Math.abs(samples[o + 1] - shrunk[at + 1]) + Math.abs(samples[o + 2] - shrunk[at + 2])) / 3;
      }
      if (sum > most) return Infinity;
    }
    return sum / (side * side);
  };
  const coarse = shrink(close, close.box, 14, 14), fine = shrink(close, close.box, 30, 30);
  const keep = (samples: Float32Array, side: number, h: number, x: number, y: number) => { const w = h * ratio, error = tryAt(samples, side, w, h, x, y, best?.error ?? 0.5); if (error < (best?.error ?? 0.5)) best = { x, y, width: w, height: h, error }; };
  for (let part = 0.12; part <= 1.001; part *= 1.07) {
    const h = part * tall, w = h * ratio;
    if (w > wide * 1.05) break;
    for (let y = -2; y <= tall - h + 2; y += 2) for (let x = -2; x <= wide - w + 2; x += 2) keep(coarse, 14, h, x, y);
  }
  if (!best) return null;
  let around = best as Place;
  best = null;
  for (const grain of [1, 0.4]) {
    const { x, y, height } = around;
    for (let s = -3; s <= 3; s++) for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) keep(fine, 30, height * (1 + s * 0.02 * grain), x + i * grain, y + j * grain);
    if (!best) return null;
    around = best as Place;
  }
  return around.error > 0.17 ? null : { x: box.x + around.x / small, y: box.y + around.y / small, width: around.width / small, height: around.height / small, error: around.error };
}
/** Mean colours, from 0 to 1, and how much of each cell is object. */
function shrink({ pixels, mask }: SidePicture, box: SidePicture["box"], wide: number, tall: number): Float32Array {
  const out = new Float32Array(wide * tall * 4);
  for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) {
    const x0 = Math.floor(box.x + (x * box.width) / wide), x1 = Math.max(x0 + 1, Math.floor(box.x + ((x + 1) * box.width) / wide)), y0 = Math.floor(box.y + (y * box.height) / tall), y1 = Math.max(y0 + 1, Math.floor(box.y + ((y + 1) * box.height) / tall));
    let count = 0, all = 0;
    const sum = [0, 0, 0];
    for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) if (u >= 0 && v >= 0 && u < pixels.width && v < pixels.height) { all++; const at = v * pixels.width + u; if (mask![at]) { count++; for (let k = 0; k < 3; k++) sum[k] += pixels.data[at * 4 + k] / 255; } }
    if (count) out.set([sum[0] / count, sum[1] / count, sum[2] / count, count / all], (y * wide + x) * 4);
  }
  return out;
}
/** The whole picture with the close one in its place, as fine as the close one needs. */
export function joinPart(whole: SidePicture, close: SidePicture, place: Place, most = 2048): SidePicture {
  const zoom = Math.max(1, Math.min(4, close.box.height / place.height, most / Math.max(whole.box.width, whole.box.height))), { box } = whole, width = Math.ceil(box.width * zoom), height = Math.ceil(box.height * zoom), data = new Uint8ClampedArray(width * height * 4), mask = new Uint8Array(width * height), tone = [0, 0, 0];
  const pick = ({ pixels }: SidePicture, x: number, y: number) => {
    const x0 = Math.max(0, Math.min(pixels.width - 2, Math.floor(x))), y0 = Math.max(0, Math.min(pixels.height - 2, Math.floor(y))), fx = Math.max(0, Math.min(1, x - x0)), fy = Math.max(0, Math.min(1, y - y0));
    for (let k = 0; k < 3; k++) { const at = (y0 * pixels.width + x0) * 4 + k, below = at + pixels.width * 4; tone[k] = (pixels.data[at] * (1 - fx) + pixels.data[at + 4] * fx) * (1 - fy) + (pixels.data[below] * (1 - fx) + pixels.data[below + 4] * fx) * fy; }
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const px = box.x + (x + 0.5) / zoom - 0.5, py = box.y + (y + 0.5) / zoom - 0.5, at = y * width + x, whole1 = Math.round(py) * whole.pixels.width + Math.round(px);
    pick(whole, px, py);
    data.set([tone[0], tone[1], tone[2], 255], at * 4);
    mask[at] = whole.mask![whole1] ?? 0;
    const s = (px - place.x) / place.width, t = (py - place.y) / place.height;
    if (s < 0 || t < 0 || s > 1 || t > 1) continue;
    const cx = close.box.x + s * close.box.width, cy = close.box.y + t * close.box.height, inside = close.mask![Math.floor(cy) * close.pixels.width + Math.floor(cx)] === 1;
    // Its lower end is a cut through the object, not an edge of it: there one picture gives way to the other.
    const trust = Math.min(1, (1 - t) / 0.16);
    if (trust > 0.6) mask[at] = inside ? 1 : 0;
    if (!inside) continue;
    const [r, g, b] = tone, share = trust * trust * (3 - 2 * trust);
    pick(close, cx, cy);
    data.set([r + (tone[0] - r) * share, g + (tone[1] - g) * share, b + (tone[2] - b) * share, 255], at * 4);
  }
  return { side: whole.side, pixels: { width, height, data }, box: { x: 0, y: 0, width, height }, mask };
}
