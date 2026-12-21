import { MAX_MESHES, validMesh, validFeatures, type Mesh3D } from "../../domain/src/scene3d";
import { buildPartNow, exportStepNow, readStepNow, useOpenCascade, type OpenCascade } from "./kernel";
import { MAX_STEP, type BuildOptions, type KernelRequest, type KernelResponse } from "./protocol";

/**
 * Answers the requests of the page to the solid kernel. It is what the worker runs, written
 * without the worker so tests call it directly. OpenCascade is loaded at the first request only.
 */
export interface Answer { response: KernelResponse; transfer: ArrayBuffer[] }

const positive = (value: unknown) => value === undefined || (typeof value === "number" && Number.isFinite(value) && value > 0);
function validOptions(value: unknown): value is BuildOptions {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const options = value as Record<string, unknown>;
  return Object.keys(options).every((key) => ["tolerance", "angularTolerance", "pickTolerance"].includes(key) && positive(options[key]));
}
function validBodies(value: unknown): value is Record<string, Mesh3D> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const entries = Object.entries(value as Record<string, unknown>);
  return entries.length <= MAX_MESHES && entries.every(([key, mesh]) => typeof mesh === "object" && mesh !== null && (mesh as Mesh3D).id === key && validMesh(mesh as Mesh3D));
}

export function createKernelHandler(load: () => Promise<OpenCascade>): (request: unknown) => Promise<Answer> {
  let ready: Promise<void> | null = null;
  return async (value) => {
    const request = value as Partial<KernelRequest> | null;
    const id = typeof request?.id === "number" ? request.id : -1;
    const refuse = (message: string): Answer => ({ response: { id, ok: false, message }, transfer: [] });
    if (!request || (request.kind !== "build" && request.kind !== "step" && request.kind !== "read-step") || id < 0) return refuse("Unknown request");
    // What the worker is asked is checked as strictly as a stored scene: it is data, never code.
    if (request.kind === "read-step") {
      if (!(request.data instanceof ArrayBuffer) || !request.data.byteLength || request.data.byteLength > MAX_STEP || !validOptions(request.options)) return refuse("Invalid request");
    } else if (!validFeatures(request.features) || !validBodies(request.bodies) || !validOptions(request.options)) return refuse("Invalid request");
    ready ??= load().then(useOpenCascade);
    try {
      await ready;
    } catch {
      ready = null;
      return refuse("The solid kernel could not be loaded");
    }
    try {
      if (request.kind === "build") return { response: { id, ok: true, kind: "build", result: buildPartNow(request.features, request.bodies, request.options) }, transfer: [] };
      if (request.kind === "read-step") return { response: { id, ok: true, kind: "read-step", result: await readStepNow(request.data, request.options) }, transfer: [] };
      const step = await exportStepNow(request.features, request.bodies, request.options);
      return { response: { id, ok: true, kind: "step", result: step }, transfer: [step] };
    } catch (error) {
      return refuse(error instanceof Error && error.message ? error.message : "The solid kernel failed");
    }
  };
}
