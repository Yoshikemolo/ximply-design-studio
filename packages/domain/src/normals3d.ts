import type { FitBody } from "./fit3d";
import { type SidePicture, sightOf } from "./project3d";
import { densify, depths } from "./relief3d";
import type { Vec3 } from "./scene3d";

/**
 * The skin takes its folds, lips and hollows from a picture of its normals (SC-0200): a layer drawn
 * over the picture given, pixel by pixel, whose colour says how each place faces, as renderers
 * store it. Such a layer is right about small forms and wrong about large ones, since it was drawn
 * and not measured: so only what is smaller than a part of the object is taken from it, and the
 * masses stay those of the body.
 */
/** Forms up to this part of the object come from the layer, and none moves the skin further than the second. */
const LARGEST = 0.04, FURTHEST = 0.035;
/** A layer that faces elsewhere than the body over most of it was not drawn over this picture. */
const ALIKE = 0.45, WIDE = 6;
/** How steep a place of the layer may be: its edges are never exact. */
const STEEP = 2.5;

/** The slopes a colour stands for: how much nearer the skin comes to the right and up. */
export function slopeOf(r: number, g: number, b: number): [number, number] | null {
  const x = r / 127.5 - 1, y = g / 127.5 - 1, z = b / 127.5 - 1, long = Math.hypot(x, y, z);
  // Black is the ground, and nothing seen faces away.
  if (long < 0.5 || long > 1.6 || z < 0.02) return null;
  const front = Math.max(z, long * 0.05), a = -x / front, c = -y / front, cut = Math.min(1, STEEP / Math.max(1e-9, Math.hypot(a, c)));
  return [a * cut, c * cut];
}

/** How much further one point may move than the next, as a part of the way between them. */
const ABREAST = 0.75;
/** Whether the large form of a layer is that of the body, compared over patches so that small forms do not count. */
function agrees(near: Float32Array, wide: number, unit: number, on: Uint8Array, aim: Float32Array): boolean {
  let sum = 0, all = 0;
  const tall = near.length / wide;
  for (let y = WIDE; y < tall - WIDE; y += WIDE) for (let x = WIDE; x < wide - WIDE; x += WIDE) {
    const cell = y * wide + x, ends = [cell - WIDE, cell + WIDE, cell - WIDE * wide, cell + WIDE * wide];
    if (on[cell] !== 1 || ends.some((at) => on[at] !== 1 || Math.abs(near[at] - near[cell]) > unit * WIDE * STEEP)) continue;
    const across = (near[ends[1]] - near[ends[0]]) / (2 * WIDE * unit), up = (near[ends[3]] - near[ends[2]]) / (2 * WIDE * unit);
    let a = 0, b = 0;
    for (const at of [cell, ...ends]) { a += aim[at * 2] / 5; b += aim[at * 2 + 1] / 5; }
    // Flat places say nothing: each counts by how much it is turned.
    sum += across * a + up * b; all += (across * across + up * up + a * a + b * b) / 2;
  }
  return all > 0 && sum / all >= ALIKE;
}

/**
 * Moves what a side sees of the soft bodies along the way to the camera until its slopes are those
 * of the layer. `side` is the picture the layer was drawn over, `spot` where its corners lie on the
 * object, `free` says where the skin must stay as it is.
 */
