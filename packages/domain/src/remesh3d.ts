import { PolyError, PolyMesh, edgeFaces, faceNormal } from "./polymesh3d";
import type { Vec3 } from "./scene3d";
import { retopologize } from "./retopology3d";
import { Surface, TriMesh, add, apart, cross, dot, edgeEnds, edgeId, length, minus, packFaces, solve3, spread, times, toQuads, trianglesOf, unit, withLoose } from "./tri-mesh3d";

/** The ways to make the mesh of a piece again (SC-0192). Lengths are in the units of the mesh, angles in degrees. */
export type RemeshOptions =
  | { how: "voxel"; size: number }
  | { how: "retopology"; faces: number; angle: number }
  | { how: "subdivide"; levels: number; smooth: boolean; angle: number | null; corners: boolean; limit: boolean }
  | { how: "simplify"; by: "collapse"; ratio: number; symmetry: Axis | null; triangulate: boolean }
  | { how: "simplify"; by: "unsubdivide"; iterations: number }
  | { how: "simplify"; by: "planar"; angle: number; all: boolean };
export type Axis = "x" | "y" | "z";
type SubdivideOptions = Extract<RemeshOptions, { how: "subdivide" }>;
export type RemeshWay = RemeshOptions["how"];
/** Beyond this the editor would no longer be easy to work with. */
export const MOST_FACES = 200_000;
const refuse = (why: string): never => { throw new PolyError(why); };

export function remesh(mesh: PolyMesh, options: RemeshOptions): PolyMesh {
  if (!mesh.faces.length) refuse("This piece has no faces to work on.");
  switch (options.how) {
    case "voxel": return voxels(mesh, options.size);
    case "retopology": return retopologize(mesh, options.faces, options.angle);
    case "subdivide": return subdivide(mesh, options);
    case "simplify": return options.by === "collapse" ? decimate(mesh, options.ratio, options.symmetry, options.triangulate) : options.by === "planar" ? flatten(mesh, options.angle, options.all) : unsubdivide(mesh, options.iterations);
  }
}

// ---- Subdivision surface ----------------------------------------------------------------------
/** The faces a subdivision would make, known before it is worked out. */
export function facesAfter(mesh: PolyMesh, levels: number): number { return levels < 1 ? mesh.faces.length : mesh.faces.reduce((sum, face) => sum + face.length, 0) * 4 ** (levels - 1); }
/** Edges that turn more than an angle, borders and edges of more than two faces. */
function sharp(mesh: PolyMesh, angle: number | null): Set<number> {
  const found = new Set<number>(), least = angle === null ? -2 : Math.cos((angle * Math.PI) / 180);
  for (const [key, faces] of edgeFaces(mesh)) { const [a, b] = key.split(",").map(Number); if (faces.length !== 2 || dot(faceNormal(mesh, faces[0]), faceNormal(mesh, faces[1])) < least) found.add(edgeId(a, b)); }
  return found;
}
/** Catmull and Clark: each face becomes one quad per corner, and points move to where the smooth surface passes. */
function subdivide(mesh: PolyMesh, { levels, smooth, angle, corners, limit }: SubdivideOptions): PolyMesh {
  if (!(levels >= 1 && levels <= 6)) refuse("Choose from 1 to 6 levels.");
  if (facesAfter(mesh, levels) > MOST_FACES) refuse("That would make too many faces. Choose fewer.");
  let next = mesh, hard = sharp(mesh, angle);
  for (let level = 0; level < Math.round(levels); level++) ({ mesh: next, hard } = divide(next, hard, smooth, corners));
  return smooth && limit ? atLimit(next, hard, corners) : next;
}
function divide(mesh: PolyMesh, hard: Set<number>, smooth: boolean, corners: boolean): { mesh: PolyMesh; hard: Set<number> } {
  const { points, faces } = mesh, centres = faces.map((face) => times(face.reduce<Vec3>((sum, p) => add(sum, points[p]), [0, 0, 0]), 1 / face.length));
  const uses = new Map<number, number[]>();
  faces.forEach((face, at) => face.forEach((a, i) => { const id = edgeId(a, face[(i + 1) % face.length]), list = uses.get(id); if (list) list.push(at); else uses.set(id, [at]); }));
  const moved = points.map((p) => [...p] as Vec3), made: Vec3[] = [], middle = new Map<number, number>(), nextHard = new Set<number>();
  // What each point needs from around it: its faces, its edges and its hard edges.
  const facesSum = points.map(() => [0, 0, 0] as Vec3), facesCount = new Uint32Array(points.length), edgesSum = points.map(() => [0, 0, 0] as Vec3), edgesCount = new Uint32Array(points.length), lines = new Map<number, number[]>();
  faces.forEach((face, at) => { for (const p of face) { facesSum[p] = add(facesSum[p], centres[at]); facesCount[p]++; } });
  for (const [id, sides] of uses) {
    const [a, b] = edgeEnds(id), half = times(add(points[a], points[b]), 0.5), stays = hard.has(id);
    const place = smooth && !stays ? times(add(times(half, 2), add(centres[sides[0]], centres[sides[1]])), 0.25) : half, at = points.length + made.push(place) - 1;
    middle.set(id, at);
    for (const p of [a, b]) { edgesSum[p] = add(edgesSum[p], half); edgesCount[p]++; if (stays) { const list = lines.get(p); if (list) list.push(p === a ? b : a); else lines.set(p, [p === a ? b : a]); } }
    if (stays) { nextHard.add(edgeId(a, at)); nextHard.add(edgeId(at, b)); }
  }
  if (smooth) points.forEach((point, p) => {
    const count = facesCount[p], line = lines.get(p) ?? [];
    if (!count || line.length > 2 || (corners && count === 1)) return;
    if (line.length === 2) { moved[p] = add(times(point, 0.75), times(add(points[line[0]], points[line[1]]), 0.125)); return; }
    const n = edgesCount[p];
    moved[p] = times(add(add(times(facesSum[p], 1 / count), times(edgesSum[p], 2 / n)), times(point, n - 3)), 1 / n);
  });
  const first = points.length + made.length, quads = faces.flatMap((face, at) => face.map((p, i) => [p, middle.get(edgeId(p, face[(i + 1) % face.length]))!, first + at, middle.get(edgeId(face[(i + face.length - 1) % face.length], p))!]));
  return { mesh: { points: [...moved, ...made, ...centres], faces: quads, edges: mesh.edges }, hard: nextHard };
}

