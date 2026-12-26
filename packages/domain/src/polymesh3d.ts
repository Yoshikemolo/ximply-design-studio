import type { Vec3 } from "./scene3d";

/**
 * A mesh made of faces of any number of sides, as Blender and the Editable Poly of 3ds Max keep
 * it (ADR-0045, SC-0188). Faces are loops of point numbers, counter-clockwise seen from outside.
 * Edges holds only the loose ones: lines that no face uses. A point may also stand alone.
 */
export interface PolyMesh { points: Vec3[]; faces: number[][]; edges: [number, number][] }
/** A changed mesh, and the points and faces a person goes on working with. */
export interface PolyEdit { mesh: PolyMesh; points: number[]; faces: number[] }
/** Why something cannot be done, as text for the person. */
export class PolyError extends Error {}
const refuse = (why: string): never => { throw new PolyError(why); };

// ---- Vectors ----------------------------------------------------------------------------------
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => { const size = length(a); return size > 0 ? times(a, 1 / size) : [0, 0, 0]; };
const middle = (points: readonly Vec3[]): Vec3 => times(points.reduce<Vec3>(add, [0, 0, 0]), 1 / Math.max(1, points.length));

// ---- Reading a mesh ---------------------------------------------------------------------------
export const edgeKey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
const ends = (key: string) => key.split(",").map(Number) as [number, number];
const sides = (face: readonly number[]): [number, number][] => face.map((a, i) => [a, face[(i + 1) % face.length]]);
/** The faces along each edge that some face uses. */
export function edgeFaces(mesh: PolyMesh): Map<string, number[]> {
  const uses = new Map<string, number[]>();
  mesh.faces.forEach((face, at) => { for (const [a, b] of sides(face)) { const key = edgeKey(a, b), list = uses.get(key); if (list) list.push(at); else uses.set(key, [at]); } });
  return uses;
}
/** Every edge, of faces and loose. */
export const allEdges = (mesh: PolyMesh): [number, number][] => [...[...edgeFaces(mesh).keys()].map(ends), ...mesh.edges];
/** Twice the area of a loop along its direction, which holds for loops that are not quite flat. */
function areaVector(points: readonly Vec3[], face: readonly number[]): Vec3 {
  let sum: Vec3 = [0, 0, 0];
  for (const [a, b] of sides(face)) sum = add(sum, cross(minus(points[a], points[face[0]]), minus(points[b], points[face[0]])));
  return sum;
}
export const faceNormal = (mesh: PolyMesh, face: number): Vec3 => unit(areaVector(mesh.points, mesh.faces[face]));
/** Loops of the directed sides given, each continuing where the last ended; null when they fork. */
function loopsOf(directed: readonly [number, number][]): { loops: number[][]; open: number[][] } | null {
  const next = new Map<number, number>(), into = new Set<number>();
  for (const [a, b] of directed) { if (next.has(a) || into.has(b)) return null; next.set(a, b); into.add(b); }
  const loops: number[][] = [], open: number[][] = [];
  const walk = (start: number) => { const path = [start]; let at = next.get(start); next.delete(start); while (at !== undefined && at !== start) { path.push(at); const after = next.get(at); next.delete(at); at = after; } return { path, closed: at === start }; };
  for (const start of [...next.keys()]) if (next.has(start) && !into.has(start)) open.push(walk(start).path);
  for (const start of [...next.keys()]) if (next.has(start)) loops.push(walk(start).path);
  return { loops, open };
}
/** The holes and rims of a mesh: loops of edges that only one face uses, as a face that fills them would run. */
export function borders(mesh: PolyMesh): number[][] {
  const uses = edgeFaces(mesh), open = mesh.faces.flatMap((face) => sides(face).filter(([a, b]) => uses.get(edgeKey(a, b))!.length === 1).map(([a, b]): [number, number] => [b, a]));
  return loopsOf(open)?.loops ?? [];
}
/** Whether every edge joins exactly two faces that run along it in opposite directions, so that the mesh has an inside. */
export function isClosed(mesh: PolyMesh): boolean {
  const directed = new Set<string>();
  for (const face of mesh.faces) for (const [a, b] of sides(face)) { const key = `${a}>${b}`; if (directed.has(key)) return false; directed.add(key); }
  return mesh.faces.length > 0 && !mesh.edges.length && [...directed].every((key) => { const [a, b] = key.split(">"); return directed.has(`${b}>${a}`); });
}
/** The points joined to some others by edges: an element, as 3ds Max names it. */
export function element(mesh: PolyMesh, from: readonly number[]): number[] {
  const near = new Map<number, number[]>();
  for (const [a, b] of allEdges(mesh)) { near.set(a, [...(near.get(a) ?? []), b]); near.set(b, [...(near.get(b) ?? []), a]); }
  const seen = new Set(from), queue = [...from];
  while (queue.length) for (const other of near.get(queue.pop()!) ?? []) if (!seen.has(other)) { seen.add(other); queue.push(other); }
  return [...seen].sort((a, b) => a - b);
}
/** Whether data of a mesh holds together: finite points, faces of three different points or more, edges between two. */
export function validPolyMesh(mesh: PolyMesh): boolean {
  const known = (i: number) => Number.isInteger(i) && i >= 0 && i < mesh.points.length;
  return mesh.points.every((p) => p.length === 3 && p.every(Number.isFinite)) && mesh.faces.every((face) => face.length > 2 && face.every(known) && new Set(face).size === face.length)
    && mesh.edges.every(([a, b]) => known(a) && known(b) && a !== b);
}

