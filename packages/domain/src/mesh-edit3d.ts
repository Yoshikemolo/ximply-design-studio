import {
  PolyEdit, PolyError, PolyMesh, allEdges, connect, deleteEdges, deleteFaces, deletePoints, dissolveEdge, dissolveFaces, dissolvePoint, divideEdges, edgeFaces, edgeKey, element, extrudeEdges, extrudeFaces, extrudePoints, faceNormal, faceOutwards,
  fill, flip, inset, merge, mergeNear, movePoints, subdivideFaces,
} from "./polymesh3d";
import { splitEdges, splitPoints } from "./poly-draw3d";
import type { PickMode } from "./select3d";
import type { Vec3 } from "./scene3d";

/** What a person chooses in a mesh and does with it in Edit mode (SC-0188), without any view. */

/** Points, edges, borders, faces and elements: the levels of the Editable Poly of 3ds Max, with the keys 1 to 5. */
export type EditKind = "vertex" | "edge" | "border" | "face" | "element";
export const EDIT_KINDS: readonly EditKind[] = ["vertex", "edge", "border", "face", "element"];
/** What is chosen: points and faces by number, in the order they were chosen, and edges by their two points. Only one of the lists is in use. */
export interface EditChoice { points: readonly number[]; edges: readonly string[]; faces: readonly number[] }
export const NO_CHOICE: EditChoice = { points: [], edges: [], faces: [] };
export type EditList = keyof EditChoice;
export const listOf = (kind: EditKind): EditList => (kind === "vertex" ? "points" : kind === "edge" || kind === "border" ? "edges" : "faces");
export const chosenCount = (choice: EditChoice): number => choice.points.length + choice.edges.length + choice.faces.length;
export const edgeEnds = (key: string): [number, number] => key.split(",").map(Number) as [number, number];

