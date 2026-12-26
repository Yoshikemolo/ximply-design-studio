import { BodyShape, Feature3D, IDENTITY_MATRIX, MAX_FEATURES, MAX_PART_DEPTH, MAX_PART_FEATURES, Operation, Part3D, SketchPlane, XY_PLANE, partSize } from "./part3d";
import { Node3D, Scene3D, Shape3D, linkNodes, nodeOf, withDescendants, worldMatrix } from "./scene3d";
import { Matrix4, invert4, multiply4 } from "./space3d";

/**
 * Combining pieces as a CAD program does (FEAT-0014, SC-0175): the first piece chosen is the
 * target and stays; the others are tools that are added to it, cut from it or intersected with
 * it, and are used up. The target becomes a parametric part whose features say so, which the
 * solid kernel builds. Plain data only: the meshes a tool needs are made by the caller.
 */
export type Combine = "union" | "subtract" | "intersect";
export const COMBINE_OPERATION: Readonly<Record<Combine, Operation>> = { union: "add", subtract: "remove", intersect: "intersect" };

type Lathe = Extract<Shape3D, { type: "lathe" }>;
type Extrude = Extract<Shape3D, { type: "extrude" }>;
/** Half the plane of a turned profile: its x is the radius, along +Z where Three.js starts the turn, and its y the height. */
const PROFILE_PLANE: SketchPlane = { origin: [0, 0, 0], normal: [-1, 0, 0], xAxis: [0, 0, 1] };
/**
 * The outline a turned profile encloses with the axis. A profile that stops short of the axis is
 * closed by flat ends, as a leg or a vase is thought of; one that comes back to its start, or whose
 * two flat ends stop at the same radius, is a ring and keeps its bore.
 */
function turnedOutline({ profile }: Lathe): number[] | null {
  const points: [number, number][] = [];
  for (let i = 0; i + 1 < profile.length; i += 2) {
    const point: [number, number] = [Math.max(0, profile[i]), profile[i + 1]], last = points.at(-1);
    if (!last || last[0] !== point[0] || last[1] !== point[1]) points.push(point);
  }
  if (points.length < 2) return null;
  const size = Math.max(...points.map(([r]) => r), Math.max(...points.map(([, h]) => h)) - Math.min(...points.map(([, h]) => h))), near = (a: number, b: number) => Math.abs(a - b) <= size * 1e-6;
  const first = points[0], last = points.at(-1)!, second = points[1], before = points.at(-2)!;
  if (near(first[0], last[0]) && near(first[1], last[1])) points.pop();
  else if (!(near(first[0], last[0]) && near(first[1], second[1]) && near(last[1], before[1]) && second[0] > first[0] && before[0] > last[0])) {
    if (first[0] > 0) points.unshift([0, first[1]]);
    if (last[0] > 0) points.push([0, last[1]]);
  }
  return points.length >= 3 ? points.flat() : null;
}
const body = (id: string, name: string, shape: BodyShape, matrix: number[], operation: Operation): Feature3D => ({ id, name, suppressed: false, type: "body", shape, matrix, operation });
/** The thickness of an extruded drawing without a bevel, or null when its edges are bevelled. */
const plainDepth = ({ depth, bevel, bevelSegments }: Extrude) => (!(bevel > 0) ? depth : bevelSegments > 0 || bevel * 2 >= depth ? null : depth - bevel * 2);
/** A drawing without a bevel, a turned profile or a capsule as the features that build it exactly, or null for other shapes. */
export function exactFeatures(shape: Shape3D, name: string): Feature3D[] | null {
  switch (shape.type) {
    case "extrude": {
      const depth = plainDepth(shape);
      return depth === null ? null : [{ id: "solid", name, suppressed: false, type: "extrude", plane: structuredClone(XY_PLANE), profile: structuredClone(shape.outlines), depth, back: 0, symmetric: true, draft: 0, operation: "new" }];
    }
    case "lathe": {
      const points = turnedOutline(shape);
      return points && [{ id: "solid", name, suppressed: false, type: "revolve", plane: structuredClone(PROFILE_PLANE), profile: [{ points, holes: [] }], axis: "y", angle: shape.angle, operation: "new" }];
    }
    case "capsule": {
      const { radius, length } = shape, ball = (id: string, y: number, operation: Operation) => body(id, name, { type: "sphere", radius }, shift(0, y, 0), operation);
      return length < 1e-6 ? [ball("solid", 0, "new")] : [body("solid", name, { type: "cylinder", radius, height: length }, [...IDENTITY_MATRIX], "new"), ball("top", length / 2, "add"), ball("bottom", -length / 2, "add")];
    }
    default: return null;
  }
}
/**
 * A piece as a body of the kernel: primitives, drawings, turned profiles and parts keep their exact
 * shape; whatever else is solid comes as a stored mesh, which the caller makes; open shapes, such
 * as a plane, cannot be used.
 */