// ---- Rebuilding -------------------------------------------------------------------------------
/**
 * Points renamed, and what that makes empty taken away: sides of no length, faces of fewer than
 * three points, repeated faces, and loose edges that are repeated or that a face now has.
 * Points nothing uses go only when `drop` says so, since a point may stand alone on purpose.
 */
function rebuild(points: readonly Vec3[], faces: readonly (readonly number[])[], edges: readonly (readonly [number, number])[], rename: (i: number) => number, drop: (i: number) => boolean): { mesh: PolyMesh; point: (i: number) => number; face: (i: number) => number } {
  const faceAt: number[] = [], kept: number[][] = [], names = new Set<string>();
  faces.forEach((face, at) => {
    const loop = face.map(rename).filter((id, i, all) => id !== all[(i + all.length - 1) % all.length]);
    const name = [...loop].sort((a, b) => a - b).join();
    // A loop that meets itself would be two faces joined at a point: it is not one face any more.
    if (loop.length < 3 || new Set(loop).size !== loop.length || names.has(name)) { faceAt.push(-1); return; }
    names.add(name); faceAt.push(kept.length); kept.push(loop);
  });
  const taken = new Set(kept.flatMap((face) => sides(face).map(([a, b]) => edgeKey(a, b)))), lines: [number, number][] = [];
  for (const [a, b] of edges) { const p = rename(a), q = rename(b), key = edgeKey(p, q); if (p !== q && !taken.has(key)) { taken.add(key); lines.push([p, q]); } }
  const used = new Set([...kept.flat(), ...lines.flat()]), place = new Map<number, number>(), out: Vec3[] = [];
  points.forEach((point, i) => { if (rename(i) === i && (used.has(i) || !drop(i))) { place.set(i, out.length); out.push([...point]); } });
  const put = (i: number) => place.get(i)!;
  return { mesh: { points: out, faces: kept.map((face) => face.map(put)), edges: lines.map(([a, b]) => [put(a), put(b)]) }, point: (i) => place.get(rename(i)) ?? -1, face: (i) => faceAt[i] };
}
const same = (i: number) => i, keep = () => false;
const present = (list: readonly number[]) => [...new Set(list)].filter((i) => i >= 0);
const copy = (mesh: PolyMesh): PolyMesh => ({ points: mesh.points.map((p) => [...p] as Vec3), faces: mesh.faces.map((f) => [...f]), edges: mesh.edges.map(([a, b]) => [a, b]) });

// ---- From and to triangles --------------------------------------------------------------------
/**
 * Polygons from the triangles a scene stores: corners at the same place become one point, and
 * triangles in one plane become the face they were drawn from. A stretch of paired triangles that
 * form parallelograms stays as a grid of quadrilaterals; another flat stretch becomes one face when
 * its outline is one loop; a flat face with a hole stays in triangles.
 */
