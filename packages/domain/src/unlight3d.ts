import { beforeFilm, onFilm, SCENE_GIVES } from "./light3d";
import { type Body, fillTriangle, type SidePicture, sightOf, toLight, toScreen } from "./project3d";
import type { Vec3 } from "./scene3d";

/**
 * Parts the light of a picture from the colour of what it shows (SC-0200). The body made from the
 * picture says how each of its points faces, so the light that explains its tones best can be
 * found and taken away: the skin keeps its own colour, without shadows or shine, and the scene
 * gets the light as real lights.
 */
/** A light of the picture: from where it comes, in the axes of the object, and how strong it is beside the light all around. */
export interface SeenLight { from: Vec3; color: Vec3; strength: number; /** Whether its place may be looked for around the one said. */ free?: boolean }
/** The strengths the scene needs: of its even surroundings, and of each light. */
export interface SceneLights { around: number; suns: { from: Vec3; color: Vec3; intensity: number }[] }
/** What an even sky gives a skin by how much it looks up, measured on a ball of the renderer. */
const skyOn = (up: number) => 0.724 + 0.365 * up + 0.044 * up * up;
const GRID = 420, DARK = 256;
/** How much of the light at least comes from all around: a soft light in a picture is never as hard as a sun. */
const AROUND = 0.45;

interface Seen { wide: number; tall: number; /** Six numbers a cell: where its skin is and how it faces. */ skin: Float32Array; on: Uint8Array }
/** The skin a side sees at each place of its picture. */
function skinOf(side: SidePicture, bodies: readonly (Body & { normals: ArrayLike<number> })[]): Seen {
  const sight = sightOf(side), { frame } = side, low = frame ? [...frame.low] : [Infinity, Infinity], high = frame ? [0, 1].map((k) => frame.low[k] + frame.span[k]) : [-Infinity, -Infinity], at = [0, 0, 0, 1];
  if (!frame) for (const { positions: p } of bodies) for (let i = 0; i < p.length; i += 3) { sight.see(p[i], p[i + 1], p[i + 2], at); for (let k = 0; k < 2; k++) { low[k] = Math.min(low[k], at[k]); high[k] = Math.max(high[k], at[k]); } }
  const span = [Math.max(1e-9, high[0] - low[0]), Math.max(1e-9, high[1] - low[1])], scale = GRID / Math.max(...span), wide = Math.ceil(span[0] * scale) + 1, tall = Math.ceil(span[1] * scale) + 1, near = new Float32Array(wide * tall).fill(-Infinity), skin = new Float32Array(wide * tall * 6), on = new Uint8Array(wide * tall);
  for (const { positions: p, normals: n, indices } of bodies) for (let i = 0; i < indices.length; i += 3) {
    const o = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3], corners = o.map((q) => { sight.see(p[q], p[q + 1], p[q + 2], at); return [(at[0] - low[0]) * scale, tall - 1 - (at[1] - low[1]) * scale, at[2]]; });
    fillTriangle(corners, wide, tall, (cell, a, b, c) => {
      const deep = a * corners[0][2] + b * corners[1][2] + c * corners[2][2];
      if (deep <= near[cell]) return;
      near[cell] = deep; on[cell] = 1;
      for (let k = 0; k < 3; k++) { skin[cell * 6 + k] = a * p[o[0] + k] + b * p[o[1] + k] + c * p[o[2] + k]; skin[cell * 6 + 3 + k] = a * n[o[0] + k] + b * n[o[1] + k] + c * n[o[2] + k]; }
    });
  }
  for (let cell = 0; cell < on.length; cell++) if (on[cell]) { const o = cell * 6 + 3, long = Math.hypot(skin[o], skin[o + 1], skin[o + 2]) || 1; skin[o] /= long; skin[o + 1] /= long; skin[o + 2] /= long; }
  return { wide, tall, skin, on };
}
/** How much of a light from far reaches each place seen, from 0 to 1: what stands before it throws its shadow. */
function reachOf({ skin, on }: Seen, bodies: readonly Body[], from: Vec3): Float32Array {
  const side = Math.abs(from[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0], a = unit(cross(side, from)), b = cross(from, a), low = [Infinity, Infinity], high = [-Infinity, -Infinity], along = (v: Vec3, p: ArrayLike<number>, i: number) => v[0] * p[i] + v[1] * p[i + 1] + v[2] * p[i + 2];
  for (const { positions: p } of bodies) for (let i = 0; i < p.length; i += 3) for (const [k, axis] of [a, b].entries()) { const value = along(axis, p, i); low[k] = Math.min(low[k], value); high[k] = Math.max(high[k], value); }
  const step = Math.max(high[0] - low[0], high[1] - low[1], 1e-9) / (DARK - 3), near = new Float32Array(DARK * DARK).fill(-Infinity), out = new Float32Array(on.length);
  for (const { positions: p, indices } of bodies) for (let i = 0; i < indices.length; i += 3) {
    const corners = [0, 1, 2].map((k) => { const o = indices[i + k] * 3; return [(along(a, p, o) - low[0]) / step + 1, (along(b, p, o) - low[1]) / step + 1, along(from, p, o)]; });
    fillTriangle(corners, DARK, DARK, (cell, x, y, z) => { near[cell] = Math.max(near[cell], x * corners[0][2] + y * corners[1][2] + z * corners[2][2]); });
  }
  for (let cell = 0; cell < on.length; cell++) if (on[cell]) {
    const front = along(from, skin, cell * 6 + 3);
    if (front <= 0) continue;
    const x = Math.round((along(a, skin, cell * 6) - low[0]) / step + 1), y = Math.round((along(b, skin, cell * 6) - low[1]) / step + 1), deep = along(from, skin, cell * 6) + step * (2 + 3 * Math.min(4, 1 / front));
    let free = 0, count = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const u = x + dx, v = y + dy; if (u < 0 || v < 0 || u >= DARK || v >= DARK) continue; count++; if (near[v * DARK + u] <= deep) free++; }
    out[cell] = (front * free) / Math.max(1, count);
  }
  return out;
}