/** Without what a mesh does not have, as after undoing a step. */
export function settled(mesh: PolyMesh, choice: EditChoice): EditChoice {
  const edges = choice.edges.length ? new Set(allEdges(mesh).map(([a, b]) => edgeKey(a, b))) : null;
  return { points: choice.points.filter((i) => i < mesh.points.length), edges: choice.edges.filter((key) => edges!.has(key)), faces: choice.faces.filter((i) => i < mesh.faces.length) };
}
/** Every point of what is chosen. */
export function chosenPoints(mesh: PolyMesh, choice: EditChoice): number[] {
  return [...new Set([...choice.points, ...choice.edges.flatMap(edgeEnds), ...choice.faces.flatMap((at) => mesh.faces[at])])];
}
/** The rim or the hole that goes through an edge: every open edge joined to it. */
function border(open: ReadonlySet<string>, from: string): string[] {
  const near = new Map<number, string[]>();
  for (const key of open) for (const end of edgeEnds(key)) near.set(end, [...(near.get(end) ?? []), key]);
  const seen = new Set([from]), queue = [from];
  while (queue.length) for (const end of edgeEnds(queue.pop()!)) for (const key of near.get(end) ?? []) if (!seen.has(key)) { seen.add(key); queue.push(key); }
  return [...seen];
}
const openEdges = (mesh: PolyMesh) => new Set([...edgeFaces(mesh)].filter(([, faces]) => faces.length === 1).map(([key]) => key));
/** What a press or an area takes at a level: an edge its whole border, and a face its whole element. */
function widened(mesh: PolyMesh, kind: EditKind, met: EditChoice): EditChoice {
  if (kind === "border") {
    const open = openEdges(mesh), out = new Set<string>();
    for (const key of met.edges) if (open.has(key) && !out.has(key)) for (const found of border(open, key)) out.add(found);
    return { ...NO_CHOICE, edges: [...out] };
  }
  if (kind !== "element" || !met.faces.length) return met;
  const points = new Set(element(mesh, met.faces.flatMap((at) => mesh.faces[at])));
  return { ...NO_CHOICE, faces: mesh.faces.flatMap((face, at) => (points.has(face[0]) ? [at] : [])) };
}
function joined<T>(now: readonly T[], met: readonly T[], mode: PickMode): readonly T[] {
  if (mode === "set") return [...new Set(met)];
  const has = new Set(met), had = new Set(now);
  // What a press turns over goes together: a border half chosen becomes whole.
  if (mode === "remove" || (mode === "toggle" && met.length > 0 && met.every((item) => had.has(item)))) return now.filter((item) => !has.has(item));
  return [...now, ...[...has].filter((item) => !had.has(item))];
}
export function choose(mesh: PolyMesh, kind: EditKind, now: EditChoice, met: EditChoice, mode: PickMode): EditChoice {
  const wide = widened(mesh, kind, met), list = listOf(kind);
  return { ...NO_CHOICE, [list]: joined<string | number>(now[list], wide[list], mode) } as EditChoice;
}
export function chooseAll(mesh: PolyMesh, kind: EditKind): EditChoice {
  if (kind === "vertex") return { ...NO_CHOICE, points: mesh.points.map((_, i) => i) };
  if (kind === "border") return { ...NO_CHOICE, edges: [...openEdges(mesh)] };
  if (kind === "edge") return { ...NO_CHOICE, edges: allEdges(mesh).map(([a, b]) => edgeKey(a, b)) };
  return { ...NO_CHOICE, faces: mesh.faces.map((_, i) => i) };
}
/** The same choice at another level, as Blender does it: an edge or a face is chosen when all its points are. */
export function convertChoice(mesh: PolyMesh, choice: EditChoice, to: EditKind): EditChoice {
  if (to === "vertex") return { ...NO_CHOICE, points: chosenPoints(mesh, choice) };
  const all = new Set(chosenPoints(mesh, choice));
  if (!all.size) return NO_CHOICE;
  if (listOf(to) === "faces") {
    const faces = choice.faces.length ? choice.faces : mesh.faces.flatMap((face, at) => (face.every((p) => all.has(p)) ? [at] : []));
    return widened(mesh, to, { ...NO_CHOICE, faces });
  }
  const edges = choice.edges.length ? choice.edges : choice.faces.length ? [...new Set(choice.faces.flatMap((at) => loopKeys(mesh.faces[at])))] : allEdges(mesh).filter(([a, b]) => all.has(a) && all.has(b)).map(([a, b]) => edgeKey(a, b));
  return widened(mesh, to, { ...NO_CHOICE, edges });
}
const loopKeys = (face: readonly number[]) => face.map((a, i) => edgeKey(a, face[(i + 1) % face.length]));

// ---- What can be done --------------------------------------------------------------------------
/**
 * The parts of a mesh that lie on parts of the surface it was read from: `values` are triangles for
 * faces, segments for edges and points for corners, in the coordinates of the shape. A face of the
 * mesh joins triangles of that surface, so it is known by their corners.
 */