export function fromTriangles(positions: ArrayLike<number>, index: ArrayLike<number>, tolerance = 1e-5): PolyMesh {
  const low: Vec3 = [Infinity, Infinity, Infinity], high: Vec3 = [-Infinity, -Infinity, -Infinity], count = Math.floor(positions.length / 3);
  for (let i = 0; i < count * 3; i++) { low[i % 3] = Math.min(low[i % 3], positions[i]); high[i % 3] = Math.max(high[i % 3], positions[i]); }
  const reach = Math.max(1e-12, (count ? length(minus(high, low)) : 0) * tolerance), at: Vec3[] = Array.from({ length: count }, (_, i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]);
  const { rename } = clusters(at, at.map((_, i) => i), reach), triangles: number[][] = [];
  for (let i = 0; i + 2 < index.length; i += 3) {
    const loop = [rename(index[i]), rename(index[i + 1]), rename(index[i + 2])];
    if (new Set(loop).size === 3) triangles.push(loop);
  }
  const base: PolyMesh = { points: at, faces: triangles, edges: [] }, normals = triangles.map((_, i) => faceNormal(base, i)), uses = edgeFaces(base);
  // Two triangles are one plane when neither is a sliver and they face the same way.
  const flat = (a: number, b: number) => dot(normals[a], normals[b]) > 1 - 1e-6;
  const region = new Int32Array(triangles.length).fill(-1), regions: number[][] = [];
  triangles.forEach((_, start) => {
    if (region[start] >= 0) return;
    const members = [start]; region[start] = regions.length;
    for (let i = 0; i < members.length; i++) for (const [a, b] of sides(triangles[members[i]])) {
      const both = uses.get(edgeKey(a, b))!;
      // Compared with the first triangle, so that a gentle curve is not taken for one plane.
      if (both.length === 2) for (const other of both) if (region[other] < 0 && flat(start, other)) { region[other] = regions.length; members.push(other); }
    }
    regions.push(members);
  });
  const faces = regions.flatMap((members) => members.length === 1 ? [triangles[members[0]]] : parallelograms(at, triangles, members, uses) ?? outline(triangles, members, uses) ?? members.map((i) => triangles[i]));
  return rebuild(at, faces, [], rename, () => true).mesh;
}
function parallelograms(points: readonly Vec3[], triangles: readonly number[][], members: readonly number[], uses: ReadonlyMap<string, number[]>): number[][] | null {
  const left = new Set(members), quads: number[][] = [];
  const join = (a: number, b: number): number[] | null => {
    const lone = triangles[b].find((p) => !triangles[a].includes(p))!, cut = triangles[a].findIndex((p) => !triangles[b].includes(p)), [p, q, r] = [0, 1, 2].map((k) => triangles[a][(cut + k) % 3]);
    // p is opposite the shared side q to r: the fourth corner of a parallelogram is q + r - p.
    const gap = length(minus(points[lone], minus(add(points[q], points[r]), points[p])));
    return gap <= 1e-4 * length(minus(points[q], points[r])) ? [p, q, lone, r] : null;
  };
  for (const at of members) {
    if (!left.has(at)) continue;
    const found = sides(triangles[at]).flatMap(([a, b]) => uses.get(edgeKey(a, b))!.filter((other) => other !== at && left.has(other)).map((other) => ({ other, size: length(minus(points[a], points[b])), quad: join(at, other) }))).filter((item) => item.quad)
      .sort((a, b) => b.size - a.size)[0];
    if (!found) return null;
    left.delete(at); left.delete(found.other); quads.push(found.quad!);
  }
  return quads;
}
/** The one loop around some faces, or null when they have holes, meet at a point or enclose points. The middle of a fan, as in the cap of a cylinder, is not a point anybody drew: it goes. */
function outline(faces: readonly (readonly number[])[], members: readonly number[], uses: ReadonlyMap<string, number[]>): number[][] | null {
  const inside = new Set(members), rim = members.flatMap((at) => sides(faces[at]).filter(([a, b]) => uses.get(edgeKey(a, b))!.filter((other) => inside.has(other)).length === 1));
  const found = loopsOf(rim);
  if (!found || found.open.length || found.loops.length !== 1 || found.loops[0].length < 3) return null;
  const on = new Set(found.loops[0]);
  const within = new Set(members.flatMap((at) => faces[at].filter((p) => !on.has(p))));
  return !within.size || (within.size === 1 && members.length > 4 && members.every((at) => faces[at].some((p) => within.has(p)))) ? found.loops : null;
}
/**
 * A face as triangles that use every one of its points, even those along a straight side: a point
 * left out would open a crack beside the next face. Ears are clipped on the plane of the face.
 */
