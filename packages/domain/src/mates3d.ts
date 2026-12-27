import { flip } from "./pose3d";
import type { Vec3 } from "./scene3d";
import { type Sculpt, SculptField, type SculptForm } from "./sculpt3d";
import { invert4, quatFromDegrees } from "./space3d";
import { across, nearestOn, type Plane } from "./symmetry3d";

/**
 * Which part of a body is the same one on the other side, even when the pose bends both differently
 * (SC-0202): a leg that steps ahead still has the coat of the one that stays behind.
 */
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], NEAR = 0.03;
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: readonly number[]): Vec3 => { const long = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / long, a[1] / long, a[2] / long]; };
const pointsOf = (form: SculptForm): Vec3[] => (form.kind === "limb" ? form.radii.map((_, i) => form.path.slice(i * 3, i * 3 + 3) as Vec3) : [form.at]);
const reachOf = (form: SculptForm): number => (form.kind === "limb" ? Math.max(...form.radii) : Math.max(...(form.kind === "ball" ? form.radii : form.size.map((value) => value / 2))));
/** The place whose X = 0 is the middle of a form: that of its joint or that of the body. */
function middleOf(sculpt: Sculpt, form: SculptForm): number[] {
  const own = form.part === undefined ? -1 : (sculpt.parts ?? []).indexOf(form.part), whole = (sculpt.parts ?? []).indexOf(null);
  return sculpt.planes?.[own >= 0 ? own : whole] ?? IDENTITY;
}
/** The body with every form written once for each side, and each knowing its mate. */
export function mated(sculpt: Sculpt): Sculpt {
  const forms = sculpt.forms.flatMap((form) => (form.mirror ? [{ ...form, mirror: false }, flip(form)] : [form]));
  return { ...sculpt, forms: forms.map((form, k) => {
    const m = middleOf(sculpt, form), n = unit(m), over = pointsOf(form).map((p) => { const far = 2 * dot(n, p.map((value, axis) => value - m[12 + axis])); return p.map((value, axis) => value - far * n[axis]) as Vec3; });
    let mate = k, least = Infinity;
    for (const [other, one] of forms.entries()) {
      if (one.kind !== form.kind || one.op !== form.op || one.part !== form.part || Math.abs(Math.log(reachOf(one) / reachOf(form))) > 0.3) continue;
      const list = pointsOf(one);
      if (list.length !== over.length) continue;
      const far = list.reduce((sum, p, i) => sum + Math.hypot(...p.map((value, axis) => value - over[i][axis])), 0) / list.length;
      if (far < least - 1e-9) { least = far; mate = other; }
    }
    return { ...form, mate };
  }) };
}
type Frame = { at: Vec3; axes: [Vec3, Vec3, Vec3]; sizes: Vec3 };
/** Where a point lies along a limb, as the piece of it and the part of that piece. */
function alongOf(form: Extract<SculptForm, { kind: "limb" }>, p: Vec3): [number, number] {
  let best: [number, number] = [0, 0], least = Infinity;
  for (let i = 0; i + 1 < form.radii.length; i++) {
    const a = form.path.slice(i * 3, i * 3 + 3), by = [0, 1, 2].map((axis) => form.path[i * 3 + 3 + axis] - a[axis]), t = Math.max(0, Math.min(1, dot(by, p.map((value, axis) => value - a[axis])) / Math.max(1e-12, dot(by, by)))), far = Math.hypot(...p.map((value, axis) => value - a[axis] - by[axis] * t));
    if (far < least) { least = far; best = [i, t]; }
  }
  return best;
}
/** The axes of a form at one place of it: the second of them goes across the middle of the body. */
function frameOf(form: SculptForm, n: Vec3, [i, t]: [number, number]): Frame {
  if (form.kind === "limb") {
    const next = Math.min(i + 1, form.radii.length - 1), a = form.path.slice(i * 3, i * 3 + 3), b = form.path.slice(next * 3, next * 3 + 3), way = unit(b.map((value, axis) => value - a[axis])), slant = dot(n, way), flat = Math.abs(slant) < 0.95 ? n : ([0, 1, 0] as Vec3);
    const side = unit(flat.map((value, axis) => value - dot(flat, way) * way[axis])), wide = form.radii[i] + (form.radii[next] - form.radii[i]) * t;
    return { at: a.map((value, axis) => value + (b[axis] - value) * t) as Vec3, axes: [way, side, cross(way, side)], sizes: [wide, wide, wide] };
  }
  const [x, y, z, w] = quatFromDegrees(form.rotation), axes: [Vec3, Vec3, Vec3] = [[1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)], [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)], [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]];
  // The second axis is the one mirrored, so that of X comes there.
  const sizes = form.kind === "ball" ? form.radii : form.size;
  return { at: form.at, axes: [axes[1], axes[0], axes[2]], sizes: [sizes[1], sizes[0], sizes[2]] };
}
/** For each point of a skin, in the axes of the object, where its mate lies and how it faces, and how surely there is one. */
export interface Mates { over: Float32Array; alike: Float32Array }
export function matesOn(sculpt: Sculpt, matrix: number[], skin: { positions: Float32Array; normals: Float32Array; indices: Uint32Array }, wanted: (i: number) => boolean, planes: ReadonlyMap<number, Plane> = new Map()): Mates | null {
  const back = invert4(matrix), count = skin.positions.length / 3;
  if (!back || !sculpt.forms.some(({ mate }) => mate !== undefined) || !count) return null;
  const point = (m: number[], p: ArrayLike<number>, w: number): Vec3 => [0, 1, 2].map((row) => m[row] * p[0] + m[4 + row] * p[1] + m[8 + row] * p[2] + m[12 + row] * w) as Vec3;
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < skin.positions.length; i++) { low[i % 3] = Math.min(low[i % 3], skin.positions[i]); high[i % 3] = Math.max(high[i % 3], skin.positions[i]); }
  const size = Math.max(...high.map((value, axis) => value - low[axis])), scale = Math.hypot(matrix[0], matrix[1], matrix[2]) || 1, field = new SculptField(sculpt), nearest = nearestOn(skin.positions, skin.indices, size * 0.02), number = new Map(sculpt.forms.map((form, k) => [form, k])), middles = sculpt.forms.map((form) => unit(middleOf(sculpt, form)));
  const over = new Float32Array(count * 6), found = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    if (!wanted(i)) continue;
    const p = point(back, skin.positions.subarray(i * 3, i * 3 + 3), 1), form = field.owner(...p, (size * 0.05) / scale), k = form && number.get(form);
    if (!form || k === undefined) continue;
    const mate = sculpt.forms[form.mate ?? k], place: [number, number] = form.kind === "limb" ? alongOf(form, p) : [0, 0], a = frameOf(form, middles[k], place), b = frameOf(mate, middles[k], place), off = p.map((value, axis) => value - a.at[axis]), n = unit(point(back, skin.normals.subarray(i * 3, i * 3 + 3), 0));
    const spot = [...b.at] as Vec3, way: Vec3 = [0, 0, 0];
    for (let axis = 0; axis < 3; axis++) { const sign = axis === 1 ? -1 : 1, by = sign * dot(off, a.axes[axis]) * (b.sizes[axis] / a.sizes[axis]), to = sign * dot(n, a.axes[axis]); for (let c = 0; c < 3; c++) { spot[c] += b.axes[axis][c] * by; way[c] += b.axes[axis][c] * to; } }
    // The pictures moved the skin, and the middle of a trunk or a head with it.
    const plane = form.twin === undefined ? undefined : planes.get(form.twin), here = skin.positions.subarray(i * 3, i * 3 + 3), facing0 = skin.normals.subarray(i * 3, i * 3 + 3);
    const at = nearest(plane ? across(plane, [here[0], here[1], here[2]]) : point(matrix, spot, 1)), faced = plane ? across(plane, [facing0[0], facing0[1], facing0[2]], true) : unit(point(matrix, way, 0));
    if (!at || at.far > size * NEAR) continue;
    const there = [0, 1, 2].map((axis) => at.corners.reduce((sum, corner, c) => sum + skin.positions[corner * 3 + axis] * at.shares[c], 0)), facing = unit([0, 1, 2].map((axis) => at.corners.reduce((sum, corner, c) => sum + skin.normals[corner * 3 + axis] * at.shares[c], 0)));
    if (dot(faced, facing) < 0.3) continue;
    over.set(there, i * 6); over.set(facing, i * 6 + 3); found[i] = 1;
  }
  // Its edge ends little by little: beside what has no mate there is less of one.
  let alike = found.slice();
  const sum = new Float32Array(count), many = new Uint16Array(count);
  for (let turn = 0; turn < 16; turn++) {
    sum.fill(0); many.fill(0);
    for (let i = 0; i < skin.indices.length; i++) { const a = skin.indices[i], b = skin.indices[i - (i % 3) + ((i + 1) % 3)]; sum[a] += alike[b]; sum[b] += alike[a]; many[a]++; many[b]++; }
    alike = alike.map((value, i) => (found[i] && many[i] ? Math.min(value, sum[i] / many[i]) : 0));
  }
  return { over, alike };
}
/** Toes go with their foot and a foot with the end of its leg: for each small form that sits on a larger one, where that one is held. */
export interface Holder { at: Vec3; reach: number; /** The limb and which of its points. */ limb: SculptForm; index: number }
export function held(forms: readonly SculptForm[]): Map<SculptForm, Holder> {
  const out = new Map<SculptForm, Holder>(), over = new Map<SculptForm, SculptForm>(), sizeOf = (form: SculptForm) => (form.kind === "limb" ? 0 : Math.max(...(form.kind === "ball" ? form.radii : form.size.map((value) => value / 2)))), ends = forms.flatMap((form) => (form.kind === "limb" && form.op === "add" ? [0, form.radii.length - 1].map((i) => ({ form, index: i, at: form.path.slice(i * 3, i * 3 + 3) as Vec3, reach: form.radii[i] })) : []));
  const far = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  for (const form of forms) if (form.kind !== "limb" && form.part === undefined) {
    const own = sizeOf(form), larger = forms.filter((one) => one !== form && one.kind !== "limb" && one.op === "add" && one.part === undefined && sizeOf(one) > own * 1.5 && far((one as { at: Vec3 }).at, form.at) < sizeOf(one) + own).sort((a, b) => far((a as { at: Vec3 }).at, form.at) - far((b as { at: Vec3 }).at, form.at))[0];
    const end = ends.filter(({ form: limb, at, reach }) => limb.part === undefined && reach < own * 2.5 && far(at, form.at) < reach + own).sort((a, b) => far(a.at, form.at) - far(b.at, form.at))[0];
    if (end) out.set(form, { at: end.at, reach: end.reach, limb: end.form, index: end.index }); else if (larger) over.set(form, larger);
  }
  for (const [form, larger] of over) { const own = out.get(larger); if (own) out.set(form, own); }
  return out;
}
/** How far each point of a form may leave the middle or its mate: 0 for a trunk or a head, up to 1 at the end of a leg or a tail that the pose moves. */
export interface Evenness { share: number[][]; group: number[] }
const AMID = 0.03;
/** Legs step ahead and behind; to the sides both open much alike. */
const ASIDE = 0.3;
const spanOf = (sculpt: Sculpt): number => { const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]; for (const form of sculpt.forms) for (const p of pointsOf(form)) for (let axis = 0; axis < 3; axis++) { low[axis] = Math.min(low[axis], p[axis]); high[axis] = Math.max(high[axis], p[axis]); } return Math.max(1e-9, ...high.map((value, axis) => value - low[axis])); };
const overOf = (m: number[], p: Vec3): Vec3 => { const n = unit(m), far = 2 * dot(n, p.map((value, axis) => value - m[12 + axis])); return p.map((value, axis) => value - far * n[axis]) as Vec3; };
/**
 * What a described body has the same on both sides. A picture taken from an angle moves each side by
 * itself, and would leave a head and a trunk askew: only what the pose bends may differ.
 */
