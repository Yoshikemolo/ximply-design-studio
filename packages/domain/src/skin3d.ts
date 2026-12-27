import { type Grain, grainHeights, toneGrain } from "./grain3d";
import { type Pixels4, type SideName, type SidePicture, type Socket, type Turn, projectSides, paintSkin } from "./project3d";
import { type Sculpt, SculptField, sculptMesh } from "./sculpt3d";
import type { Vec3 } from "./scene3d";
import type { Mirror } from "./symmetry3d";
import { unwrap } from "./unwrap3d";

/** What makes the skins of a generated object, away from the page (SC-0197): plain data in, plain data out. */
export interface SkinBody {
  id: string;
  /** A body to sculpt, one already made, or one sculpted before, whose forms only say its tones. */
  sculpt?: Sculpt;
  mesh?: { positions: Float32Array; normals: Float32Array; indices: Uint32Array };
  /** Its place in the object, in rows of the matrix by columns. */
  matrix: number[];
  projected: boolean;
  /** Its parts alike on both sides. */
  mirrors?: Mirror[];
  /** It lies on the sculpted bodies, which do not take its colours. */
  covers?: boolean;
  /** Its plain colour, as light, so that the skin under it does not take it from a drawing. */
  dye?: Vec3;
  snug?: boolean;
  /** Its hollow in the bodies around it, if it is an eye. */
  socket?: Socket;
  relief: number;
  /** Its fine surface, its plain colour as light, and the lengths along and across it if it is a strap. */
  grain?: Grain; tint?: Vec3; across?: ArrayLike<number>;
}
export interface Skin { id: string; positions: Float32Array; normals: Float32Array; indices: Uint32Array; uvs?: Float32Array; size?: number; color?: Uint8ClampedArray; bumps?: Uint8ClampedArray }
export interface SideSource { side: SideName; turn?: Turn; lens?: number; pixels: Pixels4; mirrored: boolean }

/** The skins of the sculpted and the projected bodies; the others are only there to hide what is behind them. */
export function makeSkins(bodies: readonly SkinBody[], sources: readonly (SideSource | SidePicture)[], most: number): Skin[] {
  const sides = sources.map((source) => ("box" in source ? source : cleanSide(source))).filter((side): side is SidePicture => !!side);
  const made = bodies.map((body) => {
    const field = body.sculpt ? new SculptField(body.sculpt) : null, mesh = body.mesh ?? sculptMesh(body.sculpt!, field!);
    return { body, field, mesh, placed: placedIn(mesh.positions, body.matrix, false), long: spanOf(mesh.positions) * scaleOf(body.matrix) };
  });
  const largest = Math.max(...made.map((item) => item.long), 1e-9), toned = (sculpt?: Sculpt) => !!sculpt && (sculpt.paint.length > 0 || sculpt.forms.some((form) => form.color && form.color !== sculpt.color));
  return made.flatMap(({ body, field, mesh, placed, long }): Skin[] => {
    if (!mesh.indices.length) return [];
    const projected = body.projected && sides.length > 0;
    if (!projected && !body.grain && !toned(body.sculpt)) return body.sculpt ? [{ id: body.id, ...mesh }] : [];
    // The largest body has the whole picture; small ones as much as they need.
    const size = Math.max(256, Math.min(most, 2 ** Math.ceil(Math.log2(most * Math.min(1, (long / largest) * 1.4)))));
    const flat = unwrap(mesh.positions, mesh.normals, mesh.indices, size), near = spanOf(mesh.positions) / 200, tone = (x: number, y: number, z: number): Vec3 => (field ? field.tone(x, y, z, near) : body.tint ?? [0.5, 0.5, 0.5]);
    let color: Uint8ClampedArray;
    if (projected) {
      const inPlace = { ...flat, positions: placedIn(flat.positions, body.matrix, false), normals: placedIn(flat.normals, body.matrix, true) };
      color = projectSides(sides, made.filter((item) => item.mesh.indices.length).map((item) => ({ positions: item.mesh === mesh ? placed : item.placed, indices: item.mesh.indices, covers: item.body.covers, tint: item.body.dye, snug: item.body.snug })), [inPlace], size, () => [0.5, 0.5, 0.5], !!body.sculpt, body.mirrors, body.sculpt ? made.flatMap((item) => (item.body.socket ? [item.body.socket] : [])) : [])[0];
    } else color = paintSkin(flat, size, tone);
    const heights = body.grain ? grainHeights(flat, body.grain, size, body.across) : undefined;
    const bumps = (projected && body.relief > 0) || heights ? { bumps: bumpsOf(color, size, projected ? body.relief : 0, heights, body.grain?.depth) } : {};
    if (heights) toneGrain(color, heights, body.grain!.depth);
    fillGaps(color);
    return [{ id: body.id, positions: flat.positions, normals: flat.normals, indices: flat.indices, uvs: flat.uvs, size, color, ...bumps }];
  });
}
function placedIn(values: Float32Array, m: readonly number[], direction: boolean): Float32Array {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i += 3) {
    const [x, y, z] = [values[i], values[i + 1], values[i + 2]], w = direction ? 0 : 1, p = [0, 1, 2].map((row) => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row] * w), long = direction ? Math.hypot(...p) || 1 : 1;
    out[i] = p[0] / long; out[i + 1] = p[1] / long; out[i + 2] = p[2] / long;
  }
  return out;
}
export function spanOf(positions: ArrayLike<number>): number {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) { low[i % 3] = Math.min(low[i % 3], positions[i]); high[i % 3] = Math.max(high[i % 3], positions[i]); }
  return Math.max(...high.map((value, axis) => value - low[axis]), 1e-9);
}
const scaleOf = (m: readonly number[]) => Math.max(...[0, 4, 8].map((at) => Math.hypot(m[at], m[at + 1], m[at + 2])));