/** Moves the points of quads to where they would end after dividing for ever. */
function atLimit(mesh: PolyMesh, hard: Set<number>, corners: boolean): PolyMesh {
  const { points, faces } = mesh, edges = points.map(() => [0, 0, 0] as Vec3), across = points.map(() => [0, 0, 0] as Vec3), count = new Uint32Array(points.length), lines = new Map<number, number[]>();
  for (const face of faces) face.forEach((p, i) => { count[p]++; edges[p] = add(edges[p], add(points[face[(i + 1) % 4]], points[face[(i + 3) % 4]])); across[p] = add(across[p], points[face[(i + 2) % 4]]); });
  for (const id of hard) { const [a, b] = edgeEnds(id); lines.set(a, [...(lines.get(a) ?? []), b]); lines.set(b, [...(lines.get(b) ?? []), a]); }
  return { ...mesh, points: points.map((p, i) => {
    const n = count[i], line = lines.get(i) ?? [];
    if (!n || line.length > 2 || (corners && n === 1)) return p;
    if (line.length === 2) return times(add(times(p, 4), add(points[line[0]], points[line[1]])), 1 / 6);
    // Each edge is seen from the two faces beside it.
    return times(add(add(times(p, n * n), times(edges[i], 2)), across[i]), 1 / (n * (n + 5)));
  }) };
}

