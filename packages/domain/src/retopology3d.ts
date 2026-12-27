import { PolyError, PolyMesh } from "./polymesh3d";
import type { Vec3 } from "./scene3d";
import { Surface, TriMesh, add, apart, cross, dot, edgeEnds, edgeId, length, minus, spread, times, toQuads, trianglesOf, unit, withLoose } from "./tri-mesh3d";

/**
 * A new mesh of quads over the surface of a piece (SC-0192). The surface is first cut in even
 * triangles; a cross on each point then says how the quads run, following borders and sharp
 * edges; a grid that follows the crosses says where their corners fall, as in the paper "Instant
 * Field-Aligned Meshes" by Jakob and others; and the triangles between them are joined in pairs.
 * Each face is divided once at the end, so that only quads are left.
 */
export function retopologize(mesh: PolyMesh, wanted: number, angle: number): PolyMesh {
  if (!(wanted >= 24 && wanted <= 60_000)) throw new PolyError("Choose from 24 to 60000 faces.");
  const source = trianglesOf(mesh), points = mesh.points.map((p) => [...p] as Vec3), area = source.reduce((sum, [a, b, c]) => sum + length(spread(points[a], points[b], points[c])) / 2, 0);
  if (!(area > 0)) throw new PolyError("This piece has no faces to work on.");
  const surface = new Surface(points.map((p) => [...p] as Vec3), source), size = 2 * Math.sqrt(area / wanted), work = new TriMesh(points, source.map((t) => [...t]));
  work.harden(angle);
  even(work, surface, size / 2.6);
  snap(work, surface, size);
  const quads = toQuads(work.points, work.triangles.flatMap((t) => (t ? [t] : [])), 60, work.hard);
  return withLoose(settle(cutInQuads(work, quads, surface), surface), mesh);
}

/** Even triangles: long edges are cut, short ones close, and points slide to the middle of their neighbours. */
function even(work: TriMesh, surface: Surface, size: number): void {
  for (let round = 0; round < 6; round++) {
    for (let again = true, times2 = 0; again && times2 < 24; times2++) {
      again = false;
      for (const id of [...work.edges()].filter((e) => { const [a, b] = edgeEnds(e); return apart(work.points[a], work.points[b]) > size * 1.34; }).sort((x, y) => span(work, y) - span(work, x))) {
        const [a, b] = edgeEnds(id);
        if (!work.along(a, b).length) continue;
        work.split(a, b, times(add(work.points[a], work.points[b]), 0.5));
        again = true;
      }
      if (work.count > 1_500_000) throw new PolyError("That would make too many faces. Choose fewer.");
    }
    shorten(work, size * 0.72, size * 1.34);
    straighten(work);
    slide(work, surface);
  }
}
const span = (work: TriMesh, id: number) => { const [a, b] = edgeEnds(id); return apart(work.points[a], work.points[b]); };
function shorten(work: TriMesh, least: number, most: number): void {
  const list = [...work.edges()].filter((id) => span(work, id) < least).sort((x, y) => span(work, x) - span(work, y));
  for (const id of list) {
    const [a, b] = edgeEnds(id);
    if (!work.around[a].size || !work.around[b].size || !work.along(a, b).length || span(work, id) >= least) continue;
    const ka = work.kind(a), kb = work.kind(b), hard = work.hard.has(id);
    // A point on a hard line only runs along it, and the corners stay.
    const tries: [number, number, Vec3][] = ka === "free" && kb === "free" ? [[a, b, times(add(work.points[a], work.points[b]), 0.5)]] : [...(ka === "free" || (ka === "line" && hard) ? [[a, b, work.points[b]] as [number, number, Vec3]] : []), ...(kb === "free" || (kb === "line" && hard) ? [[b, a, work.points[a]] as [number, number, Vec3]] : [])];
    for (const [from, to, place] of tries) {
      if (most < Infinity && [...work.near(from)].some((p) => p !== to && apart(work.points[p], place) > most)) continue;
      if (work.canCollapse(from, to, place)) { work.collapse(from, to, place); break; }
    }
  }
}
/** Turns edges so that points have six neighbours, or four on a border or a sharp line. */
function straighten(work: TriMesh): void {
  // A point has as many neighbours as triangles, and one more on a border.
  const rim = new Map<number, number>(), more = (p: number) => { let n = rim.get(p); if (n === undefined) { n = work.kind(p) === "free" ? 0 : work.near(p).size - work.around[p].size; rim.set(p, n); } return n; };
  for (const id of work.edges()) {
    const [a, b] = edgeEnds(id), pair = work.hard.has(id) ? [] : work.along(a, b);
    if (pair.length !== 2) continue;
    const [c, d] = pair.map((at) => work.triangles[at]!.find((p) => p !== a && p !== b)!), off = (p: number, by: number) => (work.around[p].size + more(p) + by - (more(p) ? 4 : 6)) ** 2;
    if (off(a, 0) + off(b, 0) + off(c, 0) + off(d, 0) > off(a, -1) + off(b, -1) + off(c, 1) + off(d, 1)) work.flip(a, b);
  }
}
function slide(work: TriMesh, surface: Surface): void {
  for (let p = 0; p < work.points.length; p++) {
    if (!work.around[p].size) continue;
    const kind = work.kind(p), here = work.points[p];
    if (kind === "corner") continue;
    const near = kind === "line" ? work.hardOf(p) : [...work.near(p)], middle = times(near.reduce<Vec3>((sum, q) => add(sum, work.points[q]), [0, 0, 0]), 1 / near.length), way = minus(middle, here);
    let place: Vec3;
    if (kind === "line") { const along = unit(minus(work.points[near[1]], work.points[near[0]])); place = add(here, times(along, dot(way, along) * 0.8)); }
    else { const n = work.pointNormal(p); place = surface.nearest(add(here, times(minus(way, times(n, dot(way, n))), 0.8))).place; }
    if (keeps(work, p, place)) work.points[p] = place;
  }
}
function keeps(work: TriMesh, point: number, place: Vec3): boolean {
  for (const at of work.around[point]) {
    const old = work.triangles[at]!.map((p) => work.points[p]), next = work.triangles[at]!.map((p) => (p === point ? place : work.points[p])), was = spread(old[0], old[1], old[2]), is = spread(next[0], next[1], next[2]);
    if (dot(unit(was), unit(is)) < 0.3 || length(is) < 0.05 * length(was)) return false;
  }
  return true;
}

