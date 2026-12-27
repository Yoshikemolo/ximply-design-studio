import { Injectable, computed, effect, signal, untracked } from "@angular/core";
import { NO_CHOICE } from "../../../../packages/domain/src/mesh-edit3d";
import type { PolyMesh } from "../../../../packages/domain/src/polymesh3d";
import type { RemeshOptions, RemeshWay } from "../../../../packages/domain/src/remesh3d";
import { Shape3D, nodeOf, pruneScene } from "../../../../packages/domain/src/scene3d";
import type { MeshEdit3D } from "../../../../packages/renderer-3d/src/edit-view";
import { MeshEditService } from "./mesh-edit.service";
import { ModelingService } from "./modeling.service";

/** The tools of the Remesh menu, in its order. The last one draws faces by hand on what is there. */
export const REMESH_TOOLS: readonly { id: RemeshWay | "draw"; label: string; icon: string }[] = [
  { id: "voxel", label: "Even remesh (voxels)", icon: "remesh-voxel" },
  { id: "retopology", label: "Automatic retopology", icon: "remesh-quads" },
  { id: "draw", label: "Draw a retopology on the surface", icon: "remesh-draw" },
  { id: "subdivide", label: "Subdivision surface", icon: "remesh-subdivide" },
  { id: "simplify", label: "Simplify (Decimate)", icon: "remesh-simplify" },
];
export interface RemeshJob { done: Promise<{ mesh?: PolyMesh; why?: string }>; stop(): void }
/** A worker for each job, so that one that is no longer wanted is stopped at once. */
export function startJob(mesh: PolyMesh, options: RemeshOptions): RemeshJob {
  const worker = new Worker(new URL("./remesh.worker", import.meta.url), { type: "module" });
  const done = new Promise<{ mesh?: PolyMesh; why?: string }>((resolve) => { worker.onmessage = ({ data }) => { worker.terminate(); resolve(data); }; worker.onerror = () => { worker.terminate(); resolve({ why: "" }); }; });
  worker.postMessage({ mesh, options });
  return { done, stop: () => worker.terminate() };
}
interface Tool { id: string; shape: Shape3D; options: RemeshOptions; before: PolyMesh; result: PolyMesh | null; working: boolean; why: string; loses: boolean }

/**
 * Remesh, retopology, subdivision and simplification of a piece (SC-0192). What the options would
 * give is shown while they change, and nothing reaches the document until it is applied.
 */
@Injectable({ providedIn: "root" })
export class RemeshService {
  readonly tool = signal<Tool | null>(null);
  /** The faces of what is shown, drawn over the piece. */
  readonly view = computed<MeshEdit3D | null>(() => { const tool = this.tool(); return tool && { id: tool.id, mesh: tool.result ?? tool.before, kind: "face", choice: NO_CHOICE, xray: false, pull: null, still: true }; });
  start = startJob;
  /** How long the options must rest before they are worked out, in milliseconds. */
  rest = 220;
  private job: RemeshJob | null = null;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly modeling: ModelingService, private readonly edit: MeshEditService) {
    // Undo, another piece or a change made elsewhere leaves the tool.
    effect(() => {
      const tool = this.tool();
      if (!tool) return;
      const scene = this.modeling.layer()?.scene3d, node = scene && nodeOf(scene, tool.id);
      if (node?.shape !== tool.shape || node.deform || node.locked || this.modeling.active()?.id !== tool.id || this.modeling.editId()) untracked(() => this.cancel());
    });
  }
  async open(how: RemeshWay): Promise<boolean> {
    this.cancel();
    if (this.edit.editing()) this.edit.toggle();
    this.edit.toggleDrawing(false);
    const found = await this.edit.meshToChange();
    if (!found) return false;
    if (!found.mesh.faces.length) { this.modeling.message.set("This piece has no faces to work on."); return false; }
    this.modeling.editLattice(null);
    this.modeling.message.set("");
    this.tool.set({ id: found.node.id, shape: found.node.shape!, before: found.mesh, loses: found.loses, options: startingOptions(how, found.mesh), result: null, working: true, why: "" });
    this.work();
    return true;
  }
  /** Changes some options and shows what they give once they rest. */
  patch(change: object): void {
    const tool = this.tool();
    if (!tool) return;
    this.stop();
    this.tool.set({ ...tool, options: { ...tool.options, ...change } as RemeshOptions, working: true, why: "" });
    this.timer = setTimeout(() => this.work(), this.rest);
  }
  /** The three ways to simplify have options of their own. */
  simplifyBy(by: "collapse" | "unsubdivide" | "planar"): void {
    const tool = this.tool();
    if (tool) this.patch(by === "collapse" ? { by, ratio: 0.5, symmetry: null, triangulate: false } : by === "planar" ? { by, angle: 5, all: false } : { by, iterations: 2 });
  }
  private work(): void {
    const tool = this.tool();
    if (!tool) return;
    const job = this.start(tool.before, tool.options);
    this.job = job;
    void job.done.then(({ mesh, why }) => {
      const now = this.tool();
      if (this.job !== job || !now) return;
      this.job = null;
      this.tool.set({ ...now, working: false, result: mesh ?? null, why: mesh ? "" : why || "This mesh cannot be made again with these options." });
      const next = mesh && this.edit.sceneWith(now.id, mesh);
      this.modeling.preview(next ? next.scene : null);
    });
  }
  apply(): boolean {
    const tool = this.tool();
    if (!tool?.result || tool.working) return false;
    this.modeling.preview(null);
    this.tool.set(null);
    const next = tool.result === tool.before ? null : this.edit.sceneWith(tool.id, tool.result);
    return !!next && this.modeling.commit(pruneScene(next.scene));
  }
  cancel(): void {
    this.stop();
    if (!this.tool()) return;
    this.tool.set(null);
    this.modeling.preview(null);
  }
  private stop(): void { clearTimeout(this.timer); this.job?.stop(); this.job = null; }
}
/** Values that already show something on any piece. */
export function startingOptions(how: RemeshWay, mesh: PolyMesh): RemeshOptions {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const point of mesh.points) point.forEach((v, k) => { low[k] = Math.min(low[k], v); high[k] = Math.max(high[k], v); });
  switch (how) {
    case "voxel": return { how, size: Number((Math.max(...high.map((h, k) => h - low[k])) / 40).toPrecision(2)) };
    case "retopology": return { how, faces: 2000, angle: 30 };
    case "subdivide": return { how, levels: 1, smooth: true, angle: null, corners: false, limit: true };
    case "simplify": return { how, by: "collapse", ratio: 0.5, symmetry: null, triangulate: false };
  }
}