// ---- Simplify ---------------------------------------------------------------------------------
/** Takes away the edges whose loss changes the shape least, by the squared distances of Garland and Heckbert. */
function collapse(mesh: PolyMesh, ratio: number, still: (point: Vec3) => boolean = () => false, onto: (point: Vec3) => Vec3 = (p) => p): PolyMesh {
  const work = new TriMesh(mesh.points.map((p) => [...p] as Vec3), trianglesOf(mesh)), goal = Math.max(4, Math.round(work.count * ratio));
  if (goal >= work.count) return mesh;
  for (const id of work.edges()) { const [a, b] = edgeEnds(id); if (work.along(a, b).length !== 2) work.hard.add(id); }
  // Each point keeps the planes it lies on: xx xy xz yy yz zz, x y z, and the constant.
  const planes = work.points.map(() => new Float64Array(10));
  const plane = (points: number[], n: Vec3, through: Vec3, weight: number) => { const d = -dot(n, through), row = [n[0] * n[0], n[0] * n[1], n[0] * n[2], n[1] * n[1], n[1] * n[2], n[2] * n[2], n[0] * d, n[1] * d, n[2] * d, d * d]; for (const p of points) row.forEach((v, i) => (planes[p][i] += v * weight)); };
  for (const triangle of work.triangles) { const [a, b, c] = triangle!.map((p) => work.points[p]), size = spread(a, b, c); plane(triangle!, unit(size), a, length(size)); }
  for (const id of work.hard) { const [a, b] = edgeEnds(id), along = minus(work.points[b], work.points[a]); for (const at of work.along(a, b)) plane([a, b], unit(cross(along, work.normal(at))), work.points[a], 10 * dot(along, along)); }
  const cost = (q: Float64Array, [x, y, z]: Vec3) => q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + q[3] * y * y + 2 * q[4] * y * z + q[5] * z * z + 2 * (q[6] * x + q[7] * y + q[8] * z) + q[9];
  type Step = { a: number; b: number; cost: number; place: Vec3; stamp: number };
  const stamps = new Uint32Array(work.points.length), heap: Step[] = [], before = (x: Step, y: Step) => x.cost < y.cost;
  const push = (step: Step) => { let at = heap.push(step) - 1; while (at) { const up = (at - 1) >> 1; if (!before(heap[at], heap[up])) break; [heap[at], heap[up]] = [heap[up], heap[at]]; at = up; } };
  const pop = (): Step => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; for (let at = 0; ;) { let least = at; for (const down of [2 * at + 1, 2 * at + 2]) if (down < heap.length && before(heap[down], heap[least])) least = down; if (least === at) break; [heap[at], heap[least]] = [heap[least], heap[at]]; at = least; } } return top; };
  const weigh = (a: number, b: number) => {
    const q = planes[a].map((v, i) => v + planes[b][i]), pa = work.points[a], pb = work.points[b], half = times(add(pa, pb), 0.5), size = apart(pa, pb), best = solve3([q[0], q[1], q[2], q[3], q[4], q[5]], [-q[6], -q[7], -q[8]]);
    const places = best && apart(best, half) < 2 * size ? [best, half, pa, pb] : [half, pa, pb], costs = places.map((p, i) => (places[i] = still(pa) || still(pb) ? onto(p) : p)).map((p) => Math.max(0, cost(q, p))), least = costs.indexOf(Math.min(...costs));
    // Of edges that cost the same, as on a flat face, the shortest goes first.
    push({ a, b, cost: costs[least] + 1e-9 * size ** 4, place: places[least], stamp: stamps[a] + stamps[b] });
  };
  for (const id of work.edges()) weigh(...edgeEnds(id));
  while (work.count > goal && heap.length) {
    const step = pop(), { a, b, place } = step;
    if (!work.around[a].size || !work.around[b].size || step.stamp !== stamps[a] + stamps[b]) continue;
    const [from, to] = !slim(work, a, b, place) ? [-1, -1] : work.canCollapse(a, b, place) ? [a, b] : work.canCollapse(b, a, place) ? [b, a] : [-1, -1];
    if (from < 0) continue;
    work.collapse(from, to, place);
    planes[from].forEach((v, i) => (planes[to][i] += v));
    stamps[to] += stamps[from] + 1;
    for (const other of work.near(to)) weigh(to, other);
  }
  return withLoose(work.packed(), mesh);
}
/** Whether joining two points leaves no splinters: triangles much thinner than those that were there. */
function slim(work: TriMesh, a: number, b: number, place: Vec3): boolean {
  const fair = (p: Vec3, q: Vec3, r: Vec3) => length(spread(p, q, r)) / Math.max(apart(p, q), apart(q, r), apart(r, p)) ** 2;
  for (const point of [a, b]) for (const at of work.around[point]) {
    const triangle = work.triangles[at]!;
    if (triangle.includes(a) && triangle.includes(b)) continue;
    const old = triangle.map((p) => work.points[p]), next = triangle.map((p) => (p === point ? place : work.points[p]));
    if (fair(next[0], next[1], next[2]) < Math.min(0.12, 0.6 * fair(old[0], old[1], old[2]))) return false;
  }
  return true;
}
/** Joins neighbouring faces that are nearly in one plane, and takes away the points left in the middle of a straight side. */
function flatten(mesh: PolyMesh, angle: number, all: boolean): PolyMesh {
  if (!(angle >= 0 && angle < 90)) refuse("Choose an angle from 0 to 90 degrees.");
  const least = Math.cos((Math.max(angle, 0.05) * Math.PI) / 180), loops: (number[] | null)[] = mesh.faces.map((face) => [...face]), own = mesh.faces.map((_, i) => i), normals = mesh.faces.map((_, i) => faceNormal(mesh, i)), sums = mesh.faces.map((face, i) => times(normals[i], length(face.reduce<Vec3>((sum, p, k) => add(sum, spread(mesh.points[face[0]], mesh.points[p], mesh.points[face[(k + 1) % face.length]])), [0, 0, 0]))));
  const owner = (i: number): number => { while (own[i] !== i) i = own[i] = own[own[i]]; return i; };
  const pairs = [...edgeFaces(mesh).values()].filter((faces) => faces.length === 2).map(([a, b]) => ({ a, b, turn: dot(normals[a], normals[b]) })).filter((pair) => pair.turn >= least).sort((x, y) => y.turn - x.turn);
  for (const pair of pairs) {
    const a = owner(pair.a), b = owner(pair.b);
    if (a === b) continue;
    const sum = add(sums[a], sums[b]), towards = unit(sum);
    if (dot(towards, normals[pair.a]) < least || dot(towards, normals[pair.b]) < least || dot(unit(sums[a]), unit(sums[b])) < least) continue;
    const joined = join(loops[a]!, loops[b]!);
    if (!joined) continue;
    loops[a] = joined; loops[b] = null; own[b] = a; sums[a] = sum;
  }
  // A point that only two sides reach, in one line, says nothing about the shape.
  const near = new Map<number, Set<number>>(), kept = loops.flatMap((loop) => (loop ? [loop] : []));
  for (const loop of kept) loop.forEach((p, i) => { const set = near.get(p) ?? new Set(); set.add(loop[(i + 1) % loop.length]); set.add(loop[(i + loop.length - 1) % loop.length]); near.set(p, set); });
  const loose = new Set(mesh.edges.flat()), size = new Map(kept.map((loop) => [loop, loop.length])), idle = new Set<number>(), whose = new Map<number, number[][]>();
  for (const loop of kept) for (const p of loop) { const list = whose.get(p); if (list) list.push(loop); else whose.set(p, [loop]); }
  for (const [p, set] of near) {
    if (set.size !== 2 || loose.has(p) || whose.get(p)!.some((loop) => size.get(loop)! <= 3)) continue;
    const [a, b] = [...set], in1 = unit(minus(mesh.points[p], mesh.points[a])), out = unit(minus(mesh.points[b], mesh.points[p]));
    if ((!all && dot(in1, out) < least) || near.get(a)!.has(b)) continue;
    idle.add(p);
    for (const loop of whose.get(p)!) size.set(loop, size.get(loop)! - 1);
    for (const [end, other] of [[a, b], [b, a]]) { near.get(end)!.delete(p); near.get(end)!.add(other); }
  }
  return withLoose(packFaces(mesh.points, kept.map((loop) => loop.filter((p) => !idle.has(p)))), mesh);
}
/** Collapse with the choices of Blender: the same on both sides of a plane, and triangles joined again in quads. */
function decimate(mesh: PolyMesh, ratio: number, symmetry: Axis | null, triangles: boolean): PolyMesh {
  if (!(ratio > 0 && ratio <= 1)) refuse("Choose from 1 to 100 per cent.");
  if (ratio === 1) return triangles ? { ...mesh, faces: trianglesOf(mesh) } : mesh;
  const less = symmetry ? mirrored(mesh, "xyz".indexOf(symmetry), ratio) : collapse(mesh, ratio);
  return triangles ? { ...less, faces: trianglesOf(less) } : { ...less, faces: toQuads(less.points, less.faces, 20) };
}
/** Simplifies one half and mirrors it, once both halves are seen to be the same. */
function mirrored(mesh: PolyMesh, axis: number, ratio: number): PolyMesh {
  const used = [...new Set(mesh.faces.flat())], values = used.map((p) => mesh.points[p][axis]), low = values.reduce((a, b) => Math.min(a, b)), high = values.reduce((a, b) => Math.max(a, b)), middle = (low + high) / 2;
  const triangles = trianglesOf(mesh), surface = new Surface(mesh.points, triangles), reach = used.reduce((far, p) => Math.max(far, apart(mesh.points[p], mesh.points[used[0]])), 0), hair = reach * 1e-6;
  const over = (p: Vec3): Vec3 => p.map((v, k) => (k === axis ? 2 * middle - v : v)) as Vec3;
  if (used.some((p) => { const other = over(mesh.points[p]); return apart(surface.nearest(other).place, other) > reach * 1e-3; })) refuse("The two halves of this piece are not the same across that axis. Choose another axis, or none.");
  // Half of the piece, cut where it crosses the plane.
  const points = mesh.points.map((p) => (Math.abs(p[axis] - middle) <= hair ? (p.map((v, k) => (k === axis ? middle : v)) as Vec3) : ([...p] as Vec3))), cuts = new Map<number, number>(), faces: number[][] = [];
  const cut = (a: number, b: number) => { const id = edgeId(a, b); let at = cuts.get(id); if (at === undefined) { const t = (middle - points[a][axis]) / (points[b][axis] - points[a][axis]), p = add(points[a], times(minus(points[b], points[a]), t)); p[axis] = middle; at = points.push(p) - 1; cuts.set(id, at); } return at; };
  for (const triangle of triangles) {
    const loop = triangle.flatMap((a, i) => { const b = triangle[(i + 1) % 3], da = points[a][axis] - middle, db = points[b][axis] - middle; return [...(da >= 0 ? [a] : []), ...(da * db < 0 ? [cut(a, b)] : [])]; });
    if (loop.length > 2 && loop.some((p) => points[p][axis] > middle)) faces.push(loop);
  }
  const half = collapse({ points, faces, edges: [] }, ratio, (p) => p[axis] === middle, (p) => p.map((v, k) => (k === axis ? middle : v)) as Vec3);
  if (half.faces.length * 2 >= triangles.length) return mesh;
  const both = [...half.points], mine = new Set(half.faces.flat()), twin = new Map<number, number>();
  for (const p of mine) twin.set(p, half.points[p][axis] === middle ? p : both.push(over(half.points[p])) - 1);
  return withLoose(packFaces(both, [...half.faces, ...half.faces.map((face) => face.map((p) => twin.get(p)!).reverse())]), mesh);
}