export function followNormals(soft: readonly FitBody[], all: readonly FitBody[], side: SidePicture, layer: SidePicture, spot: (across: number, down: number) => [number, number] | null, free: (x: number, y: number, z: number) => boolean = () => false, share = 1, carry?: (body: FitBody, split: () => void) => void): boolean {
  const first = spot(0, 0), last = spot(1, 1), sight = sightOf(side);
  if (!first || !last || !soft.length) return false;
  const { near, wide, unit, low } = depths(soft, sight), cover = depths(all.filter((one) => !soft.includes(one)), sight, soft).near, tall = near.length / wide, count = near.length, on = new Uint8Array(count), aim = new Float32Array(count * 2), { pixels, box, mask } = layer;
  for (let cell = 0; cell < count; cell++) {
    if (near[cell] === -Infinity) continue;
    const u = low[0] + (cell % wide) * unit, v = low[1] + Math.floor(cell / wide) * unit, across = (u - first[0]) / (last[0] - first[0]), down = (v - first[1]) / (last[1] - first[1]);
    // What lies on the skin, such as a collar, hides it: nothing is known of it there.
    // There, and so up to its edge, the skin stays under it.
    if (cover[cell] > near[cell]) { on[cell] = 2; continue; }
    if (across < 0 || down < 0 || across > 1 || down > 1) continue;
    const px = Math.min(pixels.width - 1, Math.round(box.x + across * (box.width - 1))), py = Math.min(pixels.height - 1, Math.round(box.y + down * (box.height - 1))), at = py * pixels.width + px;
    if (mask && !mask[at]) continue;
    const slope = slopeOf(pixels.data[at * 4], pixels.data[at * 4 + 1], pixels.data[at * 4 + 2]);
    if (!slope) continue;
    on[cell] = 1; aim.set(slope, cell * 2);
  }
  const step = (cell: number, next: number, axis: 0 | 1) => (on[cell] === 2 || on[next] === 2 ? 0 : ((aim[cell * 2 + axis] + aim[next * 2 + axis]) / 2) * unit - (near[next] - near[cell]));
  if (!agrees(near, wide, unit, on, aim)) return false;
  // Between two neighbours the step asked for is that of the layer less the one the body has; where the body jumps there is no slope.
  const right = new Float32Array(count), up = new Float32Array(count), joined = new Uint8Array(count), jump = unit * 4;
  for (let cell = 0; cell < count; cell++) if (on[cell]) {
    if ((cell + 1) % wide && on[cell + 1] && Math.abs(near[cell + 1] - near[cell]) < jump) { joined[cell] |= 1; right[cell] = step(cell, cell + 1, 0); }
    if (cell + wide < count && on[cell + wide] && Math.abs(near[cell + wide] - near[cell]) < jump) { joined[cell] |= 2; up[cell] = step(cell, cell + wide, 1); }
  }
  // The steps are joined into one surface, held to the body so that only forms smaller than `LARGEST` appear.
  const size = Math.max(wide, tall) * unit, hold = (unit / (LARGEST * size)) ** 2, moved = new Float32Array(count), most = size * FURTHEST;
  // Held a second time to what came out of the first, so that what is just small enough keeps its depth.
  let held = new Float32Array(count);
  for (let turn = 0; turn < 200; turn++) { if (turn === 100) held = moved.slice(); for (let odd = 0; odd < 2; odd++) for (let y = 0; y < tall; y++) for (let x = (y + odd) & 1; x < wide; x += 2) {
    const cell = y * wide + x;
    if (on[cell] !== 1) continue;
    let sum = hold * held[cell], many = hold;
    if (joined[cell] & 1) { sum += moved[cell + 1] - right[cell]; many++; }
    if (x && joined[cell - 1] & 1) { sum += moved[cell - 1] + right[cell - 1]; many++; }
    if (joined[cell] & 2) { sum += moved[cell + wide] - up[cell]; many++; }
    if (y && joined[cell - wide] & 2) { sum += moved[cell - wide] + up[cell - wide]; many++; }
    moved[cell] += (sum / many - moved[cell]) * 1.75;
  } }
  const see = [0, 0, 0, 1], at = (u: number, v: number): number => {
    const x = (u - low[0]) / unit, y = (v - low[1]) / unit, i = Math.floor(x), j = Math.floor(y);
    let sum = 0, share = 0;
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const cell = (j + b) * wide + i + a, by = (a ? x - i : 1 - x + i) * (b ? y - j : 1 - y + j); if (i + a < wide && j + b < tall && on[cell]) { sum += moved[cell] * by; share += by; } }
    // At the edge of what is known the change ends little by little.
    return sum * Math.min(1, share);
  };
  const shown = (deep: number, u: number, v: number, facing: number) => { const cell = Math.round((v - low[1]) / unit) * wide + Math.round((u - low[0]) / unit); return near[cell] - deep <= (unit * 6) / Math.max(0.15, facing); };
  // Where the surface bends more than the faces can, they are split.
  const bent = (x: number, y: number, z: number, long: number) => {
    if (long < unit * 1.6) return false;
    sight.see(x, y, z, see);
    const [u, v, deep] = see, by = long / 2;
    if (!shown(deep, u, v, 0.3)) return false;
    const middle = at(u, v);
    return Math.max(Math.abs(at(u + by, v) + at(u - by, v) - 2 * middle), Math.abs(at(u, v + by) + at(u, v - by) - 2 * middle)) > long * 0.08;
  };
  for (const body of soft) { const split = () => densify(body, bent, 2); if (carry) carry(body, split); else split(); }
  for (const { positions: p, normals: n, indices } of soft) {
    const steps = new Float32Array(p.length / 3), fixed = new Uint8Array(p.length / 3);
    for (let i = 0; i < p.length; i += 3) {
      if (free(p[i], p[i + 1], p[i + 2])) { fixed[i / 3] = 1; continue; }
      const way = sight.toward(p[i], p[i + 1], p[i + 2]), facing = way[0] * n[i] + way[1] * n[i + 1] + way[2] * n[i + 2];
      if (facing < 0.08) continue;
      sight.see(p[i], p[i + 1], p[i + 2], see);
      if (shown(see[2], see[0], see[1], facing)) steps[i / 3] = share * Math.max(-most, Math.min(most, at(see[0], see[1]))) * Math.min(1, (facing - 0.08) * 2.5);
    }
    gentle(p, indices, steps, fixed);
    for (let i = 0; i < p.length; i += 3) if (steps[i / 3]) { const way = sight.toward(p[i], p[i + 1], p[i + 2]); for (let axis = 0; axis < 3; axis++) p[i + axis] += way[axis] * steps[i / 3]; }
  }
  return true;
}
/** Beside the edge of an ear or a muzzle one point moves and the next, behind it, does not: neighbours share such a step, so the skin never cracks. */
function gentle(p: Float32Array, indices: Uint32Array, steps: Float32Array, fixed: Uint8Array): void {
  const rough = new Float32Array(steps.length);
  for (let turn = 0; turn < 40; turn++) {
    let some = 0;
    for (let i = 0; i < indices.length; i++) {
      const a = indices[i], b = indices[i - (i % 3) + ((i + 1) % 3)], by = steps[a] - steps[b];
      if (!by) continue;
      const over = Math.abs(by) - ABREAST * Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
      if (over <= 0 || (fixed[a] && fixed[b])) continue;
      some++; rough[a] = rough[b] = 1;
      const part = Math.sign(by) * over * (fixed[a] || fixed[b] ? 1 : 0.5);
      if (!fixed[a]) steps[a] -= part;
      if (!fixed[b]) steps[b] += part;
    }
    if (!some) break;
  }
  // Where a step was shared, and a little around it, it is made even too.
  const sum = new Float32Array(steps.length), many = new Uint16Array(steps.length), each = (values: Float32Array) => { sum.fill(0); many.fill(0); for (let i = 0; i < indices.length; i++) { const a = indices[i], b = indices[i - (i % 3) + ((i + 1) % 3)]; sum[a] += values[b]; sum[b] += values[a]; many[a]++; many[b]++; } };
  for (let turn = 0; turn < 3; turn++) { each(rough); for (let k = 0; k < rough.length; k++) if (many[k]) rough[k] = Math.max(rough[k], Math.min(1, (sum[k] / many[k]) * 1.5)); }
  for (let turn = 0; turn < 12; turn++) { each(steps); for (let k = 0; k < steps.length; k++) if (many[k] && rough[k] > 0.05 && !fixed[k]) steps[k] += (sum[k] / many[k] - steps[k]) * rough[k] * 0.6; }
}
