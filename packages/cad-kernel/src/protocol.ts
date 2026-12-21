import type { Feature3D } from "../../domain/src/part3d";
import type { Mesh3D } from "../../domain/src/scene3d";

/**
 * What the solid kernel (ADR-0044) is asked and what it answers. The page and the worker share
 * these shapes only: plain data that crosses postMessage, without classes or functions.
 */

export interface BuildOptions {
  /** Largest distance, in metres, between the true surface and its triangles; by default a thousandth of the size of the part. */
  tolerance?: number;
  /** Largest turn, in radians, between neighbouring triangles of a curved face. */
  angularTolerance?: number;
  /** How far, in metres, a picked point may be from the edge or face it names; by default a hundredth of the size of the part. */
  pickTolerance?: number;
}
/** Why a feature failed, for the page to say in the language of the person. */
export type FeatureErrorCode =
  | "invalid-input" | "invalid-profile" | "no-depth" | "nothing-to-cut" | "nothing-to-change" | "no-edges" | "no-faces"
  | "missing-mesh" | "invalid-mesh" | "mesh-too-large" | "open-mesh" | "unsupported-placement"
  | "invalid-result" | "empty-result" | "kernel";
/**
 * A feature the kernel could not build: it is left out and the following ones go on, as a CAD
 * program marks it in red. The message is an English diagnostic; the page words it from the code.
 */
export interface FeatureError { feature: string; code: FeatureErrorCode; message: string }
/** The faces of the part, its drawn edges as pairs of x, y, z ends, all packed as in Mesh3D, and what failed. */
export interface PartMesh {
  positions: string;
  normals: string;
  indices: string;
  lines: string;
  errors: FeatureError[];
}

export type KernelRequest =
  | { id: number; kind: "build"; features: Feature3D[]; bodies: Record<string, Mesh3D>; options: BuildOptions }
  | { id: number; kind: "step"; features: Feature3D[]; bodies: Record<string, Mesh3D>; options: BuildOptions }
  | { id: number; kind: "read-step"; data: ArrayBuffer; options: BuildOptions };
export type KernelResponse =
  | { id: number; ok: true; kind: "build"; result: PartMesh }
  | { id: number; ok: true; kind: "step"; result: ArrayBuffer }
  | { id: number; ok: true; kind: "read-step"; result: PartMesh }
  | { id: number; ok: false; message: string };
/** The first message to a worker: where its replaceable OpenCascade module is served. */
export interface KernelInit { kind: "init"; assets: string }

/** The folder, under the base of the application, where the build copies the OpenCascade module and its licence. */
export const KERNEL_ASSETS = "assets/cad-kernel/";
/** The glue and the WebAssembly of the module, by the names its build gives them. */
export const KERNEL_GLUE = "replicad_single.js";
export const KERNEL_WASM = "replicad_single.wasm";
/** The largest STEP file the kernel reads, as the other 3D files the editor imports. */
export const MAX_STEP = 100_000_000;