export function triangulate(mesh: PolyMesh, face: number): number[][] {
  const loop = [...mesh.faces[face]], out: number[][] = [], n = faceNormal(mesh, face);
  if (loop.length === 3) return [loop];
  const axis = Math.abs(n[0]) > Math.abs(n[1]) ? (Math.abs(n[0]) > Math.abs(n[2]) ? 0 : 2) : Math.abs(n[1]) > Math.abs(n[2]) ? 1 : 2, turn = n[axis] < 0 ? -1 : 1;
  const flat = new Map(loop.map((i) => { const p = mesh.points[i]; return [i, axis === 0 ? [p[1] * turn, p[2]] : axis === 1 ? [p[2] * turn, p[0]] : [p[0] * turn, p[1]]] as const; }));
  const area = (a: number, b: number, c: number) => { const [p, q, r] = [flat.get(a)!, flat.get(b)!, flat.get(c)!]; return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); };
  const size = Math.max(...loop.map((a, i) => { const p = flat.get(a)!, q = flat.get(loop[(i + 1) % loop.length])!; return (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2; })), none = size * 1e-12;
  while (loop.length > 3) {
    let best = -1, fair = -Infinity;
    for (let i = 0; i < loop.length; i++) {
      const [a, b, c] = [loop[(i + loop.length - 1) % loop.length], loop[i], loop[(i + 1) % loop.length]], own = area(a, b, c);
      if (own <= none || loop.some((p) => p !== a && p !== b && p !== c && area(a, b, p) >= -none && area(b, c, p) >= -none && area(c, a, p) >= -none)) continue;
      const [p, q, r] = [flat.get(a)!, flat.get(b)!, flat.get(c)!], longest = Math.max((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2, (q[0] - r[0]) ** 2 + (q[1] - r[1]) ** 2, (r[0] - p[0]) ** 2 + (r[1] - p[1]) ** 2);
      if (own / longest > fair) { fair = own / longest; best = i; }
    }
    // A loop that crosses itself has no ear left: any corner is cut, so that no side is lost.
    const i = best < 0 ? 0 : best;
    out.push([loop[(i + loop.length - 1) % loop.length], loop[i], loop[(i + 1) % loop.length]]);
    loop.splice(i, 1);
  }
  return [...out, loop];
}
/**
 * What draws a mesh: each face has corners of its own, with the normal of the faces around the
 * point that turn less than `angle` degrees from it, so gentle bends look smooth and sharp ones do
 * not. `faceOf` names the face of each triangle, and `lines` holds every edge as two ends.
 */
export function drawn(mesh: PolyMesh, angle = 30): { positions: Float32Array; normals: Float32Array; indices: Uint32Array; faceOf: Uint32Array; lines: Float32Array } {
  const positions: number[] = [], normals: number[] = [], indices: number[] = [], faceOf: number[] = [], limit = Math.cos((angle * Math.PI) / 180) - 1e-9;
  const weights = mesh.faces.map((face) => areaVector(mesh.points, face)), units = weights.map(unit), around = mesh.points.map((): number[] => []);
  mesh.faces.forEach((face, at) => { for (const p of face) around[p].push(at); });
  mesh.faces.forEach((face, at) => {
    const first = positions.length / 3, place = new Map(face.map((p, i) => [p, first + i]));
    for (const p of face) {
      const normal = unit(around[p].filter((other) => other === at || dot(units[other], units[at]) >= limit).reduce<Vec3>((sum, other) => add(sum, weights[other]), [0, 0, 0]));
      positions.push(...mesh.points[p]); normals.push(...normal);
    }
    for (const triangle of triangulate(mesh, at)) { indices.push(...triangle.map((p) => place.get(p)!)); faceOf.push(at); }
  });
  return { positions: Float32Array.from(positions), normals: Float32Array.from(normals), indices: Uint32Array.from(indices), faceOf: Uint32Array.from(faceOf), lines: Float32Array.from(allEdges(mesh).flatMap(([a, b]) => [...mesh.points[a], ...mesh.points[b]])) };
}

// ---- Points -----------------------------------------------------------------------------------
/** Points moved by a matrix in the order of columns, as the handles of the workspace give it. */
export function movePoints(mesh: PolyMesh, chosen: readonly number[], m: readonly number[]): PolyMesh {
  const set = new Set(chosen);
  return { ...mesh, points: mesh.points.map((p, i) => set.has(i) ? [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]] : p) };
}
/** Groups of points nearer than a distance, each named by its first one; found through a grid. */
function clusters(points: readonly Vec3[], chosen: readonly number[], distance: number): { rename: (i: number) => number; groups: number[][] } {
  const cells = new Map<string, number[]>(), heads = new Map<number, number>(), groups = new Map<number, number[]>(), cell = (p: Vec3) => p.map((v) => Math.floor(v / distance));
  for (const i of chosen) {
    const [x, y, z] = cell(points[i]);
    let head = i;
    search: for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) for (const other of cells.get(`${x + dx},${y + dy},${z + dz}`) ?? []) if (length(minus(points[other], points[i])) <= distance) { head = other; break search; }
    heads.set(i, head);
    if (head === i) { const name = `${x},${y},${z}`; cells.set(name, [...(cells.get(name) ?? []), i]); groups.set(i, [i]); } else groups.get(head)!.push(i);
  }
  return { rename: (i) => heads.get(i) ?? i, groups: [...groups.values()].filter((group) => group.length > 1) };
}
/** Sews points into one: at their centre, or where the first or the last chosen stands. */
export function merge(mesh: PolyMesh, chosen: readonly number[], where: "centre" | "first" | "last"): PolyEdit {
  const list = present(chosen);
  if (list.length < 2) refuse("Choose two points or more to sew them.");
  const set = new Set(list), head = list[0], points = mesh.points.map((p) => [...p] as Vec3);
  points[head] = where === "centre" ? middle(list.map((i) => mesh.points[i])) : [...mesh.points[where === "first" ? head : list.at(-1)!]];
  const next = rebuild(points, mesh.faces, mesh.edges, (i) => (set.has(i) ? head : i), keep);
  return { mesh: next.mesh, points: [next.point(head)], faces: [] };
}
/** Sews each group of chosen points that lie within a distance, at the centre of the group. */
export function mergeNear(mesh: PolyMesh, chosen: readonly number[], distance: number): PolyEdit {
  if (!(distance > 0)) refuse("The distance must be more than zero.");
  const { rename, groups } = clusters(mesh.points, present(chosen), distance), points = mesh.points.map((p) => [...p] as Vec3);
  for (const group of groups) points[group[0]] = middle(group.map((i) => mesh.points[i]));
  const next = rebuild(points, mesh.faces, mesh.edges, rename, keep);
  return { mesh: next.mesh, points: present(chosen.map(next.point)), faces: [] };
}
/** An edge between two points, or a face cut in two between them when they are corners of the same one. */
export function connect(mesh: PolyMesh, a: number, b: number): PolyEdit {
  if (a === b) refuse("Choose two points to connect.");
  if (allEdges(mesh).some(([p, q]) => edgeKey(p, q) === edgeKey(a, b))) refuse("These points are connected already.");
  const at = mesh.faces.findIndex((face) => face.includes(a) && face.includes(b)), next = copy(mesh);
  if (at < 0) { next.edges.push([a, b]); return { mesh: next, points: [a, b], faces: [] }; }
  const face = mesh.faces[at], from = face.indexOf(a), loop = [...face.slice(from), ...face.slice(0, from)], cut = loop.indexOf(b);
  next.faces.splice(at, 1, loop.slice(0, cut + 1), [...loop.slice(cut), a]);
  return { mesh: next, points: [a, b], faces: [at, at + 1] };
}
/** Fills with an edge between two points, or a face around three or more: along their edges when they close a loop, or in turn about their middle. */
export function fill(mesh: PolyMesh, chosen: readonly number[]): PolyEdit {
  const list = present(chosen);
  if (list.length < 2) refuse("Choose two points for an edge, or three or more for a face.");
  if (list.length === 2) return connect(mesh, list[0], list[1]);
  const set = new Set(list), uses = edgeFaces(mesh), name = [...list].sort((p, q) => p - q).join();
  if (mesh.faces.some((face) => [...face].sort((p, q) => p - q).join() === name)) refuse("There is a face between these points already.");
  // Edges that can still take a face: loose ones and those of a single face.
  const free = [...mesh.edges, ...[...uses].filter(([, faces]) => faces.length === 1).map(([key]) => ends(key))].filter(([a, b]) => set.has(a) && set.has(b));
  let loop = around(list, free);
  if (!loop) {
    const centre = middle(list.map((i) => mesh.points[i])), out = list.map((i) => minus(mesh.points[i], centre));
    let normal: Vec3 = [0, 0, 0];
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) { const c = cross(out[i], out[j]); normal = add(normal, dot(c, normal) < 0 ? times(c, -1) : c); }
    if (length(normal) <= 1e-12 * Math.max(...out.map((v) => dot(v, v)))) refuse("These points lie on one line: they cannot hold a face.");
    const n = unit(normal), x = unit(out.find((v) => length(cross(v, n)) > 0)!), y = cross(n, x);
    loop = list.map((i, k) => ({ i, turn: Math.atan2(dot(out[k], y), dot(out[k], x)) })).sort((p, q) => p.turn - q.turn).map((item) => item.i);
  }
  for (const [a, b] of sides(loop)) if ((uses.get(edgeKey(a, b))?.length ?? 0) > 1) refuse("An edge between these points has a face on both sides already.");
  // The new face runs against its neighbours, so that they look out the same way.
  const directed = new Set(mesh.faces.flatMap((face) => sides(face).map(([a, b]) => `${a}>${b}`)));
  const against = sides(loop).filter(([a, b]) => directed.has(`${a}>${b}`)).length, along = sides(loop).filter(([a, b]) => directed.has(`${b}>${a}`)).length;
  if (against > along) loop.reverse();
  const next = rebuild(mesh.points, [...mesh.faces, loop], mesh.edges, same, keep);
  return { mesh: next.mesh, points: list, faces: [next.mesh.faces.length - 1] };
}
/** The points in order around one loop that goes through all of them, or null. */
function around(list: readonly number[], edges: readonly (readonly [number, number])[]): number[] | null {
  const near = new Map(list.map((i) => [i, [] as number[]]));
  for (const [a, b] of edges) { near.get(a)!.push(b); near.get(b)!.push(a); }
  if ([...near.values()].some((found) => found.length !== 2)) return null;
  const loop = [list[0]];
  for (let from = -1, at = list[0]; ; ) { const next = near.get(at)!.find((i) => i !== from)!; from = at; at = next; if (at === list[0]) break; loop.push(at); }
  return loop.length === list.length ? loop : null;
}