/** Moves the points to the corners of a grid that follows the shape, and joins those that meet. */
function snap(work: TriMesh, surface: Surface, size: number): void {
  const ids = work.points.map((_, p) => p).filter((p) => work.around[p].size), normal = new Map(ids.map((p) => [p, work.pointNormal(p)])), near = new Map(ids.map((p) => [p, [...work.near(p)]])), kind = new Map(ids.map((p) => [p, work.kind(p)]));
  // How often the crosses and the grid are evened out between neighbours: large meshes would take too long with more.
  const rounds = Math.round(Math.min(60, Math.max(20, 6e5 / ids.length)));
  const flat = (v: Vec3, n: Vec3) => unit(minus(v, times(n, dot(v, n))));
  const cross4 = new Map<number, Vec3>(), fixed = new Set<number>();
  for (const p of ids) if (kind.get(p) === "line") { const [a, b] = work.hardOf(p); cross4.set(p, flat(minus(work.points[b], work.points[a]), normal.get(p)!)); fixed.add(p); }
  for (const p of ids) if (kind.get(p) === "corner") { const hard = work.hardOf(p); if (hard.length) { cross4.set(p, flat(minus(work.points[hard[0]], work.points[p]), normal.get(p)!)); fixed.add(p); } }
  /** Of the four ways a cross can be read, the one nearest to a direction. */
  const turned = (o: Vec3, n: Vec3, to: Vec3): Vec3 => { const side = cross(n, o), a = dot(o, to), b = dot(side, to); return Math.abs(a) > Math.abs(b) ? times(o, Math.sign(a) || 1) : times(side, Math.sign(b) || 1); };
  // The crosses spread from what is fixed, or from one point of each part, so that they agree from the start.
  const spreadFrom = (starts: number[], known: (p: number) => boolean, reach: (from: number, to: number) => void): void => { for (let i = 0; i < starts.length; i++) for (const q of near.get(starts[i])!) if (!known(q)) { reach(starts[i], q); starts.push(q); } };
  const carry = (from: number, to: number) => { cross4.set(to, flat(cross4.get(from)!, normal.get(to)!)); if (!length(cross4.get(to)!)) cross4.set(to, across(normal.get(to)!)); };
  spreadFrom([...fixed], (p) => cross4.has(p), carry);
  for (const p of ids) if (!cross4.has(p)) { cross4.set(p, across(normal.get(p)!)); spreadFrom([p], (q) => cross4.has(q), carry); }
  for (let round = 0; round < rounds; round++) for (const p of ids) {
    if (fixed.has(p)) continue;
    const n = normal.get(p)!;
    let o = cross4.get(p)!, weight = 0;
    for (const q of near.get(p)!) { const best = [turned(cross4.get(q)!, normal.get(q)!, o), turned(cross4.get(q)!, normal.get(q)!, cross(n, o))], other = dot(best[0], o) >= dot(best[1], cross(n, o)) ? best[0] : cross(best[1], n), w = fixed.has(q) ? 2 : 1; o = flat(add(times(o, weight), times(other, w)), n); weight += w; if (!length(o)) o = cross4.get(p)!; }
    cross4.set(p, o);
  }
  // The grid: for each point, the corner of a cell nearest to it.
  const grid = new Map<number, Vec3>();
  const nearest = (q: Vec3, p: number, to: Vec3): Vec3 => { const o = cross4.get(p)!, side = cross(normal.get(p)!, o), way = minus(to, q); return add(q, add(times(o, Math.round(dot(way, o) / size) * size), times(side, Math.round(dot(way, side) / size) * size))); };
  const held = (p: number, q: Vec3): Vec3 => { const at = work.points[p], n = normal.get(p)!; if (kind.get(p) === "corner") return at; const way = minus(q, at); if (kind.get(p) === "line") { const o = cross4.get(p)!; return add(at, times(o, dot(way, o))); } return add(at, minus(way, times(n, dot(way, n)))); };
  const seat = (from: number, to: number) => { grid.set(to, held(to, nearest(grid.get(from)!, from, work.points[to]))); };
  const starts = ids.filter((p) => kind.get(p) === "corner");
  for (const p of starts) grid.set(p, work.points[p]);
  // Lines first, so that their steps are even between corners.
  const lines = [...starts];
  for (let i = 0; i < lines.length; i++) for (const q of near.get(lines[i])!) if (!grid.has(q) && kind.get(q) === "line" && work.hard.has(edgeId(lines[i], q))) { seat(lines[i], q); lines.push(q); }
  for (const p of ids) if (kind.get(p) === "line" && !grid.has(p)) { grid.set(p, work.points[p]); const ring = [p]; for (let i = 0; i < ring.length; i++) for (const q of near.get(ring[i])!) if (!grid.has(q) && kind.get(q) === "line") { seat(ring[i], q); ring.push(q); lines.push(q); } lines.push(p); }
  spreadFrom(lines, (p) => grid.has(p), seat);
  for (const p of ids) if (!grid.has(p)) { grid.set(p, work.points[p]); spreadFrom([p], (q) => grid.has(q), seat); }
  for (let round = 0; round < rounds; round++) for (const p of ids) {
    if (kind.get(p) === "corner") continue;
    let q = grid.get(p)!, weight = 0;
    for (const other of near.get(p)!) {
      if (kind.get(p) === "line" && kind.get(other) === "free") continue;
      const half = times(add(work.points[p], work.points[other]), 0.5), mine = nearest(q, p, half), theirs = nearest(nearest(grid.get(other)!, other, half), other, mine), w = kind.get(other) === "free" ? 1 : 3;
      q = held(p, times(add(times(mine, weight), times(theirs, w)), 1 / (weight + w)));
      weight += w;
    }
    grid.set(p, held(p, nearest(q, p, work.points[p])));
  }
  // Joining what meets in one corner of the grid, the nearest first and always without breaking the surface.
  const weight = new Map(ids.map((p) => [p, 1])), at = (p: number) => grid.get(p)!;
  for (const reach of [0.15, 0.35, 0.55, 0.62]) for (let round = 0; round < 6; round++) {
    let changed = false;
    for (const id of [...work.edges()].map((e) => { const [a, b] = edgeEnds(e); return { e, gap: apart(at(a), at(b)) }; }).filter((e) => e.gap < size * reach).sort((x, y) => x.gap - y.gap).map((x) => x.e)) {
      const [a, b] = edgeEnds(id);
      if (!work.around[a].size || !work.around[b].size || !work.along(a, b).length || apart(at(a), at(b)) >= size * reach) continue;
      const ka = work.kind(a), kb = work.kind(b), hard = work.hard.has(id), ways: [number, number][] = [...(ka === "free" || (ka === "line" && hard) ? [[a, b] as [number, number]] : []), ...(kb === "free" || (kb === "line" && hard) ? [[b, a] as [number, number]] : [])];
      for (const [from, to] of ways) {
        const wa = weight.get(from)!, wb = weight.get(to)!, stays = work.kind(to) !== "free", target = stays ? at(to) : times(add(times(at(from), wa), times(at(to), wb)), 1 / (wa + wb));
        const near2 = surface.nearest(target).place, place = [near2, work.points[to], work.points[from]].find((p, i) => (i < 2 || !stays) && (i !== 0 || work.kind(to) !== "corner") && work.canCollapse(from, to, p));
        if (!place) continue;
        work.collapse(from, to, place);
        grid.set(to, target); weight.set(to, wa + wb);
        changed = true;
        break;
      }
    }
    if (!changed) break;
  }
  for (const p of ids) if (work.around[p].size && work.kind(p) !== "corner") { const place = surface.nearest(at(p)).place; if (keeps(work, p, place)) work.points[p] = place; }
  shorten(work, size * 0.5, Infinity);
  // Thin triangles, left where three corners fall in one line, turn their longest edge.
  for (let round = 0; round < 3; round++) for (const id of work.edges()) {
    const [a, b] = edgeEnds(id), pair = work.hard.has(id) ? [] : work.along(a, b);
    if (pair.length !== 2) continue;
    const [c, d] = pair.map((t) => work.triangles[t]!.find((p) => p !== a && p !== b)!), P = work.points, widest = (x: number, y: number, z: number) => dot(unit(minus(P[x], P[z])), unit(minus(P[y], P[z])));
    // The sum of the two corners across an edge is over 180 degrees when the other way across is better.
    if (Math.acos(Math.max(-1, widest(a, b, c))) + Math.acos(Math.max(-1, widest(a, b, d))) > Math.PI * 1.08) work.flip(a, b);
  }
}
/** Any direction across a normal, along the axis it is least near to. */
function across(n: Vec3): Vec3 { const least = n.map(Math.abs), k = least.indexOf(Math.min(...least)), axis = [0, 0, 0] as Vec3; axis[k] = 1; return unit(minus(axis, times(n, n[k]))); }

