import { type FitBody, fitToSides, meet, spotsOn, trueView } from "./fit3d";
import { type SidePicture, type Sight, isView, sightOf } from "./project3d";
import { flip } from "./pose3d";
import type { Vec3 } from "./scene3d";
import { type Sculpt, SculptField, type SculptForm, type SculptPaint, sculptMesh, shade } from "./sculpt3d";
import { decompose4, degreesFromQuat, invert4, multiply4, quatFromDegrees } from "./space3d";
import { type Evenness, evenness, held, levelled, mated } from "./mates3d";
import { across, type Plane } from "./symmetry3d";

/**
 * Whoever describes a body errs by some centimetres. Pulling the skin to the pictures over such a
 * distance crushes legs and tears faces, so first the forms the body is made of go where the
 * pictures show them (SC-0201): all together, then each with what is around it. They keep their
 * thickness, and the skin is made again over them. Only what is left is asked of the skin.
 */
export interface FormBody { sculpt?: Sculpt; mesh?: { positions: Float32Array; indices: Uint32Array }; matrix: number[]; way: FitBody["way"] }
/** A point of the object and where the pictures show it: from 0 to 1 across and down the whole of a side. */
export interface Sighting { point: Float32Array; seen: { side: SidePicture; at: [number, number] }[] }
type Step = (p: Vec3, reach: number) => Vec3;
const COARSE = 48, LOCAL = 0.09, FAR = 0.12, FLOOR = 0.03;
/** A body this small beside the largest goes along whole: a nose is not fitted by itself. */
const SMALL = 0.35;
/** Less than this, as a part of the size, is not worth another turn. */
const STILL = 0.004;