// ---- Extruding, insetting and dividing --------------------------------------------------------
/** Each point pulls out a new one joined to it by an edge: how a line is drawn point by point. The new points start where the old ones are, moved by `by`. */
export function extrudePoints(mesh: PolyMesh, chosen: readonly number[], by: Vec3 = [0, 0, 0]): PolyEdit {
  const next = copy(mesh), list = present(chosen);
  if (!list.length) refuse("Choose something to extrude first.");
  const made = list.map((i) => { next.points.push(add(mesh.points[i], by)); next.edges.push([i, next.points.length - 1]); return next.points.length - 1; });
  return { mesh: next, points: made, faces: [] };
}
/** Each edge pulls out a face with four sides; edges that share a point share the new one too. */
export function extrudeEdges(mesh: PolyMesh, chosen: readonly (readonly [number, number])[], by: Vec3 = [0, 0, 0]): PolyEdit {
  if (!chosen.length) refuse("Choose something to extrude first.");
  const points = mesh.points.map((p) => [...p] as Vec3), made = new Map<number, number>(), directed = new Set(mesh.faces.flatMap((face) => sides(face).map(([a, b]) => `${a}>${b}`)));
  const pull = (i: number) => { let to = made.get(i); if (to === undefined) { to = points.length; points.push(add(mesh.points[i], by)); made.set(i, to); } return to; };
  const walls = chosen.map(([p, q]) => { const [a, b] = directed.has(`${p}>${q}`) ? [q, p] : [p, q]; return [a, b, pull(b), pull(a)]; });
  const next = rebuild(points, [...mesh.faces, ...walls], mesh.edges, same, keep);
  return { mesh: next.mesh, points: [...made.values()], faces: [] };
}
/**
 * Faces pulled out as one, with walls around each stretch of them. Faces that nothing else holds,
 * such as a sheet, leave themselves behind turned over, so that the result is a closed solid.
 */
