import { bodyShape, exactFeatures } from "./combine3d";
import { Feature3D, IDENTITY_MATRIX, Part3D } from "./part3d";
import { Node3D, Scene3D, nodeOf } from "./scene3d";
import { multiply4 } from "./space3d";

/**
 * The scene with a piece that is stretched unevenly kept at that size in its shape instead of in
 * its scale, so that nothing moves (SC-0175). A round hole cut into a stretched piece would be an
 * ellipse in its own measures, and could take neither a thread nor an even round. The same scene
 * when the piece is even, others hang from it, or its features cannot be stretched as they are.
 */
export function settleScale(scene: Scene3D, id: string, makeId: () => string, meshOf: (id: string) => string): Scene3D {
  const node = nodeOf(scene, id), [x, y, z] = node?.scale ?? [1, 1, 1], size = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  if (!node?.shape || [x, y, z].every((value) => Math.abs(Math.abs(value) - size) <= size * 1e-9) || scene.nodes.some((other) => other.parent === id)) return scene;
  const stretch = [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1], shape = node.shape;
  let features: Feature3D[];
  if (shape.type === "part") {
    const own = shape.features.slice(0, shape.rollback);
    if (!own.length || own.some((feature) => feature.type !== "body")) return scene;
    features = own.map((feature) => (feature.type === "body" ? { ...feature, matrix: multiply4(stretch, feature.matrix) } : feature));
  } else {
    const kind = bodyShape(shape);
    if (!kind || exactFeatures(shape, "Solid")) return scene;
    features = [{ id: makeId(), name: node.name.slice(0, 150) || "Body", suppressed: false, type: "body", shape: kind === "mesh" ? { type: "mesh", mesh: meshOf(id) } : kind, matrix: multiply4(stretch, [...IDENTITY_MATRIX]), operation: "new" }];
  }
  const part: Part3D = { type: "part", features, rollback: features.length, mesh: shape.type === "part" || shape.type === "mesh" ? shape.mesh : "pending" };
  const settled: Node3D = { ...node, shape: part, scale: [1, 1, 1], pivot: [node.pivot[0] * x, node.pivot[1] * y, node.pivot[2] * z] };
  return { ...scene, nodes: scene.nodes.map((other) => (other.id === id ? settled : other)) };
}
