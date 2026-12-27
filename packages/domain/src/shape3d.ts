import { findPart, joinPart, type Place } from "./detail3d";
import { type FitBody, fitToSides } from "./fit3d";
import { type SideName, type SidePicture, axesOf } from "./project3d";
import { densify, finerThan, traceRelief } from "./relief3d";
import type { Vec3 } from "./scene3d";
import { shade, type Sculpt, sculptMesh } from "./sculpt3d";
import { cleanSide, spanOf, type SideSource } from "./skin3d";
import { invert4 } from "./space3d";

/**
 * Gives a generated object the shape drawn of it, away from the page (SC-0198): sculpts its
 * bodies, makes their outline the one of the drawings, and says where all that lies on them goes.
 */
export interface ShapeBody { id: string; sculpt?: Sculpt; mesh?: { positions: Float32Array; indices: Uint32Array }; matrix: number[]; /** Whether it goes along with a sculpted body or stays. */ along: boolean }
/** A picture of a side; a close one shows only a part of it, which is looked for in the whole. */
export interface ShapeSource extends SideSource { close: boolean }
/** A piece seen at a pixel of the picture of a side, to be put on the skin right there. */
export interface Seen { id: string; side: SideName; close: boolean; at: [number, number]; sink: number; /** The radius of an eye, which lies as deep as the skin around it and not as its socket. */ around?: number }
/** The visible run of a strap, drawn along its middle on the picture of a side, in pixels. */
export interface SeenLine { id: string; side: SideName; close: boolean; path: [number, number][]; sink: number; closed: boolean }
export interface ShapeJob { bodies: ShapeBody[]; sources: ShapeSource[]; /** Points in the axes of the object that go along. */ loose: { id: string; points: Float32Array; /** Whether it goes along with a body for sure, or only if it is beside one. */ along: boolean }[]; seen: Seen[]; lines?: SeenLine[]; /** Small forms traced on the pictures, in their pixels; sizes in metres. */ strokes?: { side: SideName; close: boolean; path: [number, number][]; width: number; depth: number }[] }
export interface Shaped {
  bodies: { id: string; positions: Float32Array; normals: Float32Array; indices: Uint32Array }[];
  loose: { id: string; points: Float32Array }[];
  /** The pictures of the sides, clean and with the close ones in their place. */
  sides: SidePicture[];
  /** How alike each outline was and is, from 0 to 1. */
  before: number[]; after: number[];
  /** The part the close pictures show, in the axes of the object. */
  part: { low: Vec3; high: Vec3 } | null;
}
/** A piece this near a sculpted body, as a part of its size, goes along with it even if nothing says that it lies on it. */
const BESIDE = 0.05;
/** A piece is only moved to where it is seen if that is near where it was described, as a part of the object. */
const NEAR = 0.15;