export function extrudeFaces(mesh: PolyMesh, chosen: readonly number[], by: Vec3 = [0, 0, 0]): PolyEdit {
  const list = present(chosen), uses = edgeFaces(mesh), points = mesh.points.map((p) => [...p] as Vec3), faces: number[][] = mesh.faces.map((face) => [...face]), extra: number[][] = [], moved: number[] = [];
  if (!list.length) refuse("Choose something to extrude first.");
  for (const members of stretches(mesh, list, uses)) {
    const inside = new Set(members), rim = members.flatMap((at) => sides(mesh.faces[at]).filter(([a, b]) => uses.get(edgeKey(a, b))!.filter((other) => inside.has(other)).length === 1));
    // A whole closed element has nothing to pull walls from: it only moves.
    const alone = rim.length > 0 && rim.every(([a, b]) => uses.get(edgeKey(a, b))!.length === 1), made = new Map<number, number>();
    const held = new Set(alone ? members.flatMap((at) => mesh.faces[at]) : rim.flat());
    for (const p of new Set(members.flatMap((at) => mesh.faces[at]))) {
      if (held.has(p)) { made.set(p, points.length); points.push(add(mesh.points[p], by)); } else { made.set(p, p); points[p] = add(mesh.points[p], by); }
    }
    for (const at of members) { faces[at] = mesh.faces[at].map((p) => made.get(p)!); if (alone) extra.push([...mesh.faces[at]].reverse()); }
    for (const [a, b] of rim) extra.push([a, b, made.get(b)!, made.get(a)!]);
    moved.push(...made.values());
  }
  return { mesh: { points, faces: [...faces, ...extra], edges: mesh.edges.map(([a, b]) => [a, b]) }, points: present(moved), faces: list };
}
/** The chosen faces in groups joined by their edges. */
function stretches(mesh: PolyMesh, chosen: readonly number[], uses: ReadonlyMap<string, number[]>): number[][] {
  const left = new Set(chosen), out: number[][] = [];
  for (const start of chosen) {
    if (!left.delete(start)) continue;
    const members = [start];
    for (let i = 0; i < members.length; i++) for (const [a, b] of sides(mesh.faces[members[i]])) for (const other of uses.get(edgeKey(a, b))!) if (left.delete(other)) members.push(other);
    out.push(members);
  }
  return out;
}
/** Each face gets a smaller one inside it, its sides the same distance in, and a ring of faces between both. */
export function inset(mesh: PolyMesh, chosen: readonly number[], amount: number): PolyEdit {
  if (!chosen.length) refuse("Choose a face to inset first.");
  if (!(amount > 0)) refuse("The distance must be more than zero.");
  const next = copy(mesh), made: number[] = [];
  for (const at of present(chosen)) {
    const face = mesh.faces[at], n = faceNormal(mesh, at), size = face.length;
    const inward = face.map((p, i) => unit(cross(n, minus(mesh.points[face[(i + 1) % size]], mesh.points[p]))));
    const inner = face.map((p, i) => { const before = inward[(i + size - 1) % size], after = inward[i]; return add(mesh.points[p], times(add(before, after), amount / Math.max(1e-6, 1 + dot(before, after)))); });
    // A side that has turned round means that the inset went past the middle of the face.
    if (inner.some((p, i) => dot(minus(inner[(i + 1) % size], p), minus(mesh.points[face[(i + 1) % size]], mesh.points[face[i]])) <= 0)) refuse("The distance is too large for this face.");
    const ids = inner.map((p) => next.points.push(p) - 1);
    next.faces[at] = ids; made.push(...ids);
    sides(face).forEach(([a, b], i) => next.faces.push([a, b, ids[(i + 1) % size], ids[i]]));
  }
  return { mesh: next, points: made, faces: present(chosen) };
}
/** New points along edges, evenly spaced; every face beside an edge takes them, so no crack opens. */
export function divideEdges(mesh: PolyMesh, chosen: readonly (readonly [number, number])[], cuts = 1): PolyEdit {
  if (!chosen.length) refuse("Choose an edge to divide first.");
  if (!Number.isInteger(cuts) || cuts < 1 || cuts > 100) refuse("An edge takes from 1 to 100 new points.");
  const next = copy(mesh), along = new Map<string, number[]>();
  for (const [p, q] of chosen) {
    const key = edgeKey(p, q), [a, b] = ends(key);
    if (!along.has(key)) along.set(key, Array.from({ length: cuts }, (_, i) => next.points.push(add(times(mesh.points[a], 1 - (i + 1) / (cuts + 1)), times(mesh.points[b], (i + 1) / (cuts + 1)))) - 1));
  }
  const between = (a: number, b: number) => { const found = along.get(edgeKey(a, b)) ?? []; return a < b ? found : [...found].reverse(); };
  next.faces = mesh.faces.map((face) => sides(face).flatMap(([a, b]) => [a, ...between(a, b)]));
  next.edges = mesh.edges.flatMap(([a, b]) => { const path = [a, ...between(a, b), b]; return path.slice(1).map((p, i): [number, number] => [path[i], p]); });
  return { mesh: next, points: [...along.values()].flat(), faces: [] };
}
/** Each face becomes one face with four sides for each of its corners, meeting at its middle. */
export function subdivideFaces(mesh: PolyMesh, chosen: readonly number[]): PolyEdit {
  const list = present(chosen);
  if (!list.length) refuse("Choose a face to subdivide first.");
  const cut = divideEdges(mesh, list.flatMap((at) => sides(mesh.faces[at]))), next = cut.mesh, made: number[] = [], extra: number[][] = [];
  for (const at of list) {
    const loop = next.faces[at], own = new Set(mesh.faces[at]), centre = next.points.push(middle(mesh.faces[at].map((p) => mesh.points[p]))) - 1;
    const quads = loop.flatMap((p, i) => (own.has(p) ? [[p, loop[(i + 1) % loop.length], centre, loop[(i + loop.length - 1) % loop.length]]] : []));
    next.faces[at] = quads[0]; made.push(at);
    for (const quad of quads.slice(1)) { made.push(next.faces.length + extra.length); extra.push(quad); }
  }
  next.faces.push(...extra);
  return { mesh: next, points: present(made.flatMap((at) => next.faces[at])), faces: made };
}