/** Undoes subdivisions: two steps take back one level, and one alone leaves the mesh turned by 45 degrees, as in Blender. */
function unsubdivide(mesh: PolyMesh, iterations: number): PolyMesh {
  if (!(iterations >= 1 && iterations <= 20)) refuse("Choose from 1 to 20 steps.");
  let next = mesh;
  for (let left = Math.round(iterations); left > 0;) {
    const whole = left > 1 ? takeLevel(next) : null, step = whole ?? takeHalf(next);
    if (!step) break;
    next = step;
    left -= whole ? 2 : 1;
  }
  if (next === mesh) refuse("This mesh has no subdivision to undo.");
  return next;
}
/** The points across each point, in turn, and whether they go all the way round; null where faces do not make one fan. */
function fans(mesh: PolyMesh): ({ ring: number[]; whole: boolean } | null)[] {
  const turns = mesh.points.map(() => new Map<number, number>()), broken = new Set<number>();
  for (const face of mesh.faces) face.forEach((p, i) => { const next = face[(i + 1) % face.length]; if (turns[p].has(next)) broken.add(p); turns[p].set(next, face[(i + face.length - 1) % face.length]); });
  return turns.map((turn, p) => {
    if (!turn.size || broken.has(p)) return null;
    const into = new Set(turn.values()), starts = [...turn.keys()].filter((from) => !into.has(from));
    if (starts.length > 1 || into.size !== turn.size) return null;
    const first = starts[0] ?? turn.keys().next().value!, ring = [first];
    for (let at = turn.get(first); at !== undefined && at !== first; at = turn.get(at)) ring.push(at);
    return ring.length === turn.size + starts.length ? { ring, whole: !starts.length } : null;
  });
}
/** Each point by how many edges it is from the first of its part, odd or even; null when that says two things. */
function sidesOf(mesh: PolyMesh): { odd: Uint8Array; even: boolean } {
  const near = mesh.points.map(() => new Set<number>()), odd = new Uint8Array(mesh.points.length).fill(2);
  for (const face of mesh.faces) face.forEach((p, i) => { const q = face[(i + 1) % face.length]; near[p].add(q); near[q].add(p); });
  let even = true;
  for (let start = 0; start < odd.length; start++) {
    if (odd[start] !== 2 || !near[start].size) continue;
    const queue = [start];
    odd[start] = 0;
    for (let i = 0; i < queue.length; i++) for (const q of near[queue[i]]) { if (odd[q] === 2) { odd[q] = 1 - odd[queue[i]]; queue.push(q); } else if (odd[q] === odd[queue[i]]) even = false; }
  }
  return { odd, even };
}
/** One whole level back, when every face is a quad between a corner, two middles of edges and the middle of a face. */
function takeLevel(mesh: PolyMesh): PolyMesh | null {
  if (mesh.faces.some((face) => face.length !== 4)) return null;
  const { odd, even } = sidesOf(mesh), around = fans(mesh);
  if (!even) return null;
  // Of the even points, those across a face from a corner are middles of faces.
  const role = new Int8Array(mesh.points.length).fill(-1), across = mesh.points.map(() => [] as number[]);
  for (const face of mesh.faces) face.forEach((p, i) => across[p].push(face[(i + 2) % 4]));
  const order = mesh.points.map((_, p) => p).filter((p) => odd[p] === 0), parts: number[][] = [];
  for (const start of order) {
    if (role[start] >= 0) continue;
    const queue = [start];
    role[start] = 0;
    for (let i = 0; i < queue.length; i++) for (const q of across[queue[i]]) { if (role[q] < 0) { role[q] = 1 - role[queue[i]]; queue.push(q); } else if (role[q] === role[queue[i]]) return null; }
    parts.push(queue);
  }
  // The middle of a face is never on a border: when one is, the two roles change places.
  for (const part of parts) if (part.some((p) => role[p] === 1 && !around[p]?.whole)) for (const p of part) role[p] = 1 - role[p];
  const middles = order.filter((p) => role[p] === 1);
  if (middles.some((p) => !around[p]?.whole) || mesh.points.some((_, p) => odd[p] === 1 && (!around[p] || around[p].ring.length !== (around[p].whole ? 4 : 3)))) return null;
  const corner = new Map<string, number>();
  for (const face of mesh.faces) { const at = face.findIndex((p) => role[p] === 1); corner.set(`${face[at]},${face[(at + 1) % 4]}`, face[(at + 2) % 4]); }
  const faces = middles.map((p) => around[p]!.ring.map((edge) => corner.get(`${p},${edge}`)!));
  return faces.some((face) => face.length < 3 || new Set(face).size < face.length) ? null : withLoose(packFaces(mesh.points, faces), mesh);
}
/** Takes away every other point whose faces are few and small, and closes what each one leaves. */
function takeHalf(mesh: PolyMesh): PolyMesh | null {
  const { odd } = sidesOf(mesh), around = fans(mesh), big = new Set(mesh.faces.filter((face) => face.length > 4).flat()), gone = new Set<number>(), made: number[][] = [];
  const fits = (p: number) => { const fan = around[p]; return !!fan && !big.has(p) && (fan.whole ? fan.ring.length === 3 || fan.ring.length === 4 : fan.ring.length === 3); };
  const some = (side: number) => mesh.points.reduce((sum, _, p) => sum + (odd[p] === side && fits(p) ? 1 : 0), 0), side = some(1) > some(0) ? 1 : 0;
  mesh.points.forEach((_, p) => { if (odd[p] === side && fits(p) && !around[p]!.ring.some((q) => gone.has(q))) { gone.add(p); made.push(around[p]!.ring); } });
  if (!gone.size) return null;
  const faces = [...mesh.faces.map((face) => face.filter((p) => !gone.has(p))).filter((face) => face.length > 2), ...made], sidesSeen = new Set<string>();
  // A mesh so small that its faces would fall on each other stays as it is.
  for (const face of faces) for (const [i, p] of face.entries()) { const key = `${p}>${face[(i + 1) % face.length]}`; if (sidesSeen.has(key)) return null; sidesSeen.add(key); }
  if (new Set(faces.map((face) => [...face].sort((a, b) => a - b).join())).size < faces.length) return null;
  return withLoose(packFaces(mesh.points, faces), mesh);
}