/** Moves the forms of the bodies, the points that go along and the meshes, and finds the camera of each view. */
export function settleForms(bodies: FormBody[], sides: SidePicture[], points: Float32Array[], sightings: Sighting[]): void {
  const soft = bodies.filter((body) => body.way === "soft" && body.sculpt);
  if (!soft.length || !sides.length) return;
  const evens = new Map<FormBody, Evenness>();
  for (const body of soft) { const { sculpt, even } = evenness(body.sculpt!.forms.some(({ mate }) => mate !== undefined) ? body.sculpt! : mated(body.sculpt!)); body.sculpt = sculpt; evens.set(body, even); }
  const make = (): FitBody[] => bodies.map((body) => {
    const mesh = body.sculpt ? sculptMesh({ ...body.sculpt, detail: Math.min(COARSE, body.sculpt.detail) }) : { ...body.mesh!, normals: new Float32Array(body.mesh!.positions.length) }, positions = through(body.matrix, mesh.positions), normals = mesh.normals.slice();
    shade(positions, mesh.indices, normals);
    return { positions, normals, indices: mesh.indices, way: body.way };
  });
  // Always from the camera that was said, or a little each time would take it anywhere.
  const said = sides.map(({ turn, lens }) => ({ turn, lens })), look = (made: FitBody[]) => { for (const [k, side] of sides.entries()) if (isView(side.side)) Object.assign(side, trueView({ ...side, ...said[k] }, made, (from) => astray(from, sightings.flatMap(({ point, seen }) => seen.filter((one) => one.side === side).map(({ at }) => ({ point, at })))))); };
  const sizeOf = (made: FitBody[]) => { const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]; for (const { positions: p, way } of made) if (way === "soft") for (let i = 0; i < p.length; i++) { low[i % 3] = Math.min(low[i % 3], p[i]); high[i % 3] = Math.max(high[i % 3], p[i]); } return Math.max(...high.map((value, axis) => value - low[axis]), 1e-9); };
  const seen = (made: FitBody[]) => {
    const spots = spotsOn(made.filter(({ indices }) => indices.length)), sights = new Map(sides.map((side) => [side, sightOf(side)])), frames = new Map(sides.map((side) => {
      const sight = sights.get(side)!, view = [0, 0, 0, 1];
      return [side, frameOf(sightings.flatMap(({ point, seen }) => seen.filter((one) => one.side === side).flatMap(({ at }) => { const spot = spots(side, ...at); if (!spot) return []; sight.see(point[0], point[1], point[2], view); return [{ spot, view: [view[0], view[1]] as [number, number] }]; })))] as const;
    }));
    return sightings.map(({ point, seen }) => ({ from: [point[0], point[1], point[2]] as Vec3, seen: seen.flatMap(({ side, at }) => { const spot = spots(side, ...at), frame = frames.get(side)!; return spot ? [{ sight: sights.get(side)!, spot: [spot[0] * frame[0] + frame[1], spot[1] * frame[0] + frame[2]] as [number, number] }] : []; }) })).filter(({ seen }) => seen.length);
  };
  let made = make(), farthest = 0, floor = -Infinity;
  for (let turn = 0; turn < 5; turn++) {
    const size = sizeOf(made), found = seen(made);
    if (found.length >= 4) { const { step, grow } = together(found, size); moveAll(step, () => grow, false); along(step); }
    if (turn === 1 || turn === 4) look(made);
  }
  if (sightings.length < 4) look(made); else made = make();
  // What stands on the floor stays on it: that says, better than any outline, how high and how near the camera is.
  floor = Math.min(...sightings.map(({ point }) => point[1]));
  // Once a turn moves nothing worth a new skin, all is where it belongs.
  for (let turn = 0; turn < 4; turn++) {
    farthest = 0;
    const size = toMarks();
    // The outline says the rest, but for a joint with points enough of its own: how far each part of the skin would go says where the form under it belongs, and how thick it is.
    const start = made.map(({ positions }) => positions.slice()), normals = made.map(({ normals }) => normals.slice());
    fitToSides(made, sides, [], 0.07);
    // The body as a whole stays: a picture is laid on the body, so together they would wander away.
    stay(made, start);
    const cells = new Cells(made.flatMap(({ way }, k) => (way === "soft" ? [{ from: start[k], to: made[k].positions, normals: normals[k] }] : [])), size * 0.05);
    moveAll((p, reach) => grounded(p, reach, size, cells.step(p, Math.max(reach * 1.7, size * 0.08))), (p, reach) => (reach < size * 0.03 ? 1 : cells.grow(p, reach)), true, seen(made).map(({ from }) => ({ from, by: [0, 0, 0] as Vec3 })));
    made = make();
    if (turn === 1) look(made);
    if (farthest < size * STILL) break;
  }
  // A point seen is surer than an outline, which another part may make: it has the last word.
  for (let turn = 0; turn < 3; turn++) toMarks();

  /** Moves the forms to where the pictures show the points near them. */
  function toMarks(): number {
    const size = sizeOf(made), found = seen(made).map(({ from, seen }) => { const to = meet(from, seen), by = to.map((value, axis) => value - from[axis]) as Vec3, cut = Math.min(1, (size * FAR) / Math.max(1e-12, Math.hypot(...by))); return { from, by: by.map((value, axis) => value * cut * (axis === 1 && from[1] < floor + size * FLOOR ? 0.1 : 1)) as Vec3 }; });
    if (found.length) { const step: Step = (p) => blended(found, p, size * LOCAL); along(moveAll(step, () => 1, true, found)); for (const { positions, indices, normals, way } of made) if (way === "soft") shade(positions, indices, normals); }
    return size;
  }
  /** What stands on the floor goes no deeper and no higher than it. */
  function grounded(p: Vec3, reach: number, size: number, by: Vec3): Vec3 { return p[1] - reach < floor + size * FLOOR ? [by[0], by[1] * 0.1, by[2]] : by; }
  /** The skin as it is follows a step without being made again, which is near enough between two that are. */
  function along(step: Step): void {
    for (const { positions: p, way } of made) if (way !== "still") for (let i = 0; i < p.length; i += 3) { const by = step([p[i], p[i + 1], p[i + 2]], 0); for (let axis = 0; axis < 3; axis++) p[i + axis] += by[axis]; }
  }
  function moveAll(all: Step, grow: (p: Vec3, reach: number) => number | Vec3, whole = true, found: { from: Vec3; by: Vec3 }[] = []): Step {
    // The parts of a head keep together, with the eyes and the nose on it: only the way of all of them is taken.
    const largest = Math.max(...made.map(({ positions }) => spanOf(positions))), large = bodies.map((body, k) => (body.sculpt && spanOf(made[k].positions) > SMALL * largest ? body : null));
    const fields = large.map((body) => (body && whole && body.sculpt!.forms.some(({ part }) => part !== undefined) ? { field: new SculptField(body.sculpt!), back: invert4(body.matrix)! } : null));
    const rests = large.map((body) => { if (!body || !whole) return null; const map = held(body.sculpt!.forms); return map.size ? { held: map, field: new SculptField(body.sculpt!), back: invert4(body.matrix)! } : null; });
    const partAt = (k: number, p: Vec3) => fields[k]?.field.owner(...([...through(fields[k].back, p)] as Vec3), 0.06 * largest)?.part;
    const groups = large.map((body, k) => (body && fields[k] ? jointsOf(body.sculpt!, body.matrix, all, found.map((item) => ({ ...item, part: partAt(k, item.from) }))) : []));
    const step: Step = (p, reach) => {
      for (const [k, one] of rests.entries()) if (one) { const p0 = [...through(one.back, p)] as Vec3, form = one.field.owner(...p0, 0.04 * largest), holder = form && one.held.get(form); if (holder && form.op === "add") return all([...through(bodies[k].matrix, holder.at)] as Vec3, holder.reach); }
      for (const k of fields.keys()) { const part = partAt(k, p), group = part === undefined ? undefined : groups[k][part]; if (group) return group.step(p, reach); }
      return all(p, reach);
    };
    for (const [k, body] of bodies.entries()) if (body.way !== "still") {
      if (body.sculpt && large[k]) body.sculpt = moved(body.sculpt, body.matrix, (p, reach) => { const by = all(p, reach); farthest = Math.max(farthest, Math.hypot(...by)); return by; }, grow, groups[k]);
      const even = large[k] && evens.get(body);
      // The end of a neck stays in its head, wherever that looks.
      if (even) body.sculpt = levelled(body.sculpt!, even, (p, form) => form.part === undefined && groups[k].some((joint) => joint?.holds(p)));
      if (body.sculpt && large[k]) continue;
      if (body.sculpt) shift(body, step([body.matrix[12], body.matrix[13], body.matrix[14]], 0));
      else { const p = through(body.matrix, body.mesh!.positions), middle: Vec3 = [0, 0, 0]; for (let i = 0; i < p.length; i++) middle[i % 3] += (p[i] * 3) / p.length; shift(body, step(middle, 0)); }
    }
    for (const p of new Set([...points, ...sightings.map(({ point }) => point)])) for (let i = 0; i < p.length; i += 3) { const by = step([p[i], p[i + 1], p[i + 2]], 0); for (let axis = 0; axis < 3; axis++) p[i + axis] += by[axis]; }
    return step;
  }
}