// ---- Taking away and apart --------------------------------------------------------------------
/** Deletes points with everything that uses them. */
export function deletePoints(mesh: PolyMesh, chosen: readonly number[]): PolyMesh {
  const gone = new Set(chosen), clear = (list: readonly number[]) => !list.some((p) => gone.has(p));
  // Points that lose their last face or edge this way go too, as in Blender; those that stood alone stay.
  const lost = new Set([...mesh.faces, ...mesh.edges].filter((list) => !clear(list)).flat());
  return rebuild(mesh.points, mesh.faces.filter(clear), mesh.edges.filter(clear), same, (p) => gone.has(p) || lost.has(p)).mesh;
}
/** Deletes edges with the faces beside them, and the points nothing uses any more. */
export function deleteEdges(mesh: PolyMesh, chosen: readonly (readonly [number, number])[]): PolyMesh {
  const gone = new Set(chosen.map(([a, b]) => edgeKey(a, b))), lost = new Set(chosen.flat());
  const faces = mesh.faces.filter((face) => { const hit = sides(face).some(([a, b]) => gone.has(edgeKey(a, b))); if (hit) face.forEach((p) => lost.add(p)); return !hit; });
  return rebuild(mesh.points, faces, mesh.edges.filter(([a, b]) => !gone.has(edgeKey(a, b))), same, (p) => lost.has(p)).mesh;
}
/** Deletes faces, leaving a hole, and the points nothing uses any more. */
export function deleteFaces(mesh: PolyMesh, chosen: readonly number[]): PolyMesh {
  const gone = new Set(chosen), lost = new Set(chosen.flatMap((at) => mesh.faces[at] ?? []));
  return rebuild(mesh.points, mesh.faces.filter((_, at) => !gone.has(at)), mesh.edges, same, (p) => lost.has(p)).mesh;
}
/** Faces side by side become one, without the edges and points between them. */
export function dissolveFaces(mesh: PolyMesh, chosen: readonly number[]): PolyEdit {
  const list = present(chosen), uses = edgeFaces(mesh), faces: (readonly number[])[] = [...mesh.faces], joined: number[] = [], lost = new Set<number>();
  if (list.length < 2) refuse("Choose two faces or more, side by side.");
  for (const members of stretches(mesh, list, uses)) {
    if (members.length < 2) { joined.push(members[0]); continue; }
    const inside = new Set(members), rim = members.flatMap((at) => sides(mesh.faces[at]).filter(([a, b]) => uses.get(edgeKey(a, b))!.filter((other) => inside.has(other)).length === 1)), found = loopsOf(rim);
    if (!found || found.open.length || found.loops.length !== 1 || found.loops[0].length < 3) refuse("These faces cannot become one: together they have a hole or no border.");
    members.forEach((at) => { mesh.faces[at].forEach((p) => lost.add(p)); faces[at] = []; });
    faces[members[0]] = found!.loops[0]; joined.push(members[0]);
  }
  const next = rebuild(mesh.points, faces, mesh.edges, same, (p) => lost.has(p));
  return { mesh: next.mesh, points: [], faces: present(joined.map(next.face)) };
}
/** Takes an edge out from between its two faces, which become one. */
export function dissolveEdge(mesh: PolyMesh, a: number, b: number): PolyEdit {
  const both = edgeFaces(mesh).get(edgeKey(a, b)) ?? [];
  if (both.length !== 2) refuse("Only an edge between two faces can be dissolved.");
  return dissolveFaces(mesh, both);
}
/** Takes a point out: the faces around it become one, or a line goes straight on past it. */
export function dissolvePoint(mesh: PolyMesh, point: number): PolyEdit {
  const uses = edgeFaces(mesh), beside = mesh.faces.flatMap((face, at) => (face.includes(point) ? [at] : [])), lines = mesh.edges.filter((edge) => edge.includes(point));
  const near = new Set([...uses.keys()].map(ends).filter((edge) => edge.includes(point)).flat()); near.delete(point);
  if (!beside.length && lines.length === 2) {
    const [p, q] = lines.map(([a, b]) => (a === point ? b : a)), next = rebuild(mesh.points, mesh.faces, [...mesh.edges.filter((edge) => !edge.includes(point)), [p, q]], same, (i) => i === point);
    return { mesh: next.mesh, points: present([p, q].map(next.point)), faces: [] };
  }
  if (!beside.length || lines.length) refuse("This point cannot be dissolved: delete it instead.");
  if (near.size > 2 && beside.length > 1) {
    const joined = dissolveFaces(mesh, beside);
    // On a rim the point is still a corner of the joined face; it goes with the same rule once more.
    const at = joined.mesh.points.findIndex((p) => p.every((v, i) => v === mesh.points[point][i]) && joined.faces.some((face) => joined.mesh.faces[face].some((i) => joined.mesh.points[i] === p)));
    return at < 0 ? joined : dissolvePoint(joined.mesh, at);
  }
  if (beside.some((at) => mesh.faces[at].length < 4)) refuse("This point cannot be dissolved: delete it instead.");
  const next = rebuild(mesh.points, mesh.faces.map((face) => face.filter((p) => p !== point)), mesh.edges, same, (i) => i === point);
  return { mesh: next.mesh, points: [], faces: present(beside.map(next.face)) };
}
/** Takes faces out as a mesh of their own, leaving a hole where they were. */
export function separate(mesh: PolyMesh, chosen: readonly number[]): { rest: PolyMesh; taken: PolyMesh } {
  const set = new Set(chosen);
  if (!set.size || set.size >= mesh.faces.length && !mesh.edges.length) refuse("Choose some of the faces, not all, to separate them.");
  return { rest: deleteFaces(mesh, chosen), taken: rebuild(mesh.points, mesh.faces.filter((_, at) => set.has(at)), [], same, () => true).mesh };
}
/** Turns faces to look the other way. */
export function flip(mesh: PolyMesh, chosen: readonly number[] = mesh.faces.map((_, i) => i)): PolyMesh {
  const set = new Set(chosen);
  return { ...mesh, faces: mesh.faces.map((face, at) => (set.has(at) ? [...face].reverse() : face)) };
}
/** Makes the faces of each element agree with one another and, when it is closed, look outwards. */
export function faceOutwards(mesh: PolyMesh): PolyMesh {
  const uses = edgeFaces(mesh), faces = mesh.faces.map((face) => [...face]), seen = new Set<number>();
  const runs = (at: number, a: number, b: number) => sides(faces[at]).some(([p, q]) => p === a && q === b);
  for (let start = 0; start < faces.length; start++) {
    if (seen.has(start)) continue;
    const members = [start]; seen.add(start);
    for (let i = 0; i < members.length; i++) for (const [a, b] of sides(faces[members[i]])) {
      const both = uses.get(edgeKey(a, b))!;
      if (both.length === 2) for (const other of both) if (!seen.has(other)) { if (runs(other, a, b)) faces[other].reverse(); seen.add(other); members.push(other); }
    }
    if (volume({ points: mesh.points, faces: members.map((at) => faces[at]), edges: [] }) < 0) members.forEach((at) => faces[at].reverse());
  }
  return { ...mesh, faces };
}
/** The volume inside a closed mesh, measured from the middle of its points; negative when it is inside out. */
export function volume(mesh: PolyMesh): number {
  const from = middle(mesh.points);
  return mesh.faces.reduce((sum, face, at) => sum + triangulate(mesh, at).reduce((part, [a, b, c]) => part + dot(minus(mesh.points[a], from), cross(minus(mesh.points[b], from), minus(mesh.points[c], from))) / 6, 0), 0);
}
