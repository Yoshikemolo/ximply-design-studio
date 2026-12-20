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
  | { type: "mesh"; mesh: string };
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
);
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
export const XY_PLANE: SketchPlane = { origin: [0, 0, 0], normal: [0, 0, 1], xAxis: [1, 0, 0] };
export const FLOOR_PLANE: SketchPlane = { origin: [0, 0, 0], normal: [0, 1, 0], xAxis: [1, 0, 0] };
export const SIDE_PLANE: SketchPlane = { origin: [0, 0, 0], normal: [1, 0, 0], xAxis: [0, 0, -1] };
export const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** The features the kernel will build: those not left out, before the rollback mark. */
export function activeFeatures(part: Part3D): Feature3D[] {
  return part.features.slice(0, part.rollback).filter((feature) => !feature.suppressed);
}
/** Meshes a part refers to, so they are kept when the scene is pruned. */
export function partMeshes(part: Part3D): string[] {
  return [part.mesh, ...part.features.flatMap((feature) => (feature.type === "body" && feature.shape.type === "mesh" ? [feature.shape.mesh] : []))];
}