export function evenness(given: Sculpt): { sculpt: Sculpt; even: Evenness } {
  const planes = [...(given.planes ?? [])], parts: (number | null)[] = [...(given.parts ?? planes.map(() => null))], forms = given.forms;
  if (!parts.includes(null)) { planes.push([...IDENTITY]); parts.push(null); }
  const groupOf = (form: SculptForm) => (form.part === undefined ? parts.indexOf(null) : parts.indexOf(form.part)), size = spanOf(given), apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const share = forms.map((form, k): number[] => {
    const group = groupOf(form), list = pointsOf(form), mate = form.mate === undefined ? undefined : forms[form.mate];
    if (group < 0 || !mate) return list.map(() => 1);
    const others = pointsOf(mate), off = list.map((p, i) => apart(p, overOf(planes[group], others[i])));
    // Part of a head: alike as it was said, or something of one side only.
    if (form.part !== undefined || form.kind !== "limb") return list.map(() => (Math.max(...off) < size * AMID ? 0 : 1));
    if (form.mate === k) { let away = 0; return off.map((far) => (away = Math.max(away, far > size * AMID ? 1 : 0))); }
    // A leg starts alike and ends where it steps.
    return off[0] < size * AMID * 2 ? list.map((_, i) => Math.min(1, (2 * i) / Math.max(1, list.length - 1))) : list.map(() => 1);
  });
  // What sits at the end of a leg goes with that end.
  for (const [k, form] of forms.entries()) if (form.part === undefined && form.kind !== "limb" && !share[k][0]) for (const [other, limb] of forms.entries()) if (limb.kind === "limb" && limb.part === undefined && limb.mate !== other) pointsOf(limb).forEach((p, i) => { if (apart(p, form.at) < limb.radii[i] + reachOf(form)) share[k][0] = Math.max(share[k][0], share[other][i]); });
  // What a limb holds has no side of its own: it follows it.
  const holders = held(forms), group = forms.map((form, k) => (holders.has(form) ? -1 : form.part === undefined && form.kind === "limb" && form.mate !== undefined && form.mate !== k && share[k][0] < 0.5 || share[k].some((value) => value < 0.5) ? groupOf(form) : -1));
  return { sculpt: { ...given, planes, parts, forms: forms.map((form, k) => (group[k] >= 0 && share[k].every((value) => value < 0.01) ? { ...form, twin: group[k] } : form)) }, even: { share, group } };
}
/** The body with both its sides alike again wherever the pose does not part them, around a middle found anew. */
export function levelled(sculpt: Sculpt, { share, group }: Evenness, skip: (p: Vec3, form: SculptForm) => boolean = () => false): Sculpt {
  const planes = (sculpt.planes ?? []).map((m, index) => {
    const old = unit(m), way: Vec3 = [0, 0, 0], middle: Vec3 = [0, 0, 0], line: { p: Vec3; much: number }[] = [];
    let all = 0;
    for (const [k, form] of sculpt.forms.entries()) if (group[k] === index && form.mate !== undefined) {
      const others = pointsOf(sculpt.forms[form.mate]);
      pointsOf(form).forEach((p, i) => {
        const much = (1 - share[k][i]) * reachOf(form) ** 2;
        if (!much || skip(p, form)) return;
        const by = p.map((value, axis) => value - others[i][axis]), sign = Math.sign(dot(by, old));
        for (let axis = 0; axis < 3; axis++) { way[axis] += by[axis] * sign * much; middle[axis] += ((p[axis] + others[i][axis]) / 2) * much; }
        if (form.mate === k) line.push({ p, much });
        all += much;
      });
    }
    if (!all) return m;
    for (let axis = 0; axis < 3; axis++) middle[axis] /= all;
    // The line of a trunk says best where its middle goes.
    const ends = line.reduce((best, a) => { for (const b of line) { const far = Math.hypot(...a.p.map((value, axis) => value - b.p[axis])); if (far > best.far) best = { far, way: a.p.map((value, axis) => value - b.p[axis]) }; } return best; }, { far: 0, way: [0, 0, 0] });
    let n = Math.hypot(...way) > 1e-9 ? unit(way) : old;
    if (ends.far > spanOf(sculpt) * 0.25) { const along = unit(ends.way), slant = dot(n, along); n = unit(n.map((value, axis) => value - slant * along[axis])); }
    const up = Math.abs(n[1]) < 0.9 ? ([0, 1, 0] as Vec3) : ([0, 0, 1] as Vec3), z = unit(cross(n, up)), y = cross(z, n);
    return [...n, 0, ...y, 0, ...z, 0, ...middle, 1];
  });
  const holders = held(sculpt.forms), forms = sculpt.forms.map((form, k): SculptForm => {
    if (group[k] < 0 || form.mate === undefined) return form;
    const m = planes[group[k]], mate = sculpt.forms[form.mate], others = pointsOf(mate), at = pointsOf(form).map((p, i) => { if (skip(p, form)) return p; const over = overOf(m, others[i]), much = (1 - share[k][i]) / 2, by = over.map((value, axis) => value - p[axis]), n = unit(m), out = dot(by, n), aside = form.mate === k ? much : (1 - share[k][i] * ASIDE) / 2; return p.map((value, axis) => value + (by[axis] - out * n[axis]) * much + out * n[axis] * aside) as Vec3; });
    const half = (a: number, b: number) => (a + b) / 2;
    if (form.kind === "limb" && mate.kind === "limb") return { ...form, path: at.flat(), radii: form.radii.map((value, i) => half(value, mate.radii[i])) };
    if (form.kind === "ball" && mate.kind === "ball") return { ...form, at: at[0], radii: form.radii.map((value, i) => half(value, mate.radii[i])) as Vec3 };
    if (form.kind === "box" && mate.kind === "box") return { ...form, at: at[0], size: form.size.map((value, i) => half(value, mate.size[i])) as Vec3 };
    return form;
  });
  return { ...sculpt, planes, forms: forms.map((form, k) => {
    const holder = holders.get(sculpt.forms[k]);
    if (!holder || form.kind === "limb") return form;
    const now = pointsOf(forms[sculpt.forms.indexOf(holder.limb)])[holder.index];
    return { ...form, at: form.at.map((value, axis) => value + now[axis] - holder.at[axis]) as Vec3 };
  }) };
}