const shift = (body: FormBody, by: Vec3) => { body.matrix = body.matrix.map((value, k) => (k > 11 && k < 15 ? value + by[k - 12] : value)); };
function spanOf(p: Float32Array): number {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) { low[i % 3] = Math.min(low[i % 3], p[i]); high[i % 3] = Math.max(high[i % 3], p[i]); }
  return p.length ? Math.max(...high.map((value, axis) => value - low[axis])) : 0;
}
/** How a joint goes: a shift, a small turn and a change of size of all that hangs from it. */
interface Whole { step: Step; size: number; turn: Vec3; /** Whether a point, in the axes of the body, is inside it: the end of a neck goes with its head. */ holds(p: readonly number[]): boolean }
/** For each joint, the way nearest to what the points seen on it ask for or, with fewer than three, its forms. */
function jointsOf(sculpt: Sculpt, matrix: number[], step: Step, found: { from: Vec3; by: Vec3; part: number | undefined }[]): Whole[] {
  const out: Whole[] = [], scale = Math.hypot(matrix[0], matrix[1], matrix[2]);
  for (const part of new Set(sculpt.forms.flatMap((form) => (form.part === undefined ? [] : [form.part])))) {
    const list = sculpt.forms.filter((form) => form.part === part && form.op === "add").flatMap((form): { p: Vec3; reach: number }[] => (form.kind === "limb" ? form.radii.map((reach, i) => ({ p: form.path.slice(i * 3, i * 3 + 3) as Vec3, reach })) : [{ p: form.at, reach: Math.max(...(form.kind === "ball" ? form.radii : form.size.map((value) => value / 2))) }]));
    if (!list.length) continue;
    const own = found.filter((item) => item.part === part), forms = list.map(({ p, reach }) => { const at = [...through(matrix, p)] as Vec3; return { at, by: step(at, reach * scale), share: reach * reach }; }), points = own.length > 2 ? own.map(({ from, by }) => ({ at: from, by, share: 1 })) : forms;
    const all = points.reduce((sum, { share }) => sum + share, 0), middle = [0, 1, 2].map((axis) => points.reduce((sum, { at, share }) => sum + at[axis] * share, 0) / all), go = [0, 1, 2].map((axis) => points.reduce((sum, { by, share }) => sum + by[axis] * share, 0) / all);
    // How wide the joint is holds the turn and the size where its points lie close together.
    const wide = forms.reduce((sum, { at }) => sum + Math.hypot(...at.map((value, axis) => value - middle[axis])) ** 2, 0) / forms.length, m = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? wide * all * 0.1 : 0))), r = [0, 0, 0];
    let spread = wide * all * 0.1, grown = 0;
    for (const { at, by, share } of points) {
      const o = at.map((value, axis) => value - middle[axis]), d = by.map((value, axis) => value - go[axis]), square = o[0] ** 2 + o[1] ** 2 + o[2] ** 2, cross = [o[1] * d[2] - o[2] * d[1], o[2] * d[0] - o[0] * d[2], o[0] * d[1] - o[1] * d[0]];
      spread += share * square;
      for (let i = 0; i < 3; i++) { grown += share * o[i] * d[i]; r[i] += share * cross[i]; for (let j = 0; j < 3; j++) m[i][j] += share * ((i === j ? square : 0) - o[i] * o[j]); }
    }
    const size = Math.max(-0.1, Math.min(0.1, grown / spread)), turned = solve(m, r), cut = Math.min(1, 0.2 / Math.max(1e-9, Math.hypot(...turned))), turn = turned.map((value) => value * cut) as Vec3, q = quatOf(turn);
    const inside = new SculptField({ ...sculpt, forms: sculpt.forms.filter((form) => form.part === part && form.op === "add") });
    out[part] = { size: 1 + size, turn, holds: ([x, y, z]) => inside.distance(x, y, z) < 0, step: (p) => { const to = rotated(q, p.map((value, axis) => (value - middle[axis]) * (1 + size)) as Vec3); return p.map((value, axis) => middle[axis] + go[axis] + to[axis] - value) as Vec3; } };
  }
  return out;
}
type Quat = [number, number, number, number];
function quatOf(turn: Vec3): Quat { const angle = Math.hypot(...turn), by = angle > 1e-9 ? Math.sin(angle / 2) / angle : 0.5; return [turn[0] * by, turn[1] * by, turn[2] * by, Math.cos(angle / 2)]; }
const joined = ([a, b, c, d]: Quat, [x, y, z, w]: Quat): Quat => [d * x + a * w + b * z - c * y, d * y - a * z + b * w + c * x, d * z + a * y - b * x + c * w, d * w - a * x - b * y - c * z];
const rotated = (q: Quat, [x, y, z]: Vec3): Vec3 => { const [a, b, c] = joined(joined(q, [x, y, z, 0]), [-q[0], -q[1], -q[2], q[3]]); return [a, b, c]; };
/**
 * A picture is laid on the box around the body, which a tail or an ear out of its place moves.
 * With points enough seen in it, they say better how large it is and where it lies.
 */