/**
 * Takes the light away from the picture of a side, in a copy, and says which lights of the scene
 * give it back. `lights` are those told of the picture; the place of a free one is looked for.
 */
export function unlight(side: SidePicture, bodies: readonly (Body & { normals: ArrayLike<number> })[], lights: readonly SeenLight[]): { side: SidePicture; lights: SceneLights } {
  const seen = skinOf(side, bodies), { wide, tall, skin, on } = seen, { box, pixels } = side, tones = new Float32Array(on.length * 3), used: number[] = [];
  for (let cell = 0; cell < on.length; cell++) if (on[cell]) {
    // The light on film of each place, taken over the pixels it covers.
    const x = Math.min(pixels.width - 1, Math.round(box.x + ((cell % wide) / (wide - 1 || 1)) * (box.width - 1))), y = Math.min(pixels.height - 1, Math.round(box.y + (Math.floor(cell / wide) / (tall - 1 || 1)) * (box.height - 1))), o = (y * pixels.width + x) * 4;
    if (side.mask && !side.mask[y * pixels.width + x]) { on[cell] = 0; continue; }
    const light = beforeFilm([toLight[pixels.data[o]], toLight[pixels.data[o + 1]], toLight[pixels.data[o + 2]]]);
    tones.set(light, cell * 3);
    if ((cell % wide) % 3 === 0 && Math.floor(cell / wide) % 3 === 0) used.push(cell);
  }
  const bright = (cell: number) => (tones[cell * 3] + tones[cell * 3 + 1] + tones[cell * 3 + 2]) / 3, hue = (cell: number) => { const all = Math.max(1e-6, bright(cell) * 3); return [tones[cell * 3] / all, tones[cell * 3 + 1] / all]; };
  // Places of the same hue are taken to be of the same colour: what differs among them is light.
  const groups = new Map<string, number[]>();
  for (const cell of used) { const key = hue(cell).map((value) => Math.round(value / 0.035)).join(); groups.set(key, [...(groups.get(key) ?? []), cell]); }
  const kinds = [...groups.values()].filter((cells) => cells.length > 30), told = lights.map(({ from }) => reachOf(seen, bodies, from));
  const sky = new Float32Array(on.length);
  for (let cell = 0; cell < on.length; cell++) if (on[cell]) sky[cell] = skyOn(skin[cell * 6 + 4]);
  const { from: way } = sightOf(side);
  let best = fit(kinds, bright, sky, told), placed = lights.map(({ from }) => from);
  for (const [k, light] of lights.entries()) if (light.free !== false) for (const [wide, many] of [[0.45, 14], [0.2, 8]]) {
    const middle = placed[k];
    for (const from of around(middle, wide, many)) {
      // A light from behind what is seen explains nothing of it.
      if (from[0] * way[0] + from[1] * way[1] + from[2] * way[2] < 0.25) continue;
      const reach = told.map((one, other) => (other === k ? reachOf(seen, bodies, from) : one)), found = fit(kinds, bright, sky, reach);
      if (found.off < best.off * 0.998) { best = found; placed = placed.map((one, other) => (other === k ? from : one)); told[k] = reach[k]; }
    }
  }
  // Brought to the light that every colour of the scene is made for.
  let sum = 0, count = 0;
  const shade = (cell: number) => best.sky * sky[cell] + told.reduce((all, reach, k) => all + best.suns[k] * reach[cell], 0);
  for (const cell of used) { sum += shade(cell); count++; }
  const scale = SCENE_GIVES / Math.max(1e-6, sum / Math.max(1, count)), given = new Float32Array(on.length).fill(1);
  for (let cell = 0; cell < on.length; cell++) if (on[cell]) given[cell] = Math.max(0.3, (shade(cell) * scale) / SCENE_GIVES);
  const soft = smoothed(given, on, wide, tall, 1), own = new Float32Array(on.length);
  for (let cell = 0; cell < on.length; cell++) if (on[cell]) own[cell] = Math.log(Math.max(1e-3, bright(cell) / soft[cell]));
  const even = levelled(own, on, hue, wide, tall);
  const data = new Uint8ClampedArray(pixels.data), film = new Map<number, Vec3>();
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    const o = ((box.y + y) * pixels.width + box.x + x) * 4;
    if (!data[o + 3]) continue;
    const gx = (x / Math.max(1, box.width - 1)) * (wide - 1), gy = (y / Math.max(1, box.height - 1)) * (tall - 1), light = sampled(soft, wide, tall, gx, gy), turn = sampled(even, wide, tall, gx, gy), top = sampled(even.top, wide, tall, gx, gy);
    const key = (data[o] << 16) | (data[o + 1] << 8) | data[o + 2];
    let tone = film.get(key);
    if (!tone) { tone = beforeFilm([toLight[data[o]], toLight[data[o + 1]], toLight[data[o + 2]]]); film.set(key, tone); }
    // A shine is brighter than all that is around it: it belongs to the light and not to the skin.
    const mean = (tone[0] + tone[1] + tone[2]) / 3, bare = (mean / light) * turn, cut = Math.min(1, top / Math.max(1e-6, bare)), by = (turn / light) * cut;
    const shown = onFilm(tone.map((value) => value * by) as Vec3);
    for (let k = 0; k < 3; k++) data[o + k] = toScreen(shown[k]);
  }
  return { side: { ...side, bare: true, pixels: { ...pixels, data } }, lights: { around: best.sky * scale, suns: lights.map(({ color }, k) => ({ from: placed[k], color, intensity: best.suns[k] * scale * Math.PI })) } };
}
/** Places on the sphere around a direction. */
function around(from: Vec3, wide: number, many: number): Vec3[] {
  const a = unit(cross(Math.abs(from[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], from)), b = cross(from, a);
  return Array.from({ length: many }, (_, i) => { const far = wide * (i % 2 ? 1 : 0.5), turn = (i / many) * 2 * Math.PI; return unit([0, 1, 2].map((k) => from[k] * Math.cos(far) + (a[k] * Math.cos(turn) + b[k] * Math.sin(turn)) * Math.sin(far)) as Vec3); }).filter((one) => one[1] > -0.3);
}
/** The strengths of the light, none below nothing, with which each kind of place has one brightness of its own. */
function fit(kinds: readonly number[][], bright: (cell: number) => number, sky: Float32Array, reach: readonly Float32Array[]): { sky: number; suns: number[]; off: number } {
  const parts = [sky, ...reach], power = parts.map(() => 1), size = parts.length, total = kinds.reduce((sum, cells) => sum + cells.length, 0) || 1;
  let off = Infinity;
  for (let turn = 0; turn < 14; turn++) {
    const m = parts.map(() => new Array<number>(size).fill(0)), r = new Array<number>(size).fill(0);
    off = 0;
    for (const cells of kinds) {
      let tone = 0, light = 0;
      for (const cell of cells) { let all = 0; for (let k = 0; k < size; k++) all += power[k] * parts[k][cell]; tone += bright(cell) * all; light += all * all; }
      const color = tone / Math.max(1e-9, light);
      for (const cell of cells) {
        const want = bright(cell) / Math.max(1e-6, color);
        let all = 0;
        for (let k = 0; k < size; k++) { all += power[k] * parts[k][cell]; r[k] += parts[k][cell] * want; for (let j = 0; j < size; j++) m[k][j] += parts[k][cell] * parts[j][cell]; }
        off += Math.min(1, (want - all) ** 2);
      }
    }
    for (let again = 0; again < 20; again++) for (let k = 0; k < size; k++) { let rest = r[k]; for (let j = 0; j < size; j++) if (j !== k) rest -= m[k][j] * power[j]; power[k] = Math.max(0, rest / Math.max(1e-9, m[k][k])); }
    // Some light always comes from all around, or a shadow would be black.
    const suns = power.slice(1).reduce((sum, value) => sum + value, 0), long = power[0] + suns || 1;
    if (power[0] < AROUND * long) { power[0] = AROUND * long; if (suns) for (let k = 1; k < size; k++) power[k] *= ((1 - AROUND) * long) / suns; }
    for (let k = 0; k < size; k++) power[k] /= long;
  }
  return { sky: power[0], suns: power.slice(1), off: off / total };
}
/** What is left of a shadow or a sheen: tones that change slowly over places of one hue go most of the way to what is usual there. */
function levelled(own: Float32Array, on: Uint8Array, hue: (cell: number) => number[], wide: number, tall: number): Float32Array & { top: Float32Array } {
  const step = 4, w = Math.ceil(wide / step), t = Math.ceil(tall / step), tone = new Float32Array(w * t), hues = new Float32Array(w * t * 2), known = new Float32Array(w * t), out = new Float32Array(own.length).fill(1) as Float32Array & { top: Float32Array }, top = new Float32Array(own.length).fill(10);
  for (let cell = 0; cell < on.length; cell++) if (on[cell]) { const to = Math.floor(Math.floor(cell / wide) / step) * w + Math.floor((cell % wide) / step), [a, b] = hue(cell); tone[to] += own[cell]; hues[to * 2] += a; hues[to * 2 + 1] += b; known[to]++; }
  for (let at = 0; at < known.length; at++) if (known[at]) { tone[at] /= known[at]; hues[at * 2] /= known[at]; hues[at * 2 + 1] /= known[at]; }
  const reach = Math.round(Math.max(w, t) * 0.14), usual = new Float32Array(w * t), near = new Float32Array(w * t);
  for (let y = 0; y < t; y++) for (let x = 0; x < w; x++) {
    const at = y * w + x;
    if (!known[at]) continue;
    let sum = 0, all = 0, close = 0, count = 0;
    for (let v = Math.max(0, y - reach); v <= Math.min(t - 1, y + reach); v++) for (let u = Math.max(0, x - reach); u <= Math.min(w - 1, x + reach); u++) {
      const other = v * w + u;
      if (!known[other]) continue;
      const share = Math.exp(-((hues[other * 2] - hues[at * 2]) ** 2 + (hues[other * 2 + 1] - hues[at * 2 + 1]) ** 2) / (2 * 0.02 ** 2));
      sum += tone[other] * share; all += share;
      if (Math.abs(u - x) < 2 && Math.abs(v - y) < 2) { close += tone[other]; count++; }
    }
    usual[at] = sum / all; near[at] = close / count;
  }
  for (let cell = 0; cell < on.length; cell++) if (on[cell]) {
    const gx = (cell % wide) / step - 0.5, gy = Math.floor(cell / wide) / step - 0.5, base = sampled(usual, w, t, gx, gy, known), here = sampled(near, w, t, gx, gy, known);
    // What is much darker than usual is a colour of its own and not a shadow.
    const by = base - here, share = by > 0 ? 0.6 * Math.max(0, 1 - Math.max(0, by - 0.5) / 0.7) : 0.6;
    out[cell] = Math.exp(share * by);
    top[cell] = 1.35 * Math.exp(here + share * by);
  }
  out.top = top;
  return out;
}
function smoothed(from: Float32Array, on: Uint8Array, wide: number, tall: number, by: number): Float32Array {
  const out = from.slice();
  for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) {
    const at = y * wide + x;
    let sum = 0, count = 0;
    for (let v = Math.max(0, y - by); v <= Math.min(tall - 1, y + by); v++) for (let u = Math.max(0, x - by); u <= Math.min(wide - 1, x + by); u++) if (on[v * wide + u]) { sum += from[v * wide + u]; count++; }
    if (count) out[at] = sum / count;
  }
  return out;
}
function sampled(from: Float32Array, wide: number, tall: number, x: number, y: number, known?: ArrayLike<number>): number {
  const x0 = Math.max(0, Math.min(wide - 2, Math.floor(x))), y0 = Math.max(0, Math.min(tall - 2, Math.floor(y))), fx = Math.max(0, Math.min(1, x - x0)), fy = Math.max(0, Math.min(1, y - y0));
  let sum = 0, all = 0;
  for (let k = 0; k < 4; k++) { const at = (y0 + (k >> 1)) * wide + x0 + (k & 1), share = ((k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy) + 1e-6) * (known && !known[at] ? 0 : 1); sum += from[at] * share; all += share; }
  return all ? sum / all : 0;
}
const cross = (a: readonly number[], b: readonly number[]): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: readonly number[]): Vec3 => { const long = Math.hypot(...v) || 1; return v.map((value) => value / long) as Vec3; };