/** One loop around two that share a single run of sides; null when they touch elsewhere too. */
function join(a: readonly number[], b: readonly number[]): number[] | null {
  const place = new Map(b.map((p, i) => [p, i])), n = a.length, m = b.length, shared = a.map((p, i) => { const j = place.get(p), k = place.get(a[(i + 1) % n]); return j !== undefined && k !== undefined && (k + 1) % m === j; });
  const start = shared.findIndex((yes, i) => yes && !shared[(i + n - 1) % n]);
  if (start < 0) return null;
  let run = 0;
  while (run < n && shared[(start + run) % n]) run++;
  if (shared.filter(Boolean).length !== run) return null;
  // From the end of the run around a to its start, then around b back to the end.
  const loop: number[] = [];
  for (let i = 0; i <= n - run; i++) loop.push(a[(start + run + i) % n]);
  const from = place.get(a[start])!;
  for (let i = 1; i < m - run; i++) loop.push(b[(from + i) % m]);
  return loop.length > 2 && new Set(loop).size === loop.length ? loop : null;
}

// ---- Remesh by voxels -------------------------------------------------------------------------
const CORNERS: Vec3[] = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1, (i >> 1) & 1, i >> 2]);
/** The sides of a cube, as four corners in turn. */
const SIDES = [[0, 2, 6, 4], [1, 5, 7, 3], [0, 4, 5, 1], [2, 3, 7, 6], [0, 1, 3, 2], [4, 6, 7, 5]];
/**
 * Even quads around the inside of the piece: space is cut in cubes, and each cube the surface
 * crosses holds one point, or one for each sheet that crosses it, where the planes met along its
 * edges agree. Edges of the shape stay sharp, and parts that overlap become one.
 */