type Cut = { points: Vec3[]; faces: number[][]; still: Set<number> };
/** Each face becomes as many quads as it has sides. */
function cutInQuads(work: TriMesh, faces: readonly number[][], surface: Surface): Cut {
  const points: Vec3[] = [], name = new Map<number, number>(), still = new Set<number>(), middle = new Map<number, number>();
  const own = (p: number) => { let to = name.get(p); if (to === undefined) { to = points.push(work.points[p]) - 1; name.set(p, to); if (work.kind(p) !== "free") still.add(to); } return to; };
  const half = (a: number, b: number) => { const id = edgeId(a, b); let to = middle.get(id); if (to === undefined) { const at = times(add(work.points[a], work.points[b]), 0.5); to = points.push(surface.nearest(at).place) - 1; middle.set(id, to); if (work.hard.has(id)) still.add(to); } return to; };
  const made = faces.flatMap((face) => { const centre = points.push(surface.nearest(times(face.reduce<Vec3>((sum, p) => add(sum, work.points[p]), [0, 0, 0]), 1 / face.length)).place) - 1; return face.map((p, i) => [own(p), half(p, face[(i + 1) % face.length]), centre, half(face[(i + face.length - 1) % face.length], p)]); });
  return { points, faces: made, still };
}
/** Evens the quads out over the surface; borders, sharp edges and corners stay. */
function settle({ points, faces, still }: Cut, surface: Surface): { points: Vec3[]; faces: number[][] } {
  const near = points.map(() => new Set<number>());
  for (const face of faces) face.forEach((p, i) => { const q = face[(i + 1) % 4]; near[p].add(q); near[q].add(p); });
  const around = points.map(() => [] as number[]);
  faces.forEach((face, at) => face.forEach((p) => around[p].push(at)));
  const looks = (at: number) => { const [a, b, c, d] = faces[at].map((p) => points[p]); return unit(cross(minus(c, a), minus(d, b))); };
  for (let round = 0; round < 8; round++) for (let p = 0; p < points.length; p++) {
    if (still.has(p)) continue;
    const here = points[p], was = around[p].map(looks), list = [...near[p]], middle = times(list.reduce<Vec3>((sum, q) => add(sum, points[q]), [0, 0, 0]), 1 / list.length);
    points[p] = surface.nearest(add(times(here, 0.5), times(middle, 0.5))).place;
    if (around[p].some((at, i) => dot(looks(at), was[i]) < 0.5)) points[p] = here;
  }
  return { points, faces };
}
