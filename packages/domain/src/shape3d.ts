import { held, mated, matesOn } from "./mates3d";
import { calm, settleForms } from "./forms3d";
import { followNormals } from "./normals3d";
import { findPart, joinPart, type Place } from "./detail3d";
import { type FitBody, fitToSides, meet, spotsOn, trueView } from "./fit3d";
import { type Pixels4, type SideName, type Sight, type Sighted, type SidePicture, axesOf, isView, sightOf } from "./project3d";
import { densify, evenOut, finerThan, seenFrom, traceRelief } from "./relief3d";
import type { Vec3 } from "./scene3d";
import { shade, type Sculpt, SculptField, sculptMesh } from "./sculpt3d";
import { cleanSide, spanOf, type SideSource } from "./skin3d";
import { invert4 } from "./space3d";
import { across, balance, halvesOf, type Mirror, type Plane } from "./symmetry3d";
import { type SceneLights, type SeenLight, unlight } from "./unlight3d";

/**
 * Gives a generated object the shape drawn of it, away from the page (SC-0198): sculpts its
 * bodies, makes their outline the one of the drawings, and says where all that lies on them goes.
 */
export interface ShapeBody { id: string; sculpt?: Sculpt; mesh?: { positions: Float32Array; indices: Uint32Array }; matrix: number[]; /** Whether it goes along with a sculpted body or stays. */ along: boolean }
/** A picture of a side; a close one shows only a part of it, which is looked for in the whole. */
export interface ShapeSource extends SideSource { close: boolean }
/** A piece seen at a pixel of the picture of a side, to be put on the skin right there. */
export interface Seen { id: string; side: SideName; close: boolean; at: [number, number]; sink: number; /** The radius of an eye, which lies as deep as the skin around it and not as its socket. */ around?: number; /** Where the middle of its pupil is seen. */ pupil?: [number, number]; /** The edge of its lids. */ opening?: [number, number][] }
/** The visible run of a strap, drawn along its middle on the picture of a side, in pixels. */
export interface SeenLine { id: string; side: SideName; close: boolean; path: [number, number][]; sink: number; closed: boolean }
/** A point of the object that can be told in one or more pictures, with where it was thought to be. */
export interface Mark { at: Vec3; seen: { side: SideName; close: boolean; at: [number, number] }[] }
export interface ShapeJob { /** The normals drawn over the picture given, in the box of its view. */ normals?: Pixels4; /** How much of them is laid on, from 0 to 1. */ relief?: number; marks?: Mark[]; /** The lights told of the picture given; with them its light is taken away from the skin. */ lights?: SeenLight[]; bodies: ShapeBody[]; sources: ShapeSource[]; /** Points in the axes of the object that go along. */ loose: { id: string; points: Float32Array; /** Whether it goes along with a body for sure, or only if it is beside one. */ along: boolean; /** How deep it lies in the skin it sits on, if it sits on any. */ sink?: number }[]; seen: Seen[]; lines?: SeenLine[]; /** Small forms traced on the pictures, in their pixels; sizes in metres. */ strokes?: { side: SideName; close: boolean; path: [number, number][]; width: number; depth: number }[] }
export interface Shaped {
  bodies: { id: string; positions: Float32Array; normals: Float32Array; indices: Uint32Array; /** Its parts alike on both sides, in the axes of the object. */ mirrors?: Mirror[] }[];
  loose: { id: string; points: Float32Array }[];
  /** The pictures of the sides, clean and with the close ones in their place. */
  sides: SidePicture[];
  /** Where each eye with a pupil seen looks, in the axes of the object. */
  looks: { id: string; way: Vec3 }[];
  /** The lights the scene needs to look as the picture. */
  lights?: SceneLights;
  /** How alike each outline was and is, from 0 to 1. */
  before: number[]; after: number[];
  /** The part the close pictures show, in the axes of the object. */
  part: { low: Vec3; high: Vec3 } | null;
}
/** A piece this near a sculpted body, as a part of its size, goes along with it even if nothing says that it lies on it. */
const BESIDE = 0.05;
/** A piece is only moved to where it is seen if that is near where it was described, as a part of the object. */
const NEAR = 0.15;
/** How far the skin itself may go to its outline once its forms are in their place. */
const SKIN = 0.05;

