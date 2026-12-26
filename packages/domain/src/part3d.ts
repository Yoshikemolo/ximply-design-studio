import type { Outline3D, Vec3 } from "./scene3d";

/**
 * Parametric parts (FEAT-0014, ADR-0044): a list of features evaluated in order by a solid
 * modelling kernel, as a CAD program builds a part. Sketches on planes are extruded or revolved
 * to make, add to, cut or intersect the solid; edges are rounded or chamfered; walls are
 * hollowed; other bodies are combined. The scene keeps the result as a mesh as well, so the part
 * draws, renders and exports without the kernel; the kernel is needed only to change it.
 *
 * Edges and faces are named by points on them in the coordinates of the part, and found again
 * after each rebuild as the nearest ones: names of the kernel change from one rebuild to the next.
 */
export interface SketchPlane {
  origin: Vec3;
  /** Unit vectors: the plane faces along normal, and x of the sketch runs along xAxis. */
  normal: Vec3;
  xAxis: Vec3;
}
export type Operation = "new" | "add" | "remove" | "intersect";
export type EdgeQuery =
  | { kind: "all" }
  /** The edges a feature made, such as the rim of an extrusion. */
  | { kind: "feature"; feature: string }
  /** Points on chosen edges, as x, y, z triples. */
  | { kind: "picked"; points: number[] };
/** Points on chosen faces, as x, y, z triples. */
export interface FaceQuery { points: number[] }
export type BodyShape =
  | { type: "box"; size: Vec3 }
  | { type: "sphere"; radius: number }
  | { type: "cylinder"; radius: number; height: number }
  | { type: "cone"; bottom: number; top: number; height: number }
  | { type: "torus"; radius: number; tube: number }
  /** A stored mesh of the scene, closed, taken as a solid. */
  | { type: "mesh"; mesh: string }
  /** The exact solid of a list of features of its own, built apart and then placed: a part, a drawing or a turned profile used as a tool. */
  | { type: "part"; features: Feature3D[] };
interface Base { id: string; name: string; suppressed: boolean }
export type Feature3D = Base & (
  | { type: "extrude"; plane: SketchPlane; profile: Outline3D[]; depth: number; /** Depth to the other side; 0 for none. */ back: number; symmetric: boolean; /** Taper of the walls, degrees. */ draft: number; operation: Operation }
  | { type: "revolve"; plane: SketchPlane; profile: Outline3D[]; /** The axis of the sketch it turns about: its x or y axis through the origin. */ axis: "x" | "y"; angle: number; operation: Operation }
  | { type: "fillet"; edges: EdgeQuery; radius: number }
  | { type: "chamfer"; edges: EdgeQuery; distance: number }
  | { type: "shell"; faces: FaceQuery; thickness: number }
  /** A body placed by a matrix of 16 numbers, by columns, as glTF stores them. */
  | { type: "body"; shape: BodyShape; matrix: number[]; operation: Operation }
  | { type: "mirror"; plane: SketchPlane }
  | { type: "pattern"; /** Linear along a direction, or circular about an axis through a point. */ mode: "linear" | "circular"; direction: Vec3; point: Vec3; count: number; /** Step in metres, or the whole angle in degrees. */ step: number }
  /**
   * A 60 degree metric screw thread cut along a round face. The one picked point names a circular
   * edge: the rim of a cylinder for an external thread, as on a screw, or of a hole for an internal
   * one, as in a nut. The thread starts at that rim and runs length into the material.
   */
  | { type: "thread"; edges: { kind: "picked"; points: number[] }; pitch: number; length: number; /** Radial depth; by default the ISO metric one, see threadDepth. */ depth?: number; external: boolean; turn: "right" | "left" }
  /**
   * A solid through closed outlines in order, each on its own plane, as a loft of a CAD program
   * (SC-0181): smooth through them, or ruled, with straight sides between neighbours.
   */
  | { type: "loft"; sections: LoftSection[]; ruled: boolean; operation: Operation }
);
/** One outline of a loft: points of its plane, x then y, as the outlines of a sketch. */
export interface LoftSection { plane: SketchPlane; points: number[] }
export type FeatureType = Feature3D["type"];
export interface Part3D {
  type: "part";
  features: Feature3D[];
  /** Features after this many are left out, to look at or change an earlier state. */
  rollback: number;
  /** The last result of the kernel, kept in the meshes of the scene: its faces, and its edges as lines. */
  mesh: string;
}
export const MAX_FEATURES = 200;
/** How deep parts may be used inside parts, and how many features a part may hold with all of those. */
export const MAX_PART_DEPTH = 8;
export const MAX_PART_FEATURES = 1000;
/**
 * The ISO metric depth of a thread of a pitch (ISO 68-1): 17/24 of the height H of the 60 degree
 * fundamental triangle, 0.6134 P, on a screw, and 5/8 H, 0.5413 P, in a nut.
 */
export function threadDepth(pitch: number, external: boolean): number {
  return (external ? 0.6134 : 0.5413) * pitch;
}
export const XY_PLANE: SketchPlane = { origin: [0, 0, 0], normal: [0, 0, 1], xAxis: [1, 0, 0] };
export const FLOOR_PLANE: SketchPlane = { origin: [0, 0, 0], normal: [0, 1, 0], xAxis: [1, 0, 0] };
export const SIDE_PLANE: SketchPlane = { origin: [0, 0, 0], normal: [1, 0, 0], xAxis: [0, 0, -1] };
export const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** The features the kernel will build: those not left out, before the rollback mark. */
export function activeFeatures(part: Part3D): Feature3D[] {
  return part.features.slice(0, part.rollback).filter((feature) => !feature.suppressed);
}
/** The stored meshes features are built from, those of the parts inside them included. */
export function featureMeshes(features: readonly Feature3D[]): string[] {
  return features.flatMap((feature) => (feature.type !== "body" ? [] : feature.shape.type === "mesh" ? [feature.shape.mesh] : feature.shape.type === "part" ? featureMeshes(feature.shape.features) : []));
}
/** How many lists of features lie one inside another, and how many features they hold in all. */
export function partSize(features: readonly Feature3D[]): { depth: number; count: number } {
  let depth = 0, count = features.length;
  for (const feature of features) if (feature.type === "body" && feature.shape.type === "part") {
    const inner = partSize(feature.shape.features);
    depth = Math.max(depth, inner.depth);
    count += inner.count;
  }
  return { depth: depth + 1, count };
}
/** Meshes a part refers to, so they are kept when the scene is pruned. */
export function partMeshes(part: Part3D): string[] {
  return [part.mesh, ...featureMeshes(part.features)];
}
