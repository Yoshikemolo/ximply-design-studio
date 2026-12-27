import { PolyEdit, PolyError, PolyMesh, allEdges, connect, divideEdges, edgeFaces, edgeKey, faceNormal } from "./polymesh3d";
import type { Vec3 } from "./scene3d";

/** Lines drawn point by point in space, which become faces, and cuts that part a mesh (SC-0191). */

/** Where the next point goes: a free place, a point of the mesh, or a place along one of its edges. */
export type DrawTarget = { at: Vec3 } | { point: number } | { edge: readonly [number, number]; at: Vec3 };
/** The mesh with the next point, the point to go on from (null when the line ended) and whether it closed. */
export interface DrawStep { mesh: PolyMesh; last: number | null; closed: boolean }

type Side = [number, number];
const sides = (face: readonly number[]): Side[] => face.map((a, i) => [a, face[(i + 1) % face.length]]);
const copy = (mesh: PolyMesh): PolyMesh => ({ points: mesh.points.map((p) => [...p] as Vec3), faces: mesh.faces.map((face) => [...face]), edges: mesh.edges.map(([a, b]) => [a, b]) });
const gap = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const halfway = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

/** The mesh with a face around a loop, looking the way of its neighbours or, alone, towards the eye; null when it cannot be: on one line, there already, or beside an edge with two faces. */
function withFace(mesh: PolyMesh, given: readonly number[], eye: Vec3): PolyMesh | null {
  let loop = [...given];
  const uses = edgeFaces(mesh), name = [...loop].sort((a, b) => a - b).join();
  if (loop.length < 3 || sides(loop).some(([a, b]) => (uses.get(edgeKey(a, b))?.length ?? 0) > 1) || mesh.faces.some((face) => [...face].sort((a, b) => a - b).join() === name)) return null;
  const probe: PolyMesh = { points: mesh.points, faces: [loop], edges: [] }, normal = faceNormal(probe, 0), reach = Math.max(...sides(loop).map(([a, b]) => gap(mesh.points[a], mesh.points[b])));
  // Points in one line, but for the last figures of their numbers, hold no face.
  const height = loop.reduce((most, p) => { const [a, b] = [mesh.points[loop[0]], mesh.points[p]]; return Math.max(most, ...loop.map((q) => { const c = mesh.points[q], u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]); })); }, 0);
  if (!(height > reach * reach * 1e-9) || !normal.some((value) => value !== 0)) return null;
  const directed = new Set(mesh.faces.flatMap((face) => sides(face).map(([a, b]) => `${a}>${b}`)));
  const same = sides(loop).filter(([a, b]) => directed.has(`${a}>${b}`)).length, against = sides(loop).filter(([a, b]) => directed.has(`${b}>${a}`)).length;
  if (same > against || (same === against && normal[0] * eye[0] + normal[1] * eye[1] + normal[2] * eye[2] < 0)) loop = loop.reverse();
  const next = copy(mesh), around = new Set(sides(loop).map(([a, b]) => edgeKey(a, b)));
  next.faces.push(loop);
  next.edges = next.edges.filter(([a, b]) => !around.has(edgeKey(a, b)));
  return next;
}
/** The face around points drawn one after another on a surface, without the loose lines between them (SC-0192). */
export function faceAround(mesh: PolyMesh, loop: readonly number[], eye: Vec3): PolyMesh {
  const next = withFace(mesh, loop, eye);
  if (!next) throw new PolyError("These points cannot hold a face: they lie in one line, or one of their edges already has two faces.");
  return next;
}
function neighbours(edges: readonly (readonly [number, number])[]): Map<number, number[]> {
  const near = new Map<number, number[]>(), put = (a: number, b: number) => { const list = near.get(a); if (list) list.push(b); else near.set(a, [b]); };
  for (const [a, b] of edges) { put(a, b); put(b, a); }
  return near;
}
/** The points of a line of loose edges from one end to the other, or null when it forks or closes. */
function lineFrom(mesh: PolyMesh, end: number): number[] | null {
  const near = neighbours(mesh.edges), path = [end];
  for (let from = -1, at = end; ;) {
    const next = (near.get(at) ?? []).filter((p) => p !== from);
    if (!next.length) return path;
    if (next.length > 1 || path.includes(next[0])) return null;
    from = at; at = next[0]; path.push(at);
  }
}
/** The shortest way along some edges between two points that does not take the edge between them. */
function way(edges: readonly (readonly [number, number])[], from: number, to: number): number[] | null {
  const near = neighbours(edges.filter(([a, b]) => edgeKey(a, b) !== edgeKey(from, to))), came = new Map<number, number>([[from, -1]]), queue = [from];
  for (let i = 0; i < queue.length; i++) {
    if (queue[i] === to) { const path = [to]; while (path[0] !== from) path.unshift(came.get(path[0])!); return path; }
    for (const next of near.get(queue[i]) ?? []) if (!came.has(next)) { came.set(next, queue[i]); queue.push(next); }
  }
  return null;
}
/**
 * A face that takes one more corner beside `from`, across the open side nearest to it. While a
 * polygon is being drawn, `before` is the point drawn earlier: the side towards it is not opened.
 */