export function bodyShape(shape: Shape3D): BodyShape | "mesh" | null {
  switch (shape.type) {
    case "box": return { type: "box", size: [...shape.size] };
    case "sphere": case "icoSphere": case "quadSphere": return { type: "sphere", radius: shape.radius };
    case "cylinder":
      if (shape.open) return null;
      return shape.top === shape.bottom ? { type: "cylinder", radius: shape.top, height: shape.height } : { type: "cone", bottom: shape.bottom, top: shape.top, height: shape.height };
    case "torus": return shape.tube < shape.radius ? { type: "torus", radius: shape.radius, tube: shape.tube } : "mesh";
    case "plane": return null;
    case "mesh": return { type: "mesh", mesh: shape.mesh };
    case "part": {
      const features = shape.features.slice(0, shape.rollback), { depth, count } = partSize(features);
      // Past what a part may hold, its last result stands for it.
      return features.length && depth < MAX_PART_DEPTH && count < MAX_PART_FEATURES / 2 ? { type: "part", features: structuredClone(features) } : { type: "mesh", mesh: shape.mesh };
    }
    default: {
      const features = exactFeatures(shape, "Solid");
      return features ? { type: "part", features } : "mesh";
    }
  }
}
function shift(x: number, y: number, z: number): Matrix4 { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]; }
/** From the shape of a piece to the world: its place, after setting its insertion point aside. */
function shapeToWorld(scene: Scene3D, node: Node3D): Matrix4 {
  return multiply4(worldMatrix(scene, node.id), shift(-node.pivot[0], -node.pivot[1], -node.pivot[2]));
}
/** Where the shape of a tool lies in the shape of the target, as the matrix of a body. */
export function toolMatrix(scene: Scene3D, target: Node3D, tool: Node3D): number[] | null {
  const back = invert4(shapeToWorld(scene, target));
  return back ? multiply4(back, shapeToWorld(scene, tool)) : null;
}
/** A text for the person, with {name} where the name of the piece it is about goes. */
export interface CombineProblem { text: string; name?: string }
/** Why some pieces cannot be combined, or null when they can. */
export function combineProblem(scene: Scene3D, ids: readonly string[]): CombineProblem | null {
  if (ids.length < 2) return { text: "Choose two pieces or more: the first one stays and the others act on it." };
  const nodes = ids.map((id) => nodeOf(scene, id));
  const without = nodes.find((node) => !node?.shape), locked = nodes.find((node) => node?.locked), open = nodes.find((node) => node?.shape && bodyShape(node.shape) === null);
  if (nodes.includes(undefined) || without) return { text: "“{name}” is a group, a light or a camera: only solid pieces can be combined.", name: without?.name ?? "" };
  if (locked) return { text: "Unlock “{name}” to combine the pieces.", name: locked.name };
  if (open) return { text: "“{name}” is a plane or an open cylinder, which has no inside: it cannot be combined. Close its ends, or choose another piece.", name: open.name };
  const [target, ...tools] = nodes as Node3D[], below = withDescendants(scene, tools.map((tool) => tool.id));
  const steps = nodes.map((node) => (node!.shape!.type === "part" ? partSize(node!.shape!.features.slice(0, node!.shape!.rollback)).count + 1 : 4));
  if (steps.reduce((sum, count) => sum + count, 0) > MAX_PART_FEATURES || (target.shape!.type === "part" ? target.shape!.rollback : 1) + tools.length > MAX_FEATURES) return { text: "The part would have too many steps: convert a piece to a mesh first." };
  // What hangs from a tool, or the target when it does, is linked again where the tool was: refused only when it could not stay in its place.
  if ((below.has(target.id) || below.size > tools.length) && !withoutTools(scene, ids)) return { text: "“{name}” holds linked pieces that could not keep their places without it: unlink them first.", name: (tools.find((tool) => scene.nodes.some((node) => node.parent === tool.id)) ?? tools[0]).name };
  return null;
}
/** Whether two places are the same, give or take rounding. */
const alike = (a: Matrix4, b: Matrix4) => { const size = Math.max(1e-6, ...a.map(Math.abs)); return a.every((value, index) => Math.abs(value - b[index]) <= size * 1e-6); };
/**
 * The scene once the tools are used up: what was linked to a tool is linked to the target, and the
 * target, or the piece it hangs from, to what the tool hung from, all in their places. Null when a
 * piece would have to change, which happens under one stretched and turned.
 */
