import { BodyShape, Feature3D, IDENTITY_MATRIX, Operation, Part3D } from "./part3d";
import { Node3D, Scene3D, Shape3D, nodeOf, withDescendants, worldMatrix } from "./scene3d";
import { Matrix4, invert4, multiply4 } from "./space3d";

/**
 * Combining pieces as a CAD program does (FEAT-0014, SC-0175): the first piece chosen is the
 * target and stays; the others are tools that are added to it, cut from it or intersected with
 * it, and are used up. The target becomes a parametric part whose features say so, which the
 * solid kernel builds. Plain data only: the meshes a tool needs are made by the caller.
 */
export type Combine = "union" | "subtract" | "intersect";
export const COMBINE_OPERATION: Readonly<Record<Combine, Operation>> = { union: "add", subtract: "remove", intersect: "intersect" };

/**
 * A piece as a body of the kernel: primitives keep their exact shape; whatever else is solid
 * comes as a stored mesh, which the caller makes; open shapes, such as a plane, cannot be used.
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
    case "part": return { type: "mesh", mesh: shape.mesh };
    default: return "mesh";
  }
}
const shift = (x: number, y: number, z: number): Matrix4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
/** From the shape of a piece to the world: its place, after setting its insertion point aside. */
function shapeToWorld(scene: Scene3D, node: Node3D): Matrix4 {
  return multiply4(worldMatrix(scene, node.id), shift(-node.pivot[0], -node.pivot[1], -node.pivot[2]));
}
/** Where the shape of a tool lies in the shape of the target, as the matrix of a body. */
export function toolMatrix(scene: Scene3D, target: Node3D, tool: Node3D): number[] | null {
  const back = invert4(shapeToWorld(scene, target));
  return back ? multiply4(back, shapeToWorld(scene, tool)) : null;
}
/** Why some pieces cannot be combined, or null when they can. */
export function combineProblem(scene: Scene3D, ids: readonly string[]): string | null {
  if (ids.length < 2) return "Choose two pieces or more: the first one stays and the others act on it.";
  const nodes = ids.map((id) => nodeOf(scene, id));
  if (nodes.some((node) => !node?.shape)) return "Only solid pieces can be combined, not groups, lights or cameras.";
  if (nodes.some((node) => node!.locked)) return "Unlock the pieces to combine them.";
  if (nodes.some((node) => bodyShape(node!.shape!) === null)) return "A plane or an open cylinder has no inside: it cannot be combined.";
  const [target, ...tools] = nodes as Node3D[], below = withDescendants(scene, tools.map((tool) => tool.id));
  if (below.has(target.id)) return "The first piece cannot hang from the others.";
  if (tools.some((tool) => scene.nodes.some((node) => node.parent === tool.id))) return "A piece that others are linked to cannot be used up: unlink them first.";
  return null;
}
/**
 * The part the target becomes: what it already was, or its own shape as the first body, then one
 * body for each tool with the operation. `meshOf` names the stored mesh of a piece that is
 * neither a primitive nor already stored, made by the caller beforehand.
 */
export function combinedPart(scene: Scene3D, ids: readonly string[], how: Combine, makeId: () => string, meshOf: (id: string) => string, resultMesh: string): Part3D | null {
  const [target, ...tools] = ids.map((id) => nodeOf(scene, id)!) as Node3D[];
  const own = target.shape!, operation = COMBINE_OPERATION[how];
  const body = (node: Node3D, matrix: number[], op: Operation): Feature3D => {
    const kind = bodyShape(node.shape!);
    const shape: BodyShape = kind === "mesh" ? { type: "mesh", mesh: meshOf(node.id) } : kind!;
    return { id: makeId(), name: node.name.slice(0, 150) || "Body", suppressed: false, type: "body", shape, matrix, operation: op };
  };
  const features: Feature3D[] = own.type === "part" ? own.features.slice(0, own.rollback) : [body(target, [...IDENTITY_MATRIX], "new")];
  for (const tool of tools) {
    const matrix = toolMatrix(scene, target, tool);
    if (!matrix) return null;
    features.push(body(tool, matrix, operation));
  }
  return { type: "part", features, rollback: features.length, mesh: resultMesh };
}
/** A piece as a part, to add features to it, such as rounding its edges. */
export function asPart(node: Node3D, makeId: () => string, meshOf: (id: string) => string, resultMesh: string): Part3D | null {
  const shape = node.shape;
  if (!shape) return null;
  if (shape.type === "part") return { ...shape, features: shape.features.slice(0, shape.rollback), mesh: resultMesh };
  const kind = bodyShape(shape);
  if (kind === null) return null;
  const body: BodyShape = kind === "mesh" ? { type: "mesh", mesh: meshOf(node.id) } : kind;
  return { type: "part", features: [{ id: makeId(), name: node.name.slice(0, 150) || "Body", suppressed: false, type: "body", shape: body, matrix: [...IDENTITY_MATRIX], operation: "new" }], rollback: 1, mesh: resultMesh };
}