export function choiceOn(mesh: PolyMesh, kind: "vertex" | "edge" | "face", values: ArrayLike<number>): EditChoice {
  let low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const p of mesh.points) { low = low.map((value, axis) => Math.min(value, p[axis])); high = high.map((value, axis) => Math.max(value, p[axis])); }
  const near = Math.max(1e-9, Math.hypot(...high.map((value, axis) => value - low[axis])) * 1e-5), cells = new Map<string, number[]>(), cell = (value: number) => Math.floor(value / near);
  mesh.points.forEach((p, i) => { const name = p.map(cell).join(), list = cells.get(name); if (list) list.push(i); else cells.set(name, [i]); });
  const pointAt = (at: number): number => {
    const p = [values[at], values[at + 1], values[at + 2]], [x, y, z] = p.map(cell);
    let best = -1, gap = near;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) for (const n of cells.get(`${x + i},${y + j},${z + k}`) ?? []) { const d = Math.hypot(...mesh.points[n].map((value, axis) => value - p[axis])); if (d <= gap) { gap = d; best = n; } }
    return best;
  };
  const step = kind === "face" ? 9 : kind === "edge" ? 6 : 3, met = Array.from({ length: Math.floor(values.length / step) }, (_, i) => Array.from({ length: step / 3 }, (_, k) => pointAt(i * step + k * 3)));
  if (kind === "vertex") return { ...NO_CHOICE, points: [...new Set(met.flat().filter((i) => i >= 0))] };
  if (kind === "edge") { const all = new Set(allEdges(mesh).map(([a, b]) => edgeKey(a, b))); return { ...NO_CHOICE, edges: [...new Set(met.filter(([a, b]) => a >= 0 && b >= 0).map(([a, b]) => edgeKey(a, b)))].filter((key) => all.has(key)) }; }
  const around = new Map<number, number[]>(), faces = new Set<number>();
  mesh.faces.forEach((face, at) => { for (const p of face) { const list = around.get(p); if (list) list.push(at); else around.set(p, [at]); } });
  met.forEach((ids, i) => {
    const known = [...new Set(ids.filter((id) => id >= 0))];
    if (known.length < 2) return;
    const shared = around.get(known[0])?.filter((at) => known.every((p) => mesh.faces[at].includes(p))) ?? [];
    // The middle of a round cap is no point of the mesh: the way the triangle looks tells the cap from the side.
    const [a, b, c] = [0, 3, 6].map((k): Vec3 => [values[i * 9 + k], values[i * 9 + k + 1], values[i * 9 + k + 2]]), way = facing([a, b, c]);
    for (const at of shared) { const own = facing(mesh.faces[at].map((p) => mesh.points[p])); if (shared.length === 1 && known.length > 2 || own[0] * way[0] + own[1] * way[1] + own[2] * way[2] > 0.999) faces.add(at); }
  });
  return { ...NO_CHOICE, faces: [...faces] };
}
/** The direction a flat loop of points looks. */
function facing(loop: readonly Vec3[]): Vec3 {
  const sum: Vec3 = [0, 0, 0];
  loop.forEach((p, i) => { const q = loop[(i + 1) % loop.length]; for (let axis = 0; axis < 3; axis++) { const u = (axis + 1) % 3, v = (axis + 2) % 3; sum[axis] += (p[u] - q[u]) * (p[v] + q[v]); } });
  const size = Math.hypot(...sum) || 1;
  return sum.map((value) => value / size) as Vec3;
}
export type EditAction = "fill" | "connect" | "merge-centre" | "merge-first" | "merge-last" | "merge-near" | "subdivide" | "delete" | "dissolve" | "flip" | "outwards" | "split";
export interface EditResult { mesh: PolyMesh; choice: EditChoice }
/** The parts a tool leaves to go on with, at the level that is being edited. */
function left(edit: PolyEdit, kind: EditKind): EditResult {
  const list = listOf(kind), given: EditChoice = list === "faces" && edit.faces.length ? { ...NO_CHOICE, faces: edit.faces } : { ...NO_CHOICE, points: edit.points.length ? edit.points : [...new Set(edit.faces.flatMap((at) => edit.mesh.faces[at]))] };
  return { mesh: edit.mesh, choice: kind === "vertex" ? { ...NO_CHOICE, points: [...given.points] } : convertChoice(edit.mesh, given, kind) };
}
/** Does something with what is chosen. Throws a PolyError that says why when it cannot. */
export function editMesh(mesh: PolyMesh, kind: EditKind, choice: EditChoice, action: EditAction, distance = 0): EditResult {
  const points = chosenPoints(mesh, choice), edges = choice.edges.map(edgeEnds), list = listOf(kind);
  switch (action) {
    case "fill": return left(fill(mesh, points), kind);
    case "connect":
      if (points.length !== 2) throw new PolyError("Choose two points to connect.");
      return left(connect(mesh, points[0], points[1]), kind);
    case "merge-centre": case "merge-first": case "merge-last": return left(merge(mesh, points, action === "merge-centre" ? "centre" : action === "merge-first" ? "first" : "last"), kind);
    case "merge-near": return left(mergeNear(mesh, points.length ? points : mesh.points.map((_, i) => i), distance), kind);
    case "subdivide": {
      if (choice.faces.length) return left(subdivideFaces(mesh, choice.faces), kind);
      const cut = edges.length ? edges : convertChoice(mesh, choice, "edge").edges.map(edgeEnds);
      return left(divideEdges(mesh, cut), kind);
    }
    case "delete":
      if (!points.length) throw new PolyError("Choose something to delete first.");
      return { mesh: list === "points" ? deletePoints(mesh, points) : list === "edges" ? deleteEdges(mesh, edges) : deleteFaces(mesh, choice.faces), choice: NO_CHOICE };
    case "dissolve": return dissolve(mesh, kind, choice);
    case "flip":
      if (!choice.faces.length) throw new PolyError("Choose the faces to turn over first.");
      return { mesh: flip(mesh, choice.faces), choice };
    case "outwards": return { mesh: faceOutwards(mesh), choice };
    case "split":
      if (!points.length || list === "faces") throw new PolyError("Choose points or edges to part the mesh at.");
      return left(list === "points" ? splitPoints(mesh, points) : splitEdges(mesh, edges), kind);
  }
}
/** Takes out what is chosen without leaving a hole. Points are named by their place from one step to the next, since each step numbers them again. */
function dissolve(mesh: PolyMesh, kind: EditKind, choice: EditChoice): EditResult {
  if (!chosenCount(choice)) throw new PolyError("Choose something to dissolve first.");
  if (listOf(kind) === "faces") return left(dissolveFaces(mesh, choice.faces), kind);
  const place = (p: Vec3) => p.join(), find = (now: PolyMesh, p: Vec3) => now.points.findIndex((other) => place(other) === place(p));
  let now = mesh;
  if (kind === "vertex") for (const p of choice.points.map((i) => mesh.points[i])) { const at = find(now, p); if (at >= 0) now = dissolvePoint(now, at).mesh; }
  else for (const [p, q] of choice.edges.map((key) => edgeEnds(key).map((i) => mesh.points[i]))) {
    const a = find(now, p), b = find(now, q);
    // The edge may have gone already, with the points between two faces that were joined.
    if (a >= 0 && b >= 0 && edgeFaces(now).has(edgeKey(a, b))) now = dissolveEdge(now, a, b).mesh;
  }
  return { mesh: now, choice: NO_CHOICE };
}