export function withoutTools(scene: Scene3D, ids: readonly string[]): Scene3D | null {
  const [target, ...tools] = ids, used = new Set(tools), kept = scene.nodes.filter((node) => !used.has(node.id)), above = new Set<string>();
  for (let at: string | null | undefined = target; at; at = nodeOf(scene, at)?.parent) above.add(at);
  let next: Scene3D | null = scene;
  for (const node of kept) {
    if (!node.parent || !used.has(node.parent)) continue;
    let parent: string | null = target;
    if (above.has(node.id)) for (parent = node.parent; parent && used.has(parent);) parent = nodeOf(scene, parent)?.parent ?? null;
    next = next && linkNodes(next, [node.id], parent);
  }
  if (!next || kept.some((node) => !alike(worldMatrix(scene, node.id), worldMatrix(next!, node.id)))) return null;
  return { ...next, nodes: next.nodes.filter((node) => !used.has(node.id)) };
}
/** The features a piece starts a part with: its own, those that build it exactly, or its shape as the first body. Null for an open shape. */
function ownFeatures(node: Node3D, makeId: () => string, meshOf: (id: string) => string): Feature3D[] | null {
  const shape = node.shape!, name = node.name.slice(0, 150) || "Body";
  if (shape.type === "part") return shape.features.slice(0, shape.rollback);
  // One feature of its own can be changed later in the list; more are kept together as one body.
  const exact = exactFeatures(shape, name), kind = bodyShape(shape);
  if (exact?.length === 1) return [{ ...exact[0], id: makeId() }];
  return kind && [body(makeId(), name, kind === "mesh" ? { type: "mesh", mesh: meshOf(node.id) } : kind, [...IDENTITY_MATRIX], "new")];
}
/**
 * The part the target becomes: what it already was, or its own shape as the first feature, then one
 * body for each tool with the operation. `meshOf` names the stored mesh of a piece that is neither
 * exact nor already stored, made by the caller beforehand. Null when a piece is placed with no size,
 * or the part would hold too many features.
 */
export function combinedPart(scene: Scene3D, ids: readonly string[], how: Combine, makeId: () => string, meshOf: (id: string) => string, resultMesh: string): Part3D | null {
  const [target, ...tools] = ids.map((id) => nodeOf(scene, id)!) as Node3D[], operation = COMBINE_OPERATION[how];
  const features = [...(ownFeatures(target, makeId, meshOf) ?? [])];
  for (const tool of tools) {
    const matrix = toolMatrix(scene, target, tool), kind = bodyShape(tool.shape!);
    if (!matrix || !kind) return null;
    features.push(body(makeId(), tool.name.slice(0, 150) || "Body", kind === "mesh" ? { type: "mesh", mesh: meshOf(tool.id) } : kind, matrix, operation));
  }
  return features.length <= MAX_FEATURES && partSize(features).count <= MAX_PART_FEATURES ? { type: "part", features, rollback: features.length, mesh: resultMesh } : null;
}
/** A piece as a part, to add features to it, such as rounding its edges. */
export function asPart(node: Node3D, makeId: () => string, meshOf: (id: string) => string, resultMesh: string): Part3D | null {
  const features = node.shape ? ownFeatures(node, makeId, meshOf) : null;
  if (!features) return null;
  return { ...(node.shape!.type === "part" ? (node.shape as Part3D) : { type: "part" as const }), features, rollback: features.length, mesh: resultMesh };
}