/**
 * A picture of a side ready to be laid on: where the object is in it, found by its edges, and its
 * colours running past them, so that no background ever reaches the skin.
 */
export function cleanSide({ side, turn, lens, pixels, mirrored }: SideSource): SidePicture | null {
  const { width, height } = pixels, count = width * height, data = new Uint8ClampedArray(pixels.data);
  if (mirrored) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let k = 0; k < 4; k++) data[(y * width + x) * 4 + k] = pixels.data[(y * width + width - 1 - x) * 4 + k];
  let inside = subject(data, width, height);
  inside = largest(inside, width, height);
  let left = width, right = -1, top = height, bottom = -1;
  for (let at = 0; at < count; at++) if (inside[at]) { const x = at % width, y = (at - x) / width; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  if (right - left < 8 || bottom - top < 8) return null;
  const mask = inside.slice();
  // Two pixels of the edge hold some background; then colours spread outwards from what is left.
  const reach = Math.max(1, Math.round(Math.max(width, height) / 300));
  for (let turn = 0; turn < reach; turn++) { const before = inside.slice(); for (let at = 0; at < count; at++) if (before[at] && ((at % width && !before[at - 1]) || ((at + 1) % width && !before[at + 1]) || !(before[at - width] ?? 0) || !(before[at + width] ?? 0))) inside[at] = 0; }
  const list: number[] = [];
  for (let at = 0; at < count; at++) if (inside[at]) list.push(at);
  if (!list.length) return null;
  for (let i = 0; i < list.length; i++) {
    const at = list[i], x = at % width;
    data[at * 4 + 3] = 255;
    for (const next of [x ? at - 1 : -1, x + 1 < width ? at + 1 : -1, at - width, at + width]) if (next >= 0 && next < count && !inside[next]) {
      inside[next] = 1; list.push(next);
      for (let k = 0; k < 3; k++) data[next * 4 + k] = data[at * 4 + k];
    }
  }
  return { side, ...(turn ? { turn } : {}), ...(lens ? { lens } : {}), pixels: { width, height, data }, box: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }, mask };
}
/** What is not background: by its transparency if it has any, otherwise by the colour that surrounds it. */
function subject(data: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const count = width * height, inside = new Uint8Array(count).fill(1);
  let clear = 0;
  for (let at = 0; at < count; at++) if (data[at * 4 + 3] < 128) clear++;
  if (clear > count * 0.02) { for (let at = 0; at < count; at++) inside[at] = data[at * 4 + 3] < 128 ? 0 : 1; return inside; }
  const edge: number[] = [];
  for (let x = 0; x < width; x++) edge.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) edge.push(y * width, y * width + width - 1);
  const ground = [0, 1, 2].map((k) => { const values = edge.map((at) => data[at * 4 + k]).sort((a, b) => a - b); return values[values.length >> 1]; });
  const same = (at: number) => Math.abs(data[at * 4] - ground[0]) + Math.abs(data[at * 4 + 1] - ground[1]) + Math.abs(data[at * 4 + 2] - ground[2]) < 36;
  const list = edge.filter((at) => same(at) && inside[at] && !(inside[at] = 0));
  for (let i = 0; i < list.length; i++) { const at = list[i], x = at % width; for (const next of [x ? at - 1 : -1, x + 1 < width ? at + 1 : -1, at - width, at + width]) if (next >= 0 && next < count && inside[next] && same(next)) { inside[next] = 0; list.push(next); } }
  return inside;
}
/** Without specks: only what is joined to the largest piece or is at least a fiftieth of it. */
function largest(inside: Uint8Array, width: number, height: number): Uint8Array {
  const count = width * height, group = new Int32Array(count), sizes = [0], out = new Uint8Array(count);
  for (let first = 0; first < count; first++) if (inside[first] && !group[first]) {
    const id = sizes.length, list = [first]; group[first] = id;
    for (let i = 0; i < list.length; i++) { const at = list[i], x = at % width; for (const next of [x ? at - 1 : -1, x + 1 < width ? at + 1 : -1, at - width, at + width]) if (next >= 0 && next < count && inside[next] && !group[next]) { group[next] = id; list.push(next); } }
    sizes.push(list.length);
  }
  const most = sizes.reduce((a, b) => Math.max(a, b), 0);
  for (let at = 0; at < count; at++) if (group[at] && sizes[group[at]] * 50 >= most) out[at] = 1;
  return out;
}
/** The empty places between patches take the mean tone, so that no dark seam shows from afar or once compressed. */
function fillGaps(data: Uint8ClampedArray): void {
  const sum = [0, 0, 0];
  let count = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]) { for (let k = 0; k < 3; k++) sum[k] += data[at + k]; count++; }
  if (count) for (let at = 0; at < data.length; at += 4) if (!data[at + 3]) data.set([sum[0] / count, sum[1] / count, sum[2] / count, 255], at);
}
/** A map of normals from the fine marks of a picture: darker marks lie deeper. */
export function bumpsOf(color: Uint8ClampedArray, size: number, relief: number, grain?: Float32Array, deep = 1): Uint8ClampedArray {
  const height = new Float32Array(size * size), soft = new Float32Array(size * size), out = new Uint8ClampedArray(size * size * 4);
  for (let at = 0; at < height.length; at++) height[at] = (color[at * 4] * 0.3 + color[at * 4 + 1] * 0.59 + color[at * 4 + 2] * 0.11) / 255;
  // Broad tones are colour, not form: only what differs from around it stands out.
  // The empty places between patches say nothing: counted as dark they would leave a ridge along every seam.
  const reach = 6, row = new Float32Array(size * size), part = new Float32Array(size * size), whole = new Float32Array(size * size), full = new Float32Array(size * size);
  for (let at = 0; at < height.length; at++) { full[at] = color[at * 4 + 3] ? 1 : 0; height[at] *= full[at]; }
  for (const [from, to, step, line] of [[height, row, 1, size], [row, soft, size, 1], [full, part, 1, size], [part, whole, size, 1]] as const) for (let i = 0; i < size; i++) {
    let sum = 0, count = 0;
    const at = (j: number) => i * line + j * step;
    for (let j = 0; j < size + reach; j++) { if (j < size) { sum += from[at(j)]; count++; } if (j - reach * 2 - 1 >= 0) { sum -= from[at(j - reach * 2 - 1)]; count--; } if (j >= reach) to[at(j - reach)] = sum / count; }
  }
  const own = (at: number) => (height[at] - soft[at] / (whole[at] || 1)) * relief * 5 + (grain ? grain[at] * deep * 1.2 : 0), h = (x: number, y: number, middle: number) => { const at = Math.min(size - 1, Math.max(0, y)) * size + Math.min(size - 1, Math.max(0, x)); return full[at] ? own(at) : middle; };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const at = (y * size + x) * 4;
    if (!color[at + 3]) { out.set([128, 128, 255, 255], at); continue; }
    const middle = own(y * size + x), nx = h(x - 1, y, middle) - h(x + 1, y, middle), ny = h(x, y + 1, middle) - h(x, y - 1, middle), long = Math.hypot(nx, ny, 1);
    out.set([128 + (nx / long) * 127, 128 + (ny / long) * 127, 128 + 127 / long, 255], at);
  }
  return out;
}