type ViewSide = Pick<SidePicture, "side" | "turn">;
export function shapeBodies(job: ShapeJob): Shaped {
  const wholes: { side: SidePicture; place: Place | null; close: SidePicture | null; source: ShapeSource; closer: ShapeSource | null }[] = [];
  for (const source of job.sources) if (!source.close) {
    const side = cleanSide(source);
    if (!side) continue;
    const closer = wholes.some((item) => item.side.side === side.side) ? null : job.sources.find((other) => other.close && other.side === source.side) ?? null, close = closer && cleanSide(closer), place = close && findPart(side, close);
    wholes.push({ side, place, close, source, closer });
  }
  const sides = wholes.map(({ side, close, place }) => (close && place ? joinPart(side, close, place) : side));
  const axes = (side: SideName): ViewSide => sides.find((item) => item.side === side) ?? { side };
  const made = job.bodies.map((body) => {
    const mesh = body.sculpt ? sculptMesh(body.sculpt) : { ...body.mesh!, normals: new Float32Array(body.mesh!.positions.length) };
    return { body, fit: { positions: through(body.matrix, mesh.positions), normals: mesh.normals.slice(), indices: mesh.indices, way: body.sculpt ? "soft" : body.along ? "along" : "still" } as FitBody };
  });
  const skins = made.filter(({ body }) => body.sculpt).map(({ fit }) => fit.positions), reach = Math.max(...skins.map(spanOf), 1e-9) * BESIDE;
  const beside = made.filter(({ body, fit }) => {
    if (fit.way !== "still") return false;
    const middle = [0, 0, 0], count = fit.positions.length / 3 || 1;
    for (let i = 0; i < fit.positions.length; i++) middle[i % 3] += fit.positions[i] / count;
    if (!skins.some((p) => { for (let i = 0; i < p.length; i += 3) if (Math.hypot(p[i] - middle[0], p[i + 1] - middle[1], p[i + 2] - middle[2]) < reach) return true; return false; })) return false;
    fit.way = "along";
    return !!body;
  }).map(({ body }) => body.id);
  for (const { fit } of made) shade(fit.positions, fit.indices, fit.normals);
  const loose = job.loose.filter((item) => item.along || beside.includes(item.id)).map(({ id, points }) => ({ id, points: socketOf(job, id) ?? points.slice() })), soft = made.filter(({ body }) => body.sculpt).map(({ fit }) => fit);
  const { before, after, at } = fitToSides(made.map(({ fit }) => fit), sides, loose.map(({ points }) => points));
  const size = Math.max(...soft.map(({ positions }) => spanOf(positions)), 1e-9);
  /** Where a pixel of a picture lies in the whole of its side, from 0 to 1 across and down. */
  const partOf = (item: (typeof wholes)[number], [x, y]: readonly [number, number], close: boolean): [number, number] | null => {
    const source = close ? item.closer : item.source, from = close ? item.close : item.side;
    if (!source || !from || (close && !item.place)) return null;
    let u = ((source.mirrored ? source.pixels.width - x : x) - from.box.x) / from.box.width, v = (y - from.box.y) / from.box.height;
    if (close) { const { place, side } = item; u = (place!.x + u * place!.width - side.box.x) / side.box.width; v = (place!.y + v * place!.height - side.box.y) / side.box.height; }
    return [u, v];
  };
  const marks: { piece: { id: string; points: Float32Array }; seen: Seen; flat: [number, number]; by: Vec3; from: Vec3 }[] = [];
  for (const seen of job.seen) {
    const item = wholes.find(({ side }) => side.side === seen.side), index = item ? wholes.indexOf(item) : -1, spot = item && partOf(item, seen.at, seen.close), flat = spot && at(sides[index], ...spot), piece = loose.find(({ id }) => id === seen.id);
    if (!flat || !piece || piece.points.length !== 3) continue;
    const { right, up } = axesOf(axes(seen.side)), [x, y, z] = piece.points, across = flat[0] - (right[0] * x + right[1] * y + right[2] * z), rise = flat[1] - (up[0] * x + up[1] * y + up[2] * z);
    if (Math.hypot(across, rise) <= size * NEAR) marks.push({ piece, seen, flat, by: right.map((value, axis) => value * across + up[axis] * rise) as Vec3, from: [x, y, z] });
  }
  // The skin around a piece goes where the piece is seen, with its socket, its lids and its brow.
  if (marks.length) for (const p of [...soft.map(({ positions }) => positions), ...loose.map(({ points }) => points)]) for (let i = 0; i < p.length; i += 3) {
    let sum = 0;
    const move = [0, 0, 0];
    for (const { from, by } of marks) {
      const wide = Math.max(size * 0.04, 2 * Math.hypot(...by)), share = Math.exp(-((p[i] - from[0]) ** 2 + (p[i + 1] - from[1]) ** 2 + (p[i + 2] - from[2]) ** 2) / (2 * wide * wide));
      sum += share;
      for (let axis = 0; axis < 3; axis++) move[axis] += by[axis] * share;
    }
    for (let axis = 0; axis < 3; axis++) p[i + axis] += move[axis] / Math.max(1, sum);
  }
  for (const { positions, normals, indices } of soft) shade(positions, indices, normals);
  for (const { piece, seen, flat } of marks) {
    const { from } = axesOf(axes(seen.side)), hit = firstHit(soft, axes(seen.side), flat), depth = (p: Vec3) => from[0] * p[0] + from[1] * p[1] + from[2] * p[2];
    if (!hit) continue;
    const ring = seen.around ? Array.from({ length: 12 }, (_, k) => firstHit(soft, axes(seen.side), [flat[0] + 1.4 * seen.around! * Math.cos((k * Math.PI) / 6), flat[1] + 1.4 * seen.around! * Math.sin((k * Math.PI) / 6)])).filter((one) => one !== null).map((one) => depth(one.at)).sort((a, b) => a - b) : [];
    // An eye keeps its middle where it is seen; anything else follows the way the skin faces.
    const back = ring.length ? ring[ring.length >> 1] - depth(hit.at) - seen.sink : 0;
    for (let axis = 0; axis < 3; axis++) piece.points[axis] = hit.at[axis] + (ring.length ? from[axis] * back : -hit.normal[axis] * seen.sink);
    if (ring.length) lids(soft, axes(seen.side), [piece.points[0], piece.points[1], piece.points[2]], seen.around!);
  }
  if (marks.some(({ seen }) => seen.around)) for (const { positions, normals, indices } of soft) shade(positions, indices, normals);
  if (job.strokes?.length) {
    for (const [index, item] of wholes.entries()) {
      const strokes = job.strokes.filter(({ side }) => side === item.side.side).flatMap(({ close, path, width, depth }) => {
      const placed = path.flatMap((pixel) => { const spot = partOf(item, pixel, close), flat = spot && at(sides[index], ...spot); return flat ? [flat] : []; });
      return placed.length === path.length ? [{ path: placed, width, depth }] : [];
      });
      if (strokes.length) for (const body of soft) densify(body, finerThan(item.side, strokes));
      traceRelief(soft, item.side, strokes);
    }
    for (const { positions, normals, indices } of soft) shade(positions, indices, normals);
  }
  for (const line of job.lines ?? []) {
    const item = wholes.find(({ side }) => side.side === line.side), piece = loose.find(({ id }) => id === `${line.id} path`), view = axes(line.side);
    if (!item || !piece) continue;
    const laid = line.path.flatMap((pixel) => {
      const spot = partOf(item, pixel, line.close), flat = spot && at(sides[wholes.indexOf(item)], ...spot), hit = flat && firstHit(soft, view, flat);
      return hit ? [hit.at.map((value, axis) => value - hit.normal[axis] * line.sink) as Vec3] : [];
    });
    if (laid.length > 1) piece.points = joinLine(piece.points, laid, axesOf(view).from, line.closed);
  }
  let part: Shaped["part"] = null;
  const low: Vec3 = [Infinity, Infinity, Infinity], high: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const [index, item] of wholes.entries()) if (item.close && item.place && item.closer) {
    const { side, place } = item, a = at(sides[index], (place.x - side.box.x) / side.box.width, (place.y - side.box.y) / side.box.height), b = at(sides[index], (place.x + place.width - side.box.x) / side.box.width, (place.y + place.height - side.box.y) / side.box.height), { right, up } = axesOf(side);
    if (a && b) for (const [k, axis] of [right, up].entries()) { const n = axis.findIndex(Boolean), ends = [a[k] * axis[n], b[k] * axis[n]]; low[n] = Math.min(low[n], ...ends); high[n] = Math.max(high[n], ...ends); }
  }
  if (low[1] < high[1] && (low[0] < high[0] || low[2] < high[2])) {
    // A side without a close picture leaves its depth unknown: it is taken from the body.
    for (let n = 0; n < 3; n++) if (!(low[n] < high[n])) for (const { positions } of soft) for (let i = n; i < positions.length; i += 3) { low[n] = Math.min(low[n], positions[i]); high[n] = Math.max(high[n], positions[i]); }
    if (low.every((value, n) => value < high[n])) part = { low, high };
  }
  const bodies = made.filter(({ body }) => body.sculpt).map(({ body, fit }) => {
    const home = invert4(body.matrix), positions = home ? through(home, fit.positions) : fit.positions, normals = new Float32Array(positions.length);
    shade(positions, fit.indices, normals);
    return { id: body.id, positions, normals, indices: fit.indices };
  });
  return { bodies, loose, sides, before, after, part };
}
function through(m: readonly number[], p: ArrayLike<number>): Float32Array {
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) for (let row = 0; row < 3; row++) out[i + row] = m[row] * p[i] + m[4 + row] * p[i + 1] + m[8 + row] * p[i + 2] + m[12 + row];
  return out;
}
/** A closed path keeps what lies behind its visible run, which takes the place of the rest; an open one is all seen. */
function joinLine(path: Float32Array, seen: Vec3[], from: Vec3, closed: boolean): Float32Array {
  if (!closed) return Float32Array.from(seen.flat());
  const points = Array.from({ length: path.length / 3 }, (_, i) => [path[i * 3], path[i * 3 + 1], path[i * 3 + 2]] as Vec3), depth = (p: Vec3) => from[0] * p[0] + from[1] * p[1] + from[2] * p[2], apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const [first, last] = [seen[0], seen[seen.length - 1]], edge = Math.min(depth(first), depth(last)), gap = seen.slice(1).reduce((sum, p, i) => sum + apart(p, seen[i]), 0) / (seen.length - 1), hidden = points.map((p) => depth(p) < edge && Math.min(apart(p, first), apart(p, last)) > gap * 0.6);
  const start = hidden.findIndex((is, i) => is && !hidden[(i + points.length - 1) % points.length]);
  if (start < 0) return Float32Array.from((hidden[0] ? points : seen).flat());
  const back: Vec3[] = [];
  for (let i = 0; i < points.length && hidden[(start + i) % points.length]; i++) back.push(points[(start + i) % points.length]);
  const run = apart(last, back[0]) + apart(first, back[back.length - 1]) <= apart(first, back[0]) + apart(last, back[back.length - 1]) ? seen : [...seen].reverse();
  return Float32Array.from([...run, ...back].flat());
}
/** The middle of the socket carved for an eye, when it was not described exactly where the eye was. */
function socketOf(job: ShapeJob, id: string): Float32Array | null {
  const seen = job.seen.find((item) => item.id === id), radius = seen?.around, eye = job.loose.find((item) => item.id === id)?.points;
  if (!radius || !eye) return null;
  // How deep an eye lies is the hardest to tell from a picture, so it counts little.
  const { right, up } = axesOf({ side: seen!.side, turn: job.sources.find((source) => source.side === seen!.side)?.turn }), apart = (axis: Vec3, by: number[]) => axis[0] * by[0] + axis[1] * by[1] + axis[2] * by[2], round = (radii: readonly number[]) => { const [, middle, most] = [...radii].sort((a, b) => a - b); return middle > most * 0.7; };
  let best: Float32Array | null = null, least = radius * 2.5;
  for (const { sculpt, matrix } of job.bodies) for (const form of sculpt?.forms ?? []) if (form.kind === "ball" && form.op === "carve" && round(form.radii) && Math.max(...form.radii) < radius * 2 && Math.max(...form.radii) > radius * 0.5) for (const side of form.mirror ? [1, -1] : [1]) {
    const middle = through(matrix, Float32Array.of(form.at[0] * side, form.at[1], form.at[2])), by = [0, 1, 2].map((axis) => middle[axis] - eye[axis]), far = Math.hypot(apart(right, by), apart(up, by), 0.25 * Math.hypot(...by));
    if (far < least) { least = far; best = middle; }
  }
  return best;
}
/** The skin around an eye fits it as lids do: it leaves the iris free, lies on the ball around it, and does not fall away beside it. A muzzle or a brow that stands out further stays. */
function lids(bodies: readonly { positions: Float32Array }[], side: ViewSide, eye: Vec3, radius: number): void {
  const { from, right, up } = axesOf(side), along = (axis: Vec3, p: ArrayLike<number>, i = 0) => axis[0] * p[i] + axis[1] * p[i + 1] + axis[2] * p[i + 2], middle = along(from, eye), across = along(right, eye), rise = along(up, eye);
  const ease = (value: number, low: number, high: number) => { const t = Math.max(0, Math.min(1, (value - low) / (high - low))); return t * t * (3 - 2 * t); };
  for (const { positions: p } of bodies) for (let i = 0; i < p.length; i += 3) {
    const r = Math.hypot(along(right, p, i) - across, along(up, p, i) - rise) / radius, deep = (along(from, p, i) - middle) / radius;
    if (r >= 1.6 || deep < -2.5) continue;
    const ball = Math.sqrt(Math.max(0, 1 - r * r)), most = ball - 0.1 + 0.25 * ease(r, 0.6, 0.95), least = r > 0.8 ? ball - 0.25 : -Infinity;
    const by = (deep > most ? (most - deep) * (1 - ease(r, 0.85, 1.1)) * (1 - ease(deep, 1.3, 1.8)) : deep < least ? (least - deep) * (1 - ease(r, 1.05, 1.6)) : 0) * radius;
    for (let axis = 0; axis < 3; axis++) p[i + axis] += from[axis] * by;
  }
}
/** The first point of the skin met from a side, with where the skin faces there. */
function firstHit(bodies: readonly { positions: Float32Array; normals: Float32Array; indices: Uint32Array }[], side: ViewSide, [u, v]: readonly [number, number]): { at: Vec3; normal: Vec3 } | null {
  const { from, right, up } = axesOf(side), along = (axis: Vec3, p: Float32Array, o: number) => axis[0] * p[o] + axis[1] * p[o + 1] + axis[2] * p[o + 2];
  let nearest = -Infinity, found: { at: Vec3; normal: Vec3 } | null = null;
  for (const { positions: p, normals: n, indices } of bodies) for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3], ax = along(right, p, a) - u, ay = along(up, p, a) - v, bx = along(right, p, b) - u, by = along(up, p, b) - v, cx = along(right, p, c) - u, cy = along(up, p, c) - v, all = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(all) < 1e-18) continue;
    const s = (bx * cy - cx * by) / all, t = (cx * ay - ax * cy) / all, w = 1 - s - t;
    if (s < 0 || t < 0 || w < 0) continue;
    const depth = s * along(from, p, a) + t * along(from, p, b) + w * along(from, p, c);
    if (depth <= nearest) continue;
    nearest = depth;
    const mix = (from: Float32Array) => [0, 1, 2].map((axis) => s * from[a + axis] + t * from[b + axis] + w * from[c + axis]) as Vec3, normal = mix(n), long = Math.hypot(...normal) || 1;
    found = { at: mix(p), normal: normal.map((value) => value / long) as Vec3 };
  }
  return found;
}