function voxels(mesh: PolyMesh, size: number): PolyMesh {
  if (!(size > 0)) refuse("The size must be more than zero.");
  const triangles = trianglesOf(mesh), turns = new Map<number, number>();
  for (const [a, b, c] of triangles) for (const [p, q] of [[a, b], [b, c], [c, a]]) turns.set(edgeId(p, q), (turns.get(edgeId(p, q)) ?? 0) + (p < q ? 1 : -1));
  if ([...turns.values()].some((sum) => sum)) refuse("This piece has gaps, so it has no inside. Close them in Edit mode, or use Retopology, which works on open surfaces.");
  const used = new Set(triangles.flat()), low: Vec3 = [Infinity, Infinity, Infinity], high: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of used) for (let k = 0; k < 3; k++) { low[k] = Math.min(low[k], mesh.points[p][k]); high[k] = Math.max(high[k], mesh.points[p][k]); }
  // The cubes are centred on the piece, but for a hair that keeps their corners off its faces and edges.
  const count = low.map((l, k) => Math.ceil((high[k] - l) / size) + 3), [nx, ny, nz] = count, origin = low.map((l, k) => (l + high[k]) / 2 - ((count[k] - 1) * size) / 2 + size * [1.93e-5, 1.37e-5, 2.71e-5][k]) as Vec3;
  if (nx * ny * nz > 24_000_000) refuse("That would make too many faces. Choose a larger size.");
  const at = (x: number, y: number, z: number) => x + nx * (y + ny * z), inside = new Uint8Array(nx * ny * nz), winding = new Int16Array(nx * ny * nz);
  // Along each row of cubes, in the three directions, the surface is crossed inwards and outwards.
  const hits = new Map<number, { t: number; triangle: number; into: boolean }[]>(), stride = [1, nx, nx * ny];
  triangles.forEach((triangle, index) => {
    const [A, B, C] = triangle.map((p) => mesh.points[p]);
    for (const axis of [0, 1, 2]) {
      const u = (axis + 1) % 3, w = (axis + 2) % 3, area = (B[u] - A[u]) * (C[w] - A[w]) - (B[w] - A[w]) * (C[u] - A[u]);
      if (!area) continue;
      const range = (k: number) => [Math.max(0, Math.ceil((Math.min(A[k], B[k], C[k]) - origin[k]) / size)), Math.min(count[k] - 1, Math.floor((Math.max(A[k], B[k], C[k]) - origin[k]) / size))];
      const [u0, u1] = range(u), [w0, w1] = range(w);
      for (let j = w0; j <= w1; j++) for (let i = u0; i <= u1; i++) {
        const pu = origin[u] + i * size, pw = origin[w] + j * size, side = (P: Vec3, Q: Vec3) => (P[u] - pu) * (Q[w] - pw) - (P[w] - pw) * (Q[u] - pu);
        const a = side(B, C) / area, b = side(C, A) / area, c = side(A, B) / area;
        if (a < 0 || b < 0 || c < 0) continue;
        const t = (a * A[axis] + b * B[axis] + c * C[axis] - origin[axis]) / size, before = Math.floor(t), cell = i * stride[u] + j * stride[w] + before * stride[axis], hit = { t: t - before, triangle: index, into: area < 0 }, id = cell * 3 + axis, list = hits.get(id);
        if (list) list.push(hit); else hits.set(id, [hit]);
        if (!axis) winding[cell + 1] += area > 0 ? -1 : 1;
      }
    }
  });
  let filled = 0;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0, sum = 0; x < nx; x++) { sum += winding[at(x, y, z)]; if (sum > 0) { inside[at(x, y, z)] = 1; filled++; } }
  if (!filled) refuse("Nothing is left at this size: the piece is thinner than its cubes, or its faces look inwards. Choose a smaller size.");
  // The sheets of the surface through a cube: its crossed edges, joined across its sides.
  const step = CORNERS.map(([x, y, z]) => at(x, y, z));
  const sheets = (cell: number): Map<number, number> => {
    const own = new Map<number, number>(), root = (e: number): number => { while (own.get(e) !== e) e = own.get(e)!; return e; };
    const meet = (e: number, f: number) => { for (const g of [e, f]) if (!own.has(g)) own.set(g, g); own.set(root(e), root(f)); };
    for (const side of SIDES) {
      const full = side.map((c) => inside[cell + step[c]]), crossed = [0, 1, 2, 3].filter((i) => full[i] !== full[(i + 1) % 4]), name = (i: number) => { const a = side[i], b = side[(i + 1) % 4]; return Math.min(a, b) * 8 + Math.max(a, b); };
      if (crossed.length === 2) meet(name(crossed[0]), name(crossed[1]));
      // With two full corners across from each other, each one is cut off by itself.
      else if (crossed.length === 4) for (const i of [0, 1, 2, 3]) if (full[i]) meet(name((i + 3) % 4), name(i));
    }
    return new Map([...own.keys()].map((e) => [e, root(e)]));
  };
  // Where a side is cut twice and both cuts belong to one sheet on either side, an edge would hold four faces: one corner is filled.
  for (let again = true, round = 0; again && round < 50; round++) {
    again = false;
    for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) for (const [side, back] of [[1, [1, 0, 0]], [3, [0, 1, 0]], [5, [0, 0, 1]]] as [number, Vec3][]) {
      const cell = at(x, y, z), loop = SIDES[side], full = loop.map((c) => inside[cell + step[c]]);
      if (full[0] !== full[2] || full[1] !== full[3] || full[0] === full[1] || x + back[0] > nx - 2 || y + back[1] > ny - 2 || z + back[2] > nz - 2) continue;
      const one = (from: number, corners: readonly number[]) => { const found = sheets(from), roots = corners.map((c, i) => { const d = corners[(i + 1) % 4]; return found.get(Math.min(c, d) * 8 + Math.max(c, d)); }); return new Set(roots).size === 1; };
      const shift = back[0] + 2 * back[1] + 4 * back[2];
      if (one(cell, loop) && one(cell + at(...back), loop.map((c) => c - shift))) { inside[cell + step[loop[full[0] ? 1 : 0]]] = 1; again = true; }
    }
  }
  const surface = new Surface(mesh.points, triangles), normals = triangles.map((_, i) => surface.normal(i)), points: Vec3[] = [], faces: number[][] = [], named = new Map<number, Map<number, number>>(), met = new Map<number, { place: Vec3; normal: Vec3 }>();
  const place = (x: number, y: number, z: number): Vec3 => [origin[0] + x * size, origin[1] + y * size, origin[2] + z * size];
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const cell = at(x, y, z), full = inside[cell];
    if (step.every((s) => inside[cell + s] === full)) continue;
    const own = sheets(cell), groups = new Map<number, number[]>(), names = new Map<number, number>();
    for (const [edge, root] of own) { const list = groups.get(root); if (list) list.push(edge); else groups.set(root, [edge]); }
    for (const edges of groups.values()) {
      const crossed = edges.map((edge) => {
        const a = CORNERS[edge >> 3], b = CORNERS[edge & 7], id = (cell + step[edge >> 3]) * 3 + (b[0] - a[0] ? 0 : b[1] - a[1] ? 1 : 2);
        let hit = met.get(id);
        if (!hit) { const from = place(x + a[0], y + a[1], z + a[2]), to = place(x + b[0], y + b[1], z + b[2]); const list = hits.get(id) ?? [], into = !inside[cell + step[edge >> 3]], own = list.find((h) => h.into === into) ?? list[0]; hit = own ? { place: add(from, times(minus(to, from), own.t)), normal: normals[own.triangle] } : crossing(surface, from, to); met.set(id, hit); }
        return hit;
      });
      const mean = times(crossed.reduce<Vec3>((sum, hit) => add(sum, hit.place), [0, 0, 0]), 1 / crossed.length), m = [0.004, 0, 0, 0.004, 0, 0.004], v: Vec3 = [0, 0, 0];
      for (const { place: p, normal: n } of crossed) { const d = dot(n, minus(p, mean)); [n[0] * n[0], n[0] * n[1], n[0] * n[2], n[1] * n[1], n[1] * n[2], n[2] * n[2]].forEach((value, i) => (m[i] += value)); n.forEach((value, i) => (v[i] += value * d)); }
      const base = place(x, y, z), found = add(mean, solve3(m, v) ?? [0, 0, 0]), point = points.push(found.map((value, k) => Math.min(base[k] + size, Math.max(base[k], value))) as Vec3) - 1;
      for (const edge of edges) names.set(edge, point);
    }
    named.set(cell, names);
    if (points.length > MOST_FACES * 1.1) refuse("That would make too many faces. Choose a larger size.");
  }
  // Around each crossed edge of the grid, the four cubes that share it give one quad.
  for (const cell of named.keys()) for (const axis of [0, 1, 2]) {
    const u = (axis + 1) % 3, w = (axis + 2) % 3, along = 1 << axis, a = inside[cell], b = inside[cell + step[along]];
    if (a === b) continue;
    const quad = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => { const corner = (i << u) | (j << w); return named.get(cell - step[corner])!.get(corner * 8 + (corner | along))!; });
    faces.push(a ? quad : quad.reverse());
  }
  return withLoose({ points, faces }, mesh);
}
/** The nearest place of the surface, for the rare edge that no row saw crossed. */
function crossing(surface: Surface, from: Vec3, to: Vec3): { place: Vec3; normal: Vec3 } {
  const near = surface.nearest(times(add(from, to), 0.5));
  return { place: near.place, normal: surface.normal(near.triangle) };
}