type ViewSide = Sighted;
export function shapeBodies(given: ShapeJob): Shaped {
  const job = { ...given, bodies: given.bodies.map((body) => ({ ...body, ...(body.sculpt ? { sculpt: mated(body.sculpt) } : {}) })), loose: given.loose.map((item) => ({ ...item, points: item.points.slice() })), marks: given.marks?.map((mark) => ({ ...mark, at: [...mark.at] as Vec3 })) };
  const wholes: { side: SidePicture; place: Place | null; close: SidePicture | null; source: ShapeSource; closer: ShapeSource | null }[] = [];
  for (const source of job.sources) if (!source.close) {
    const side = cleanSide(source);
    if (!side) continue;
    const closer = wholes.some((item) => item.side.side === side.side) ? null : job.sources.find((other) => other.close && other.side === source.side) ?? null, close = closer && cleanSide(closer), place = close && findPart(side, close);
    wholes.push({ side, place, close, source, closer });
  }
  for (let k = wholes.length - 1; k >= 0; k--) if (sameAsView(wholes[k].side)) wholes.splice(k, 1);
  const sides = wholes.map(({ side, close, place }) => (close && place ? joinPart(side, close, place) : side));
  const axes = (side: SideName): ViewSide => sides.find((item) => item.side === side) ?? { side };
  const said = new Map(sides.map((side) => [side, { turn: side.turn, lens: side.lens }]));
  const anchors = anchored();
  formsFirst();
  const made = job.bodies.map((body) => {
    const mesh = body.sculpt ? sculptMesh(body.sculpt) : { ...body.mesh!, normals: new Float32Array(body.mesh!.positions.length) };
    return { body, fit: { positions: through(body.matrix, mesh.positions), normals: mesh.normals.slice(), indices: mesh.indices, way: body.sculpt ? "soft" : body.along ? "along" : "still" } as FitBody };
  });
  const halves = new Map(made.flatMap(({ body, fit }) => (body.sculpt?.planes ? [[fit, halvesOf(body.sculpt, body.matrix, { positions: through(invert4(body.matrix) ?? body.matrix, fit.positions), indices: fit.indices }, fit.positions)] as const] : [])));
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
  const size = Math.max(...soft.map(({ positions }) => spanOf(positions)), 1e-9);
  // The pictures from other angles are turned to where the body as made looks most like them.
  for (const [index, side] of sides.entries()) if (isView(side.side) && soft.length) { const found = trueView({ ...side, ...said.get(side) }, made.map(({ fit }) => fit)); Object.assign(side, found); Object.assign(wholes[index].side, found); }
  const first = soft.map(({ positions }) => positions.slice());
  const spots = spotsUnder(), told = (job.marks ?? []).map((mark) => ({ mark, point: Float32Array.from(mark.at) }));
  // What two pictures show of the same point says how deep it lies: the skin goes there before its outline is made, and again after.
  for (let turn = 0; turn < 3; turn++) settle(spotsOn(made.map(({ fit }) => fit)));
  const { before, after, at: live } = fitToSides(made.map(({ fit }) => fit), sides, [...loose, ...told.map(({ point }) => ({ points: point }))].map(({ points }) => points), SKIN);
  // A picture seen a little from above would lift some feet and sink others: all stand on the floor they were made on.
  for (const [k, { positions: p }] of soft.entries()) {
    const was = first[k];
    let floor = Infinity;
    for (let i = 1; i < was.length; i += 3) floor = Math.min(floor, was[i]);
    for (let i = 1; i < was.length; i += 3) { const t = Math.max(0, Math.min(1, 2 - (was[i] - floor) / (size * 0.02))); p[i] += (was[i] - p[i]) * t * t * (3 - 2 * t); }
  }
  settle(live);
  // From here on a picture lies where it lies: the body still changes, and its colours have to stay with its eyes.
  const laid = new Map(sides.map((side) => [side, [live(side, 0, 0), live(side, 1, 1)]] as const)), at = (side: SidePicture, across: number, down: number): [number, number] | null => { const [a, b] = laid.get(side) ?? [null, null]; return a && b ? [a[0] + (b[0] - a[0]) * across, a[1] + (b[1] - a[1]) * down] : null; };
  const marks: { piece: { id: string; points: Float32Array }; seen: Seen; flat: [number, number]; by: Vec3; from: Vec3 }[] = [];
  for (const seen of job.seen) {
    const item = wholes.find(({ side }) => side.side === seen.side), index = item ? wholes.indexOf(item) : -1, spot = item && partOf(item, seen.at, seen.close), flat = spot && at(sides[index], ...spot), piece = loose.find(({ id }) => id === seen.id);
    if (!flat || !piece || piece.points.length !== 3) continue;
    const sight = sightOf(axes(seen.side)), { right, up } = sight, [x, y, z] = piece.points, spotted = [0, 0, 0, 1];
    sight.see(x, y, z, spotted);
    const across = (flat[0] - spotted[0]) / spotted[3], rise = (flat[1] - spotted[1]) / spotted[3];
    if (Math.hypot(across, rise) <= size * NEAR) marks.push({ piece, seen, flat, by: right.map((value, axis) => value * across + up[axis] * rise) as Vec3, from: [x, y, z] });
  }
  // The skin around a piece goes where the piece is seen, with its socket, its lids and its brow.
  // What only lies on the skin may be drawn a little apart from it: it moves there itself and takes the skin along no further than that.
  pull(marks.map(({ from, by, seen }) => { const cut = Math.min(1, (size * (seen.around ? NEAR : SKIN / 3)) / Math.max(1e-12, Math.hypot(...by))); return { from, by: by.map((value) => value * cut) as Vec3 }; }));
  for (const [k, body] of soft.entries()) calm(first[k], body.positions, body.indices);
  // Each point went to its outline by itself: the skin between them is made even again.
  for (const body of soft) evenOut(body, 24);
  const own = sides.find(({ side }) => side === "view"), camera = own ? sightOf(own) : null;
  for (const { positions, normals, indices } of soft) shade(positions, indices, normals);
  // Two eyes seen say better than any outline where the middle of a head is.
  const eyes = marks.filter(({ seen }) => seen.around).map(({ piece }) => [...piece.points] as Vec3), between = eyes.length === 2 ? { at: [0, 1, 2].map((axis) => (eyes[0][axis] + eyes[1][axis]) / 2) as Vec3, wide: Math.hypot(...eyes[0].map((value, axis) => value - eyes[1][axis])) } : null;
  for (const [body, parts] of halves) if (parts.length) balance(body, parts, made.map(({ fit }) => fit), camera, between);
  for (const { positions, normals, indices } of soft) shade(positions, indices, normals);
  const looks: Shaped["looks"] = [], round: { piece: { id: string; points: Float32Array }; radius: number; local: Pick<Sight, "right" | "up" | "from">; opening?: [number, number][] }[] = [];
  for (const { piece, seen, flat } of marks) {
    const sight = sightOf(axes(seen.side)), itself = made.find(({ body }) => body.sculpt && body.id === piece.id), under = itself ? soft.filter((one) => one !== itself.fit) : soft, hit = firstHit(under, sight, flat);
    if (!hit) continue;
    // Around a point of the object all is as if seen from very far, along the way to the camera.
    const local = facing(sight, hit.at), { from } = local, spotted = [0, 0, 0, 1];
    sight.see(...hit.at, spotted);
    const larger = spotted[3], depth = (p: Vec3) => from[0] * p[0] + from[1] * p[1] + from[2] * p[2];
    const ring = seen.around ? Array.from({ length: 12 }, (_, k) => firstHit(soft, sight, [flat[0] + 1.4 * larger * seen.around! * Math.cos((k * Math.PI) / 6), flat[1] + 1.4 * larger * seen.around! * Math.sin((k * Math.PI) / 6)])).filter((one) => one !== null).map((one) => depth(one.at)).sort((a, b) => a - b) : [];
    // An eye keeps its middle where it is seen; anything else follows the way the skin faces.
    // How deep it lies is what was said of it and what the pictures settled, as far as the skin around it allows.
    const back = ring.length ? Math.max(ring[ring.length >> 2] - seen.sink, Math.min(ring[(ring.length * 5) >> 3] - seen.sink, depth([piece.points[0], piece.points[1], piece.points[2]]))) - depth(hit.at) : 0;
    const before = [...piece.points];
    for (let axis = 0; axis < 3; axis++) piece.points[axis] = hit.at[axis] + (ring.length ? from[axis] * back : -hit.normal[axis] * seen.sink);
    // A sculpted piece goes there with all its skin.
    if (itself) { const p = itself.fit.positions; for (let i = 0; i < p.length; i++) p[i] += piece.points[i % 3] - before[i % 3]; }
    if (seen.pupil && seen.around) {
      const item = wholes.find(({ side }) => side.side === seen.side)!, spot = partOf(item, seen.pupil, seen.close), eye = spot && at(sides[wholes.indexOf(item)], ...spot);
      if (eye) {
        const { right, up } = local, most = seen.around * 0.85, du = (eye[0] - flat[0]) / larger, dv = (eye[1] - flat[1]) / larger, cut = Math.min(1, most / Math.max(1e-9, Math.hypot(du, dv))), front = Math.sqrt(Math.max(0, seen.around ** 2 - (du * cut) ** 2 - (dv * cut) ** 2));
        looks.push({ id: piece.id, way: from.map((value, axis) => (value * front + right[axis] * du * cut + up[axis] * dv * cut) / seen.around!) as Vec3 });
      }
    }
    if (ring.length) {
      // The edge of the lids, around the middle of the eye and in its radii.
      const item = wholes.find(({ side }) => side.side === seen.side)!, edge = (seen.opening ?? []).flatMap((pixel) => { const spot = partOf(item, pixel, seen.close), place = spot && at(sides[wholes.indexOf(item)], ...spot); return place ? [[(place[0] - flat[0]) / larger / seen.around!, (place[1] - flat[1]) / larger / seen.around!] as [number, number]] : []; });
      round.push({ piece, radius: seen.around!, local, ...(edge.length > 5 && edge.length === seen.opening?.length ? { opening: edge } : {}) });
    }
  }
  pairUp(round, [...halves.values()].flat().map(({ plane }) => plane));
  // Lids are thin: the skin around an eye needs points enough to follow it closely.
  if (round.length) for (const body of soft) {
    const parts = halves.get(body) ?? [], dense = Object.assign(body, { values: parts.map(({ alike }) => alike) });
    densify(dense, (x, y, z, long) => round.some(({ piece: { points }, radius }) => long > radius * 0.07 && Math.hypot(x - points[0], y - points[1], z - points[2]) < radius * 1.7), 3);
    parts.forEach((part, k) => { part.alike = dense.values[k]; });
  }
  for (const { piece, radius, local, opening } of round) if (opening) lidsAlong(soft, local, [piece.points[0], piece.points[1], piece.points[2]], radius, opening); else lids(soft, local, [piece.points[0], piece.points[1], piece.points[2]], radius);
  if (marks.some(({ seen }) => seen.around)) for (const { positions, normals, indices } of soft) shade(positions, indices, normals);
  if (job.strokes?.length) {
    for (const [index, item] of wholes.entries()) {
      const strokes = job.strokes.filter(({ side }) => side === item.side.side).flatMap(({ close, path, width, depth: said }) => {
      // The layer of normals shows the same folds, and better.
      const depth = said * (job.normals && item.side.side === "view" ? 0.3 : 1);
      const placed = path.flatMap((pixel) => { const spot = partOf(item, pixel, close), flat = spot && at(sides[index], ...spot); return flat ? [flat] : []; });
      return placed.length === path.length ? [{ path: placed, width, depth }] : [];
      });
      if (strokes.length) for (const body of soft) {
        const parts = halves.get(body) ?? [], dense = Object.assign(body, { values: parts.map(({ alike }) => alike) });
        densify(dense, finerThan(item.side, strokes));
        parts.forEach((part, k) => { part.alike = dense.values[k]; });
      }
      traceRelief(soft, item.side, strokes);
    }
    for (const body of soft) evenOut(body, 5);
    for (const { positions, normals, indices } of soft) shade(positions, indices, normals);
  }
  // The layer of normals comes before the straps, which lie on the skin as it is in the end.
  const flatLayer = own && job.normals ? cleanSide({ side: "view", pixels: job.normals, mirrored: false }) : null;
  if (own && flatLayer) {
    const eyes = round.map(({ piece, radius }) => ({ at: piece.points, near: radius * 1.25 }));
    const followed = followNormals(soft, made.map(({ fit }) => fit), own, flatLayer, (across, down) => at(own, across, down), (x, y, z) => eyes.some(({ at: [a, b, c], near }) => Math.hypot(x - a, y - b, z - c) < near), job.relief ?? 1, (body, split) => {
      const parts = halves.get(body) ?? [], dense = Object.assign(body, { values: parts.map(({ alike }) => alike) });
      split();
      parts.forEach((one, k) => { one.alike = dense.values[k]; });
    });
    if (followed) for (const { positions, normals, indices } of soft) shade(positions, indices, normals);
  }
  for (const line of job.lines ?? []) {
    const item = wholes.find(({ side }) => side.side === line.side), piece = loose.find(({ id }) => id === `${line.id} path`), view = axes(line.side);
    if (!item || !piece) continue;
    const laid = line.path.flatMap((pixel) => {
      const spot = partOf(item, pixel, line.close), flat = spot && at(sides[wholes.indexOf(item)], ...spot), hit = flat && firstHit(soft, sightOf(view), flat);
      return hit ? [hit.at.map((value, axis) => value - hit.normal[axis] * line.sink) as Vec3] : [];
    });
    if (laid.length > 1) piece.points = joinLine(piece.points, laid, axesOf(view).from, line.closed);
    // Points enough that the strap lies on the skin between them too.
    if (line.closed) {
      piece.points = refined(piece.points, 72);
      wrap(soft, piece.points, line.sink);
      // Where it was said to go is kept, unless a strap would never lie there: it slips to where it is much shorter.
      const short = laid.length > 2 ? tight(soft, laid, line.sink) : null, whole = short && refined(short, 72);
      if (whole) { wrap(soft, whole, line.sink); if (roundOf(whole) < roundOf(piece.points) * 0.9) piece.points = whole; }
    }
  }
  // What lies on the skin waits for the skin to be as it is in the end.
  rest();
  /** What sits on a form that goes along with another, as the pad of a toe, by the place it has on it. */
  function anchored(): Map<string, () => Vec3> {
    const out = new Map<string, () => Vec3>(), hosts = job.bodies.flatMap((body) => { const back = body.sculpt && invert4(body.matrix), holders = back && held(body.sculpt!.forms); return back && holders?.size ? [{ body, back, holders, field: new SculptField(body.sculpt!) }] : []; });
    for (const { id, points, sink } of job.loose) if (sink !== undefined && points.length === 3) for (const { body, back, holders, field } of hosts) {
      const p = [...through(back, points)] as Vec3, form = field.owner(...p, 0.02 / (Math.hypot(body.matrix[0], body.matrix[1], body.matrix[2]) || 1)), index = form ? body.sculpt!.forms.indexOf(form) : -1;
      if (!form || form.kind === "limb" || !holders.has(form)) continue;
      const off = p.map((value, axis) => value - form.at[axis]);
      out.set(id, () => { const now = body.sculpt!.forms[index]; return [...through(body.matrix, now.kind === "limb" ? p : now.at.map((value, axis) => value + off[axis]))] as Vec3; });
      break;
    }
    return out;
  }
  function rest(): void {
    const seen = new Set(job.seen.map(({ id }) => id));
    for (const item of loose) {
      const { sink } = job.loose.find(({ id }) => id === item.id)!;
      if (sink === undefined || seen.has(item.id) || item.points.length !== 3 || job.bodies.some(({ id, sculpt }) => sculpt && id === item.id)) continue;
      const spot = spots.get(item.id), body = spot && soft[spot.body];
      if (body) for (let axis = 0; axis < 3; axis++) item.points[axis] = body.positions[spot.point * 3 + axis] - body.normals[spot.point * 3 + axis] * sink;
    }
  }
  /** The point of the skin under each thing that sits on it: it goes wherever that one goes. */
  function spotsUnder(): Map<string, { body: number; point: number }> {
    return new Map(job.loose.filter(({ sink, points }) => sink !== undefined && points.length === 3).map(({ id, points }) => {
      const [x, y, z] = anchors.get(id)?.() ?? points;
      let best = { body: 0, point: 0 }, least = Infinity;
      for (const [body, p] of first.entries()) for (let i = 0; i < p.length; i += 3) { const far = (p[i] - x) ** 2 + (p[i + 1] - y) ** 2 + (p[i + 2] - z) ** 2; if (far < least) { least = far; best = { body, point: i / 3 }; } }
      return [id, best];
    }));
  }
  /** A drawing asked for as the front that repeats the angle of the picture would bend the body to it. */
  function sameAsView(side: SidePicture): boolean {
    const view = wholes.find((item) => isView(item.side.side))?.side;
    if (isView(side.side) || side.side !== "front" || !view?.turn || Math.hypot(...view.turn) < 8) return false;
    const inside = ({ mask, box, pixels }: SidePicture, u: number, v: number) => (mask?.[Math.floor(box.y + v * box.height) * pixels.width + Math.floor(box.x + u * box.width)] ? 1 : 0);
    let both = 0, any = 0;
    for (let j = 0; j < 100; j++) for (let i = 0; i < 100; i++) { const a = inside(side, (i + 0.5) / 100, (j + 0.5) / 100), b = inside(view, (i + 0.5) / 100, (j + 0.5) / 100); both += a & b; any += a | b; }
    return any > 0 && both / any > 0.8 && Math.abs(Math.log((side.box.width / side.box.height) * (view.box.height / view.box.width))) < 0.12;
  }
  /** The forms go where the pictures show them before there is any skin. */
  function formsFirst(): void {
    const bodies = job.bodies.map((body) => ({ ...body, way: (body.sculpt ? "soft" : body.along ? "along" : "still") as FitBody["way"] })), marks = (job.marks ?? []).map((mark) => ({ mark, point: Float32Array.from(mark.at) }));
    const spot = (name: SideName, pixel: [number, number], close: boolean) => { const item = wholes.find(({ side }) => side.side === name), at = item && partOf(item, pixel, close); return at ? [{ side: sides[wholes.indexOf(item!)], at }] : []; };
    // An eye is wherever its socket is, whatever place was written for it.
    for (const { id, points } of job.loose) { const socket = socketOf(job, id); if (socket) points.set(socket); }
    settleForms(bodies, sides, job.loose.filter(({ along }) => along).map(({ points }) => points), [
      ...marks.map(({ mark, point }) => ({ point, seen: mark.seen.flatMap((one) => spot(one.side, one.at, one.close)) })),
      ...job.seen.flatMap((one) => { const piece = job.loose.find(({ id }) => id === one.id); return piece?.points.length === 3 ? [{ point: piece.points, seen: spot(one.side, one.at, one.close) }] : []; }),
    ]);
    for (const [k, { sculpt, matrix }] of bodies.entries()) Object.assign(job.bodies[k], { matrix, ...(sculpt ? { sculpt } : {}) });
    for (const { mark, point } of marks) mark.at = [point[0], point[1], point[2]];
  }
  /** Where a pixel of a picture lies in the whole of its side, from 0 to 1 across and down. */
  function partOf(item: (typeof wholes)[number], [x, y]: readonly [number, number], close: boolean): [number, number] | null {
    const source = close ? item.closer : item.source, from = close ? item.close : item.side;
    if (!source || !from || (close && !item.place)) return null;
    let u = ((source.mirrored ? source.pixels.width - x : x) - from.box.x) / from.box.width, v = (y - from.box.y) / from.box.height;
    if (close) { const { place, side } = item; u = (place!.x + u * place!.width - side.box.x) / side.box.width; v = (place!.y + v * place!.height - side.box.y) / side.box.height; }
    return [u, v];
  }
  /** The skin, and what lies on it, goes smoothly to where some of its points belong. */
  function pull(all: readonly { from: Vec3; by: Vec3 }[], least = size * 0.04): void {
    const wide = all.map(({ from, by }) => Math.max(least, 2 * Math.hypot(...by), 0.45 * Math.min(size, ...all.filter((other) => other.from !== from).map((other) => Math.hypot(...other.from.map((value, axis) => value - from[axis]))))));
    if (all.length) for (const p of [...made.filter(({ fit }) => fit.way !== "still").map(({ fit }) => fit.positions), ...loose.map(({ points }) => points), ...told.map(({ point }) => point)]) for (let i = 0; i < p.length; i += 3) {
      let sum = 0;
      const move = [0, 0, 0];
      for (const [k, { from, by }] of all.entries()) {
        const share = Math.exp(-((p[i] - from[0]) ** 2 + (p[i + 1] - from[1]) ** 2 + (p[i + 2] - from[2]) ** 2) / (2 * wide[k] * wide[k]));
        sum += share;
        for (let axis = 0; axis < 3; axis++) move[axis] += by[axis] * share;
      }
      for (let axis = 0; axis < 3; axis++) p[i + axis] += move[axis] / Math.max(1, sum);
    }
  }
  function settle(spots: (side: SidePicture, across: number, down: number) => [number, number] | null): void {
    const moves = told.flatMap(({ mark, point }) => {
      const seen = mark.seen.flatMap((one) => {
        const item = wholes.find(({ side }) => side.side === one.side), part = item && partOf(item, one.at, one.close), spot = part && spots(sides[wholes.indexOf(item)], ...part);
        return spot ? [{ sight: sightOf(sides[wholes.indexOf(item!)]), spot }] : [];
      }), from: Vec3 = [point[0], point[1], point[2]], by = seen.length ? (meet(from, seen).map((value, axis) => value - from[axis]) as Vec3) : ([0, 0, 0] as Vec3);
      return seen.length && Math.hypot(...by) <= size * NEAR ? [{ from, by }] : [];
    });
    pull(moves);
    if (moves.length) for (const { positions, normals, indices } of soft) shade(positions, indices, normals);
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
    const home = invert4(body.matrix), own = job.loose.find(({ id }) => id === body.id), now = own && loose.find(({ id }) => id === body.id)?.points, placed = now ? fit.positions.map((value, i) => value - now[i % 3] + own.points[i % 3]) : fit.positions, positions = home ? through(home, placed) : placed, normals = new Float32Array(positions.length);
    shade(positions, fit.indices, normals);
    // What the picture hides of a body takes the colours of its mate on the other side, however the pose bends the two.
    const view = camera && seenFrom(made.map(({ fit }) => fit), camera), p = fit.positions, n = fit.normals, plain = halves.get(fit)?.map(({ plane, alike }): Mirror => ({ plane, alike }));
    const mates = camera && view && matesOn(body.sculpt!, body.matrix, fit, (i) => { const way = camera.toward(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); return way[0] * n[i * 3] + way[1] * n[i * 3 + 1] + way[2] * n[i * 3 + 2] < 0.5 || !view(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], n[i * 3], n[i * 3 + 1], n[i * 3 + 2]); }, new Map((halves.get(fit) ?? []).map(({ group, plane }) => [group, plane])));
    const mirrors = mates ? [...(plain ?? []), { plane: { way: [1, 0, 0] as Vec3, at: 0 }, ...mates }] : plain;
    return { id: body.id, positions, normals, indices: fit.indices, ...(mirrors?.length ? { mirrors } : {}) };
  });
  // The colours lie on the skin by the same measure as its outline does.
  for (const side of sides) { const low = at(side, 0, 1), high = at(side, 1, 0); if (low && high) side.frame = { low, span: [Math.max(1e-9, high[0] - low[0]), Math.max(1e-9, high[1] - low[1])] }; }
  // The light of the picture, and the little there may be in the drawings, goes from the skin to the scene.
  let lights: SceneLights | undefined;
  if (job.lights?.length && soft.length) for (const [index, side] of sides.entries()) {
    const found = unlight(side, made.filter(({ fit }) => fit.way === "soft").map(({ fit }) => fit), side.side === "view" ? job.lights : job.lights.map((light) => ({ ...light, free: true })));
    sides[index] = found.side;
    if (side.side === "view") lights = found.lights;
  }
  return { bodies, loose, looks, sides, before, after, part, ...(lights ? { lights } : {}) };
}
function through(m: readonly number[], p: ArrayLike<number>): Float32Array {
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) for (let row = 0; row < 3; row++) out[i + row] = m[row] * p[i] + m[4 + row] * p[i + 1] + m[8 + row] * p[i + 2] + m[12 + row];
  return out;
}
/** Closes the skin over an eye up to the edge of its lids as it is seen, and opens it inside. */
function lidsAlong(bodies: readonly { positions: Float32Array }[], { from, right, up }: Pick<Sight, "from" | "right" | "up">, eye: Vec3, radius: number, edge: readonly [number, number][]): void {
  const along = (axis: Vec3, p: ArrayLike<number>, i = 0) => axis[0] * p[i] + axis[1] * p[i + 1] + axis[2] * p[i + 2], middle = along(from, eye), across = along(right, eye), rise = along(up, eye);
  const ease = (value: number, low: number, high: number) => { const t = Math.max(0, Math.min(1, (value - low) / (high - low))); return t * t * (3 - 2 * t); };
  /** How far a point is from the edge, less than 0 inside, and the nearest point of it. */
  const near = (u: number, v: number) => {
    let far = Infinity, inside = false, x = 0, y = 0;
    for (let i = 0, j = edge.length - 1; i < edge.length; j = i++) {
      const [ax, ay] = edge[j], [bx, by] = edge[i], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1))), away = Math.hypot(u - ax - dx * t, v - ay - dy * t);
      if (away < far) { far = away; x = ax + dx * t; y = ay + dy * t; }
      if (ay > v !== by > v && u < ((bx - ax) * (v - ay)) / (by - ay) + ax) inside = !inside;
    }
    return { far: inside ? -far : far, x, y };
  };
  const THICK = 0.1, REACH = 1.5;
  for (const { positions: p } of bodies) for (let i = 0; i < p.length; i += 3) {
    let u = (along(right, p, i) - across) / radius, v = (along(up, p, i) - rise) / radius;
    const deep = (along(from, p, i) - middle) / radius;
    if (Math.hypot(u, v) >= REACH || deep < -1.6 || deep > 2.2) continue;
    const { far, x, y } = near(u, v), [u0, v0] = [u, v];
    // The points beside the edge go onto it, so that it is a clean line.
    if (Math.abs(far) < 0.05) { u = x; v = y; }
    const r = Math.hypot(u, v), ball = Math.sqrt(Math.max(0, 1 - r * r)), over = ball + THICK * ease(far, -0.03, 0.12), fade = 1 - ease(r, 1, REACH);
    // Inside, the skin goes behind the ball; outside it lies on it, no nearer than it and rising to the brow or the cheek.
    const to = far < -0.03 ? Math.min(deep, ball - 0.35, 0.05) : deep < over ? over : Math.min(deep, over + Math.max(0, far) * 1.1 + (r > 1 ? (r - 1) * 2 : 0)), by = (to - deep) * (far < -0.03 ? 1 : fade) * radius;
    for (let axis = 0; axis < 3; axis++) p[i + axis] += from[axis] * by + right[axis] * (u - u0) * radius + up[axis] * (v - v0) * radius;
  }
}
/** Two eyes alike on both sides of a middle lie equally deep where they are seen. Each looks where its own pupil is: two eyes may meet on something near. */
function pairUp(eyes: readonly { piece: { id: string; points: Float32Array }; radius: number; local: Pick<Sight, "right" | "up" | "from">; opening?: [number, number][] }[], planes: readonly Plane[]): void {
  const done = new Set<string>();
  for (const [index, one] of eyes.entries()) for (const other of eyes.slice(index + 1)) {
    if (done.has(one.piece.id) || done.has(other.piece.id) || Math.abs(one.radius - other.radius) > one.radius * 0.15) continue;
    const a = [...one.piece.points] as Vec3, b = [...other.piece.points] as Vec3, plane = planes.find((item) => Math.hypot(...across(item, a).map((value, axis) => value - b[axis])) < one.radius * 1.5);
    if (!plane) continue;
    done.add(one.piece.id); done.add(other.piece.id);
    for (const [eye, to] of [[one, across(plane, b)], [other, across(plane, a)]] as const) {
      const { from } = eye.local, p = eye.piece.points, deep = from.reduce((sum, value, axis) => sum + value * (to[axis] - p[axis]), 0) / 2;
      for (let axis = 0; axis < 3; axis++) p[axis] += from[axis] * deep;
    }
    // The one that looks at the picture says how the lids of both are: the other is seen from its edge, and would be torn.
    const middle = a.map((value, axis) => value - b[axis]), side = one.local.from.reduce((sum, value, axis) => sum + value * middle[axis], 0), [sure, far] = side > 0 ? [one, other] : [other, one], way = (v: Vec3) => across(plane, v, true);
    far.piece.points.set(across(plane, [...sure.piece.points] as Vec3));
    far.radius = sure.radius;
    far.local = { right: way(sure.local.right), up: way(sure.local.up), from: way(sure.local.from) };
    if (sure.opening) far.opening = sure.opening.map(([u, v]) => [u, v] as [number, number]); else delete far.opening;
  }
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
  // Where the two runs meet, the hidden one gives way, so that the strap goes from one to the other without a kink; what is seen stays.
  const whole = [...run, ...back], near = Math.min(3, back.length >> 1), easy = Array.from({ length: near }, (_, k) => [run.length + k, whole.length - 1 - k]).flat();
  for (let turn = 0; turn < 8; turn++) {
    const old = whole.map((one) => [...one]);
    for (const i of easy) { const a = old[i - 1], b = old[(i + 1) % whole.length]; whole[i] = whole[i].map((value, axis) => value * 0.5 + (a[axis] + b[axis]) * 0.25) as Vec3; }
  }
  return Float32Array.from(whole.flat());
}
/** A closed strap lies on the skin all the way round, also where no picture shows it. */
/** A strap lies nearly in one plane, and pulled tight it goes the shortest way round: the hidden run goes on in the plane of what is seen, or in one close to it where it is shorter. */
function tight(bodies: readonly { positions: Float32Array; indices: Uint32Array }[], seen: readonly Vec3[], sink: number): Float32Array | null {
  const a = seen[0], b = seen[seen.length - 1], less = (p: readonly number[], q: readonly number[]) => p.map((value, axis) => value - q[axis]) as Vec3, long = (p: readonly number[]) => Math.hypot(p[0], p[1], p[2]), along = less(b, a), wide = long(along);
  if (wide < 1e-6) return null;
  const x = along.map((value) => value / wide) as Vec3, hub = a.map((value, axis) => (value + b[axis]) / 2) as Vec3, mean = [0, 1, 2].map((axis) => seen.reduce((sum, p) => sum + p[axis], 0) / seen.length), front = less(mean, hub), lean = front.reduce((sum, value, axis) => sum + value * x[axis], 0), ahead = front.map((value, axis) => value - lean * x[axis]), size = long(ahead);
  if (size < wide * 0.03) return null;
  // Away from what is seen, and turned from there around the line between both ends.
  const back = ahead.map((value) => -value / size) as Vec3, up: Vec3 = [x[1] * back[2] - x[2] * back[1], x[2] * back[0] - x[0] * back[2], x[0] * back[1] - x[1] * back[0]], near = bodies.map(({ positions: p, indices }) => ({ p, faces: Array.from({ length: indices.length / 3 }, (_, i) => i * 3).filter((i) => long(less([p[indices[i] * 3], p[indices[i] * 3 + 1], p[indices[i] * 3 + 2]], hub)) < wide * 2.5), indices }));
  let best: Vec3[] | null = null, least = Infinity;
  for (let turn = -10; turn <= 10; turn += 5) {
    const t = (turn * Math.PI) / 180, out = back.map((value, axis) => value * Math.cos(t) + up[axis] * Math.sin(t)), run: Vec3[] = [];
    for (let k = 1; k < 16; k++) {
      const s = (k * Math.PI) / 16, way = x.map((value, axis) => value * Math.cos(s) + out[axis] * Math.sin(s)) as Vec3;
      let far = Infinity;
      for (const { p, faces, indices } of near) for (const i of faces) { const at = pierced(hub, way, p, indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3); if (at > wide * 0.15 && at < far) far = at; }
      if (far < Infinity) run.push(hub.map((value, axis) => value + way[axis] * (far - sink)) as Vec3);
    }
    if (run.length < 13) continue;
    const whole = [b, ...run, a], length = whole.reduce((sum, p, i) => (i ? sum + long(less(p, whole[i - 1])) : 0), 0);
    if (length < least) { least = length; best = run; }
  }
  return best ? Float32Array.from([...seen, ...best].flat()) : null;
}
const roundOf = (p: Float32Array): number => { let sum = 0; for (let i = 0; i < p.length; i += 3) { const k = (i + 3) % p.length; sum += Math.hypot(p[i] - p[k], p[i + 1] - p[k + 1], p[i + 2] - p[k + 2]); } return sum; };
function refined(path: Float32Array, wanted: number): Float32Array {
  const count = path.length / 3, times = Math.max(1, Math.ceil(wanted / count)), out = new Float32Array(path.length * times);
  for (let i = 0; i < count; i++) for (let k = 0; k < times; k++) for (let axis = 0; axis < 3; axis++) {
    const [a, b, c, d] = [-1, 0, 1, 2].map((n) => path[((i + n + count) % count) * 3 + axis]), t = k / times;
    // It bends between two points, but goes past neither.
    out[(i * times + k) * 3 + axis] = Math.max(Math.min(b, c), Math.min(Math.max(b, c), b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))));
  }
  return out;
}
function wrap(bodies: readonly { positions: Float32Array; indices: Uint32Array }[], path: Float32Array, sink: number): void {
  const count = path.length / 3, middle: Vec3 = [0, 0, 0], axis: Vec3 = [0, 0, 0];
  for (let i = 0; i < path.length; i++) middle[i % 3] += path[i] / count;
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) { const p = (n: number) => path[i * 3 + n] - middle[n], q = (n: number) => path[((i + 1) % count) * 3 + n] - middle[n], [u, v] = [(k + 1) % 3, (k + 2) % 3]; axis[k] += p(u) * q(v) - p(v) * q(u); }
  const size = Math.hypot(...axis) || 1;
  // Each point goes straight away from the line through the middle of the loop, and so stays at the height where it was.
  const ways = Array.from({ length: count }, (_, i) => { const by = [0, 1, 2].map((k) => path[i * 3 + k] - middle[k]), high = by.reduce((sum, value, k) => sum + (value * axis[k]) / size, 0), from = middle.map((value, k) => value + (axis[k] / size) * high) as Vec3, flat = [0, 1, 2].map((k) => path[i * 3 + k] - from[k]), far = Math.hypot(...flat); return { from, far, way: flat.map((value) => value / (far || 1)) as Vec3 }; });
  const found = ways.map(({ far }) => far), least = Math.max(...found) * 0.2;
  for (const [i, { from, way }] of ways.entries()) {
    let best = Infinity;
    // The first way out is the neck itself; further out there may be an ear or a shoulder.
    for (const { positions: p, indices } of bodies) for (let k = 0; k < indices.length; k += 3) { const at = pierced(from, way, p, indices[k] * 3, indices[k + 1] * 3, indices[k + 2] * 3); if (at > least && at < best) best = at; }
    if (best < Infinity) found[i] = best - sink;
  }
  for (const [i, { from, way }] of ways.entries()) {
    // One point that found an ear or a fold does not pull the strap there.
    const reach = Math.max(2, Math.round(count / 18)), around = Array.from({ length: reach * 2 + 1 }, (_, k) => found[(i + k - reach + count) % count]).sort((a, b) => a - b), to = Math.max(Math.min(found[i], around[Math.floor(reach * 1.5)]), around[Math.ceil(reach * 0.5)]);
    for (let k = 0; k < 3; k++) path[i * 3 + k] = from[k] + way[k] * to;
  }
}
/** How far along a way out of a point it leaves a skin through one of its faces, or -1. */
function pierced(from: Vec3, way: Vec3, p: Float32Array, a: number, b: number, c: number): number {
  const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2], hx = way[1] * vz - way[2] * vy, hy = way[2] * vx - way[0] * vz, hz = way[0] * vy - way[1] * vx, all = ux * hx + uy * hy + uz * hz;
  if (all > -1e-18) return -1;
  const sx = from[0] - p[a], sy = from[1] - p[a + 1], sz = from[2] - p[a + 2], s = (sx * hx + sy * hy + sz * hz) / all;
  if (s < 0 || s > 1) return -1;
  const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux, t = (way[0] * qx + way[1] * qy + way[2] * qz) / all;
  return t < 0 || s + t > 1 ? -1 : (vx * qx + vy * qy + vz * qz) / all;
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
/** The axes of a side as they are around a point: a near camera looks at each one along a way of its own. */
function facing(sight: Sight, at: Vec3): Pick<Sight, "from" | "right" | "up"> {
  const from = sight.toward(...at), lean = sight.right.reduce((sum, value, axis) => sum + value * from[axis], 0), flat = sight.right.map((value, axis) => value - from[axis] * lean), long = Math.hypot(...flat) || 1, right = flat.map((value) => value / long) as Vec3;
  return { from, right, up: [from[1] * right[2] - from[2] * right[1], from[2] * right[0] - from[0] * right[2], from[0] * right[1] - from[1] * right[0]] };
}
/** The skin around an eye fits it as lids do: it leaves the iris free, lies on the ball around it, and does not fall away beside it. A muzzle or a brow that stands out further stays. */
function lids(bodies: readonly { positions: Float32Array }[], { from, right, up }: Pick<Sight, "from" | "right" | "up">, eye: Vec3, radius: number): void {
  const along = (axis: Vec3, p: ArrayLike<number>, i = 0) => axis[0] * p[i] + axis[1] * p[i + 1] + axis[2] * p[i + 2], middle = along(from, eye), across = along(right, eye), rise = along(up, eye);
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
function firstHit(bodies: readonly { positions: Float32Array; normals: Float32Array; indices: Uint32Array }[], sight: Sight, [u, v]: readonly [number, number]): { at: Vec3; normal: Vec3 } | null {
  const corner = [[0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1]];
  let nearest = -Infinity, found: { at: Vec3; normal: Vec3 } | null = null;
  for (const { positions: p, normals: n, indices } of bodies) for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3], flats = [a, b, c].map((o, k) => { sight.see(p[o], p[o + 1], p[o + 2], corner[k]); return corner[k]; }), ax = flats[0][0] - u, ay = flats[0][1] - v, bx = flats[1][0] - u, by = flats[1][1] - v, cx = flats[2][0] - u, cy = flats[2][1] - v, all = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(all) < 1e-18) continue;
    const s = (bx * cy - cx * by) / all, t = (cx * ay - ax * cy) / all, w = 1 - s - t;
    if (s < 0 || t < 0 || w < 0) continue;
    const depth = s * corner[0][2] + t * corner[1][2] + w * corner[2][2];
    if (depth <= nearest) continue;
    nearest = depth;
    const mix = (from: Float32Array) => [0, 1, 2].map((axis) => s * from[a + axis] + t * from[b + axis] + w * from[c + axis]) as Vec3, normal = mix(n), long = Math.hypot(...normal) || 1;
    found = { at: mix(p), normal: normal.map((value) => value / long) as Vec3 };
  }
  return found;
}