function grown(mesh: PolyMesh, from: number, before: number | null, to: number): PolyMesh | null {
  const uses = edgeFaces(mesh), open = mesh.faces.flatMap((face, at) => {
    const i = face.indexOf(from);
    if (i < 0) return [];
    const next = face[(i + 1) % face.length], last = face[(i + face.length - 1) % face.length];
    return [{ at, other: next, place: i + 1 }, { at, other: last, place: i }].filter(({ other }) => uses.get(edgeKey(from, other))!.length === 1);
  });
  const free = open.filter(({ other }) => other !== before), found = (free.length ? free : open)
    .map((side) => ({ ...side, far: gap(halfway(mesh.points[from], mesh.points[side.other]), mesh.points[to]) })).sort((a, b) => a.far - b.far)[0];
  if (!found) return null;
  const next = copy(mesh);
  next.faces[found.at].splice(found.place, 0, to);
  return next;
}

/**
 * One press of the tool that draws lines. From `from` an edge goes to the target; pressing a point
 * of the same line closes it and makes its face, and pressing `from` again ends it. With `faces`, a
 * line of three points or more is a face from the third one on, and each new point makes it larger.
 * A line between two points of one face divides that face.
 */
export function drawTo(mesh: PolyMesh, from: number | null, before: number | null, target: DrawTarget, faces: boolean, eye: Vec3): DrawStep {
  let next = mesh, to: number;
  const old = "point" in target;
  if ("point" in target) to = target.point;
  else if ("edge" in target) { const cut = divideEdges(mesh, [target.edge]); next = cut.mesh; to = cut.points[0]; next.points[to] = [...target.at]; }
  else { next = copy(mesh); to = next.points.push([...target.at]) - 1; }
  if (from === null) return { mesh: next, last: to, closed: false };
  if (from === to) return { mesh, last: null, closed: false };
  if (allEdges(next).some(([a, b]) => edgeKey(a, b) === edgeKey(from, to))) {
    // The side that closes a polygon is there already: pressing its first point ends it.
    const ended = old && before !== null && to !== before && next.faces.some((face) => face.includes(from) && face.includes(to) && face.includes(before));
    return { mesh: next, last: ended ? null : to, closed: ended };
  }
  if (!old && !("edge" in target) && faces) { const larger = grown(next, from, before, to); if (larger) return { mesh: larger, last: to, closed: false }; }
  if (next.faces.some((face) => face.includes(from) && face.includes(to))) return { mesh: connect(next, from, to).mesh, last: to, closed: false };
  const uses = edgeFaces(next), open = [...uses].filter(([, list]) => list.length === 1).map(([key]) => key.split(",").map(Number) as Side);
  const around = way(next.edges, from, to) ?? (faces ? way([...next.edges, ...open], from, to) : null);
  const joined = copy(next);
  joined.edges.push([from, to]);
  if (around) { const closed = withFace(joined, around, eye); if (closed) return { mesh: closed, last: null, closed: true }; return { mesh: joined, last: to, closed: false }; }
  const line = faces ? lineFrom(joined, to) : null, face = line && line.length > 2 ? withFace(joined, line, eye) : null;
  return { mesh: face ?? joined, last: to, closed: false };
}

// ---- Parting -----------------------------------------------------------------------------------
/** Each face and each loose edge that meets at a point gets a point of its own there, as Break does in 3ds Max: a line parts in two. */
export function splitPoints(mesh: PolyMesh, chosen: readonly number[]): PolyEdit {
  const next = copy(mesh), points: number[] = [];
  for (const p of new Set(chosen)) {
    let first = true;
    const own = () => { if (first) { first = false; points.push(p); return p; } const made = next.points.push([...mesh.points[p]]) - 1; points.push(made); return made; };
    for (const face of next.faces) { const i = face.indexOf(p); if (i >= 0) face[i] = own(); }
    for (const edge of next.edges) for (const k of [0, 1]) if (edge[k] === p) edge[k] = own();
  }
  if (next.points.length === mesh.points.length) throw new PolyError("Nothing else meets at the chosen points: there is nothing to part.");
  return { mesh: withLoose(next), points, faces: [] };
}
/** The mesh parts along the chosen edges: the faces on each side of them get points of their own where the cut goes through. */
export function splitEdges(mesh: PolyMesh, chosen: readonly (readonly [number, number])[]): PolyEdit {
  const cut = new Set(chosen.map(([a, b]) => edgeKey(a, b))), uses = edgeFaces(mesh), next = copy(mesh), points = new Set<number>();
  for (const p of new Set(chosen.flat())) {
    // The faces about the point, in groups that can be gone round without crossing the cut.
    const left = new Set(mesh.faces.flatMap((face, at) => (face.includes(p) ? [at] : []))), groups: number[][] = [];
    while (left.size) {
      const group = [left.values().next().value as number];
      left.delete(group[0]);
      for (let i = 0; i < group.length; i++) for (const [a, b] of sides(mesh.faces[group[i]])) if ((a === p || b === p) && !cut.has(edgeKey(a, b))) for (const other of uses.get(edgeKey(a, b))!) if (left.delete(other)) group.push(other);
      groups.push(group);
    }
    points.add(p);
    for (const group of groups.slice(1)) { const made = next.points.push([...mesh.points[p]]) - 1; points.add(made); for (const at of group) next.faces[at][mesh.faces[at].indexOf(p)] = made; }
  }
  if (next.points.length === mesh.points.length) throw new PolyError("These edges do not part the mesh: choose a line of them that reaches a border or closes.");
  return { mesh: withLoose(next), points: [...points], faces: [] };
}
/** Loose edges that a face has come to hold are not loose any more, and none is there twice. */
function withLoose(mesh: PolyMesh): PolyMesh {
  const taken = new Set(edgeFaces(mesh).keys());
  return { ...mesh, edges: mesh.edges.filter(([a, b]) => { const key = edgeKey(a, b); if (taken.has(key)) return false; taken.add(key); return true; }) };
}