// ---- What is pulled with the pointer -------------------------------------------------------------
/** An extrusion or an inset waiting for the pointer to say how far: the mesh it starts from and what moves in it. */
export interface EditPull { how: "extrude" | "inset"; from: PolyMesh; start: EditResult; /** The way faces are pulled, or null to follow the pointer freely. */ along: Vec3 | null }
export function startPull(mesh: PolyMesh, kind: EditKind, choice: EditChoice, how: EditPull["how"]): EditPull {
  const list = listOf(kind);
  if (how === "inset") {
    if (!choice.faces.length) throw new PolyError("Choose a face to inset first.");
    return { how, from: mesh, start: { mesh, choice }, along: null };
  }
  if (!chosenCount(choice)) throw new PolyError("Choose something to extrude first.");
  if (list === "faces") {
    const sum = choice.faces.reduce<number[]>((total, at) => faceNormal(mesh, at).map((v, i) => total[i] + v), [0, 0, 0]), size = Math.hypot(...sum), edit = extrudeFaces(mesh, choice.faces);
    return { how, from: mesh, start: { mesh: edit.mesh, choice: { ...NO_CHOICE, faces: edit.faces } }, along: size > 1e-6 ? (sum.map((v) => v / size) as Vec3) : null };
  }
  const edit = list === "edges" ? extrudeEdges(mesh, choice.edges.map(edgeEnds)) : extrudePoints(mesh, choice.points);
  return { how, from: mesh, start: left(edit, kind), along: null };
}
/** The mesh with the pull where the pointer is: a way to go, or a distance for an inset. Null when it cannot go that far. */
export function pulled(pull: EditPull, by: Vec3, distance: number): PolyMesh | null {
  const { mesh, choice } = pull.start;
  if (pull.how === "extrude") return movePoints(mesh, chosenPoints(mesh, choice), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, by[0], by[1], by[2], 1]);
  if (!(distance > 0)) return null;
  try { return inset(mesh, choice.faces, distance).mesh; } catch (error) { if (error instanceof PolyError) return null; throw error; }
}