function frameOf(list: { spot: readonly [number, number]; view: [number, number] }[]): [number, number, number] {
  let out: [number, number, number] = [1, 0, 0];
  if (list.length < 4) return out;
  const reach = Math.max(1e-9, ...list.map(({ view }) => Math.hypot(view[0] - list[0].view[0], view[1] - list[0].view[1])));
  for (let turn = 0; turn < 5; turn++) {
    const parts = list.map(({ spot, view }) => ({ spot, view, share: 1 / (1 + (Math.hypot(spot[0] * out[0] + out[1] - view[0], spot[1] * out[0] + out[2] - view[1]) / (reach * 0.05)) ** 2) })), all = parts.reduce((sum, { share }) => sum + share, 0);
    const mean = (get: (one: (typeof parts)[number]) => number) => parts.reduce((sum, one) => sum + get(one) * one.share, 0) / all, from = [0, 1].map((k) => mean(({ spot }) => spot[k])), to = [0, 1].map((k) => mean(({ view }) => view[k]));
    const size = Math.max(0.8, Math.min(1.25, mean(({ spot, view }) => (spot[0] - from[0]) * (view[0] - to[0]) + (spot[1] - from[1]) * (view[1] - to[1])) / Math.max(1e-12, mean(({ spot }) => (spot[0] - from[0]) ** 2 + (spot[1] - from[1]) ** 2))));
    out = [size, to[0] - from[0] * size, to[1] - from[1] * size];
  }
  return out;
}
/** How far the points are from where a picture shows them, as a part of its size, whatever its size and its place. */
function astray(side: SidePicture, list: { point: Float32Array; at: [number, number] }[]): number {
  if (list.length < 5) return 0;
  const sight = sightOf(side), view = [0, 0, 0, 1], count = list.length, both = list.map(({ point, at }) => { sight.see(point[0], point[1], point[2], view); return [at[0] * side.box.width, -at[1] * side.box.height, view[0], view[1]]; }), mean = [0, 1, 2, 3].map((k) => both.reduce((sum, one) => sum + one[k], 0) / count);
  let shared = 0, square = 1e-12, wide = 1e-12;
  for (const one of both) for (const k of [0, 1]) { const a = one[k] - mean[k], b = one[k + 2] - mean[k + 2]; shared += a * b; square += a * a; wide += b * b; }
  const size = shared / square;
  return both.reduce((sum, one) => sum + Math.hypot(...[0, 1].map((k) => (one[k] - mean[k]) * size - (one[k + 2] - mean[k + 2]))), 0) / count / (2 * Math.sqrt(wide / count));
}
/** Takes away from what a fit did to the bodies the shift and the change of size of all of them. */
function stay(made: readonly FitBody[], start: readonly Float32Array[]): void {
  const soft = made.flatMap(({ way, positions }, k) => (way === "soft" ? [{ from: start[k], to: positions }] : [])), count = soft.reduce((sum, { from }) => sum + from.length / 3, 0) || 1, was = [0, 0, 0], is = [0, 0, 0];
  for (const { from, to } of soft) for (let i = 0; i < from.length; i++) { was[i % 3] += from[i] / count; is[i % 3] += to[i] / count; }
  let both = 0, square = 1e-12;
  for (const { from, to } of soft) for (let i = 0; i < from.length; i++) { const a = from[i] - was[i % 3]; both += a * (to[i] - is[i % 3]); square += a * a; }
  const size = both / square;
  for (const { from, to } of soft) for (let i = 0; i < from.length; i++) to[i] -= is[i % 3] - was[i % 3] + (from[i] - was[i % 3]) * (size - 1);
}
/** The one stretch and shift that takes the points nearest to where they are seen; what no picture shows stays. */
function together(found: { from: Vec3; seen: { sight: Sight; spot: readonly [number, number] }[] }[], size: number): { step: Step; grow: Vec3 } {
  const middle = [0, 1, 2].map((axis) => found.reduce((sum, { from }) => sum + from[axis], 0) / found.length), m = Array.from({ length: 12 }, () => new Array<number>(12).fill(0)), r = new Array<number>(12).fill(0), view = [0, 0, 0, 1];
  for (const { from, seen } of found) for (const { sight, spot } of seen) {
    sight.see(...from, view);
    for (const [k, axis] of [sight.right, sight.up].entries()) {
      const way = sight.toward(...from), lean = axis.reduce((sum, value, n) => sum + value * way[n], 0) / Math.max(0.2, sight.from.reduce((sum, value, n) => sum + value * way[n], 0));
      const off = (spot[k] - view[k]) / view[3] / size, trust = 1 / (1 + (off / 0.06) ** 2), row = axis.flatMap((value, n) => { const own = value - lean * sight.from[n]; return [...from.map((at, j) => (own * (at - middle[j])) / size), own]; });
      for (let i = 0; i < 12; i++) { r[i] += trust * row[i] * off; for (let j = 0; j < 12; j++) m[i][j] += trust * row[i] * row[j]; }
    }
  }
  // A body is more often too wide than askew.
  for (let i = 0; i < 12; i++) m[i][i] += found.length * (i % 4 === 3 ? 0.002 : i % 5 === 0 ? 0.004 : i === 4 || i === 6 ? 1 : 0.04);
  const s = solve(m, r).map((value, i) => (i % 4 === 3 ? value : Math.max(-0.25, Math.min(0.25, value))));
  return { step: (p) => [0, 1, 2].map((axis) => s[axis * 4] * (p[0] - middle[0]) + s[axis * 4 + 1] * (p[1] - middle[1]) + s[axis * 4 + 2] * (p[2] - middle[2]) + s[axis * 4 + 3] * size) as Vec3, grow: [1 + s[0], 1 + s[5], 1 + s[10]] };
}
function solve(m: number[][], r: number[]): number[] {
  const a = m.map((row, i) => [...row, r[i]]), n = r.length;
  for (let i = 0; i < n; i++) {
    let top = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(a[k][i]) > Math.abs(a[top][i])) top = k;
    [a[i], a[top]] = [a[top], a[i]];
    if (Math.abs(a[i][i]) < 1e-14) return new Array<number>(n).fill(0);
    for (let k = 0; k < n; k++) if (k !== i) { const by = a[k][i] / a[i][i]; for (let j = i; j <= n; j++) a[k][j] -= by * a[i][j]; }
  }
  return a.map((row, i) => row[n] / row[i]);
}
function blended(found: { from: Vec3; by: Vec3 }[], p: Vec3, wide: number): Vec3 {
  const out: Vec3 = [0, 0, 0];
  let all = 0.3;
  for (const { from, by } of found) { const share = Math.exp(-((p[0] - from[0]) ** 2 + (p[1] - from[1]) ** 2 + (p[2] - from[2]) ** 2) / (2 * wide * wide)); all += share; for (let axis = 0; axis < 3; axis++) out[axis] += by[axis] * share; }
  return out.map((value) => value / all) as Vec3;
}
/** What the skin around a point does, on the mean. */
class Cells {
  private readonly cells = new Map<string, number[]>();
  private readonly list: number[] = [];
  constructor(parts: { from: Float32Array; to: Float32Array; normals: Float32Array }[], private readonly size: number) {
    for (const { from, to, normals: n } of parts) for (let i = 0; i < from.length; i += 3) {
      const at = this.list.length, key = [0, 1, 2].map((axis) => Math.floor(from[i + axis] / size)).join();
      this.list.push(from[i], from[i + 1], from[i + 2], to[i] - from[i], to[i + 1] - from[i + 1], to[i + 2] - from[i + 2], n[i], n[i + 1], n[i + 2]);
      const cell = this.cells.get(key);
      if (cell) cell.push(at); else this.cells.set(key, [at]);
    }
  }
  private each(p: Vec3, reach: number, take: (at: number, share: number) => void): void {
    const low = p.map((value) => Math.floor((value - reach) / this.size)), high = p.map((value) => Math.floor((value + reach) / this.size)), l = this.list;
    for (let k = low[2]; k <= high[2]; k++) for (let j = low[1]; j <= high[1]; j++) for (let i = low[0]; i <= high[0]; i++) for (const at of this.cells.get(`${i},${j},${k}`) ?? []) {
      const far = Math.hypot(l[at] - p[0], l[at + 1] - p[1], l[at + 2] - p[2]) / reach;
      if (far < 1) take(at, (1 - far * far) ** 2);
    }
  }
  step(p: Vec3, reach: number): Vec3 {
    const out: Vec3 = [0, 0, 0], l = this.list;
    let all = 1e-9;
    this.each(p, reach, (at, share) => { all += share; for (let axis = 0; axis < 3; axis++) out[axis] += l[at + 3 + axis] * share; });
    return out.map((value) => value / all) as Vec3;
  }
  grow(p: Vec3, reach: number): number {
    const [x, y, z] = this.step(p, reach * 1.7), l = this.list;
    let sum = 0, all = 1e-9;
    this.each(p, reach * 1.7, (at, share) => { all += share; sum += share * ((l[at + 3] - x) * l[at + 6] + (l[at + 4] - y) * l[at + 7] + (l[at + 5] - z) * l[at + 8]); });
    return Math.max(0.95, Math.min(1.05, 1 + sum / all / reach));
  }
}
/** The body with each of its forms moved by the step of its middle and its thickness changed; a pair may part from its other half. */
export function moved(sculpt: Sculpt, matrix: number[], step: Step, grow: (p: Vec3, reach: number) => number | Vec3, joints: Whole[] = []): Sculpt {
  const back = invert4(matrix);
  if (!back) return sculpt;
  const scale = Math.hypot(matrix[0], matrix[1], matrix[2]), out = (p: readonly number[]) => through(matrix, p), planes = (sculpt.planes ?? []).map((joint, group): Plane | null => {
    if (joint.every((value, k) => Math.abs(value - (k % 5 ? 0 : 1)) < 1e-9)) return null;
    const m = multiply4(matrix, sculpt.planes![group]), long = Math.hypot(m[0], m[1], m[2]) || 1, way: Vec3 = [m[0] / long, m[1] / long, m[2] / long];
    return { way, at: way[0] * m[12] + way[1] * m[13] + way[2] * m[14] };
  });
  const holders = held(sculpt.forms);
  const place = (p: readonly number[], reach: number, group?: number, own?: Step): Vec3 => {
    const at = [...out(p)] as Vec3, plane = group === undefined || own ? null : planes[group];
    let by = (own ?? joints.find((joint) => joint?.holds(p))?.step ?? step)(at, reach * scale);
    // Both halves of a head that turns as one go together, whichever the picture shows.
    if (plane) { const pair = across(plane, step(across(plane, at), reach * scale), true); by = by.map((value, axis) => (value + pair[axis]) / 2) as Vec3; }
    return [...through(back, at.map((value, axis) => value + by[axis]))] as Vec3;
  };
  const grown = (p: readonly number[], reach: number): Vec3 => { const by = grow([...out(p)] as Vec3, reach * scale); return typeof by === "number" ? [by, by, by] : by; }, mean = ([x, y, z]: Vec3) => Math.cbrt(x * y * z);
  // The turn of a joint is told in the axes of the object, and its forms in those of the body.
  const axes = decompose4(matrix).rotation as Quat, turnOf = (own: Whole): Quat => joined(joined([-axes[0], -axes[1], -axes[2], axes[3]], quatOf(own.turn)), axes), turnedBy = (own: Whole, rotation: Vec3): Vec3 => degreesFromQuat(joined(turnOf(own), quatFromDegrees(rotation) as Quat));
  const forms = sculpt.forms.flatMap((form) => (form.mirror ? [{ ...form, mirror: false }, flip(form)] : [form])).map((form): SculptForm => {
    const own = form.part === undefined ? undefined : joints[form.part], keep = form.op === "carve" && !own, change = (p: readonly number[], reach: number): Vec3 => (keep ? [1, 1, 1] : own ? [own.size, own.size, own.size] : grown(p, reach));
    if (form.kind === "limb") {
      const path: number[] = [], radii: number[] = [];
      for (let i = 0; i < form.radii.length; i++) { const p = form.path.slice(i * 3, i * 3 + 3); path.push(...place(p, form.radii[i], form.twin, own?.step)); radii.push(form.radii[i] * mean(change(p, form.radii[i]))); }
      return { ...form, path, radii, ...(own ? { facing: rotated(turnOf(own), form.facing) } : {}) };
    }
    const half = form.kind === "ball" ? form.radii : (form.size.map((value) => value / 2) as Vec3), reach = Math.max(...half), holder = own ? undefined : holders.get(form), by: Vec3 = holder ? [1, 1, 1] : change(form.at, reach), turned = form.rotation.some((value) => Math.abs(value) > 20), at = holder ? (() => { const to = place(holder.at, holder.reach, undefined); return form.at.map((value, axis) => value + to[axis] - holder.at[axis]) as Vec3; })() : place(form.at, reach, form.twin, own?.step), wide = by.map((value) => (turned ? mean(by) : value));
    const rotation = own ? turnedBy(own, form.rotation) : form.rotation;
    return form.kind === "ball" ? { ...form, at, rotation, radii: form.radii.map((value, k) => value * wide[k]) as Vec3 } : { ...form, at, rotation, size: form.size.map((value, k) => value * wide[k]) as Vec3 };
  });
  const paint = sculpt.paint.flatMap((spot): SculptPaint[] => (spot.mirror ? [{ ...spot, mirror: false }, flip(spot)] : [spot])).map((spot) => { const own = spot.part === undefined ? undefined : joints[spot.part]; return { ...spot, at: place(spot.at, Math.max(...spot.radii), undefined, own?.step), ...(own ? { rotation: turnedBy(own, spot.rotation) } : {}) }; });
  return { ...sculpt, forms, paint, ...(sculpt.planes ? { planes: sculpt.planes.map((m, group) => {
    const part = sculpt.parts?.[group] ?? null, own = part === null ? undefined : joints[part], at = place(m.slice(12, 15), 0.05 / scale, undefined, own?.step), q = own ? turnOf(own) : null;
    // The middle of a head turns with it.
    return m.map((value, k) => (k > 11 ? (k < 15 ? at[k - 12] : value) : k % 4 === 3 || !q ? value : rotated(q, m.slice(k - (k % 4), k - (k % 4) + 3) as Vec3)[k % 4]));
  }) } : {}) };
}
/** Where the pictures asked the skin for more than it can give, neighbours share the way: nothing is crushed or drawn out into a thread. */
export function calm(before: Float32Array, after: Float32Array, indices: Uint32Array): void {
  for (let turn = 0; turn < 40; turn++) {
    let some = 0;
    for (let i = 0; i < indices.length; i++) {
      const a = indices[i] * 3, b = indices[i - (i % 3) + ((i + 1) % 3)] * 3, was = Math.hypot(before[a] - before[b], before[a + 1] - before[b + 1], before[a + 2] - before[b + 2]), is = Math.hypot(after[a] - after[b], after[a + 1] - after[b + 1], after[a + 2] - after[b + 2]);
      if (was < 1e-12 || (is > was * 0.6 && is < was * 1.7)) continue;
      some++;
      for (let axis = 0; axis < 3; axis++) { const half = (after[a + axis] - before[a + axis] - after[b + axis] + before[b + axis]) * 0.25; after[a + axis] -= half; after[b + axis] += half; }
    }
    if (some < indices.length / 2000) break;
  }
}
function through(m: readonly number[], p: ArrayLike<number>): Float32Array {
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) for (let row = 0; row < 3; row++) out[i + row] = m[row] * p[i] + m[4 + row] * p[i + 1] + m[8 + row] * p[i + 2] + m[12 + row];
  return out;
}
