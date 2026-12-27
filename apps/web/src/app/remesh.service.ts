import { Injectable, computed, effect, signal, untracked } from "@angular/core";
import { NO_CHOICE } from "../../../../packages/domain/src/mesh-edit3d";
import type { PolyMesh } from "../../../../packages/domain/src/polymesh3d";
import { MAX_MODIFIERS, Modifier3D, acting, isModifier } from "../../../../packages/domain/src/modifiers3d";
import { MOST_FACES, RemeshOptions, RemeshWay, facesAfter } from "../../../../packages/domain/src/remesh3d";
import { Node3D, Scene3D, nodeOf, pruneScene } from "../../../../packages/domain/src/scene3d";
import type { MeshEdit3D } from "../../../../packages/renderer-3d/src/edit-view";
import { MeshEditService } from "./mesh-edit.service";
import { ModelingService } from "./modeling.service";

const geometry = () => import("../../../../packages/renderer-3d/src/geometry");
const cache = () => import("../../../../packages/renderer-3d/src/modified");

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
/** `modifier` names the one being adjusted, and `render` are the levels of a subdivision in the final picture. */
interface Tool { id: string; node: Node3D; modifier: string | null; render: number; options: RemeshOptions; before: PolyMesh; result: PolyMesh | null; working: boolean; why: string; loses: boolean }

/**
 * Remesh, retopology, subdivision and simplification of a piece (SC-0192). What the options would
 * give is shown while they change, and nothing reaches the document until it is kept. Subdivision
 * and simplification may be kept as modifiers, which can be adjusted later (SC-0193).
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
      if (!node || node.shape !== tool.node.shape || node.deform !== tool.node.deform || node.modifiers !== tool.node.modifiers || node.locked || this.modeling.active()?.id !== tool.id || this.modeling.editId()) untracked(() => this.cancel());
    });
    effect(() => {
      const node = this.modeling.active(), scene = this.modeling.layer()?.scene3d;
      if (this.tool()) return;
      if (node?.shape && node.modifiers && scene) untracked(() => void this.look(node, scene)); else untracked(() => this.problems.set({}));
    });
  }
  /** Whether a press on Enter, or the main button, keeps a modifier. */
  readonly modifies = computed(() => { const tool = this.tool(); return !!tool && isModifier(tool.options); });
  async open(how: RemeshWay): Promise<boolean> {
    this.cancel();
    if (this.edit.editing()) this.edit.toggle();
    this.edit.toggleDrawing(false);
    return this.begin(null, (mesh) => startingOptions(how, mesh));
  }
  /** Opens the options of a modifier the piece has. */
  async adjust(id: string): Promise<boolean> {
    this.cancel();
    const modifier = this.modeling.active()?.modifiers?.find((item) => item.id === id);
    return modifier ? this.begin(modifier, () => modifier.options) : false;
  }
  private async begin(modifier: Modifier3D | null, options: (mesh: PolyMesh) => RemeshOptions): Promise<boolean> {
    const node = this.modeling.active(), scene = this.modeling.layer()?.scene3d;
    if (!node?.shape || !scene) { this.modeling.message.set("Choose a piece with a shape to edit its mesh."); return false; }
    if (node.locked) { this.modeling.message.set("Unlock the piece to edit its mesh."); return false; }
    const { shapePolygons } = await geometry();
    if (this.modeling.layer()?.scene3d !== scene || this.modeling.active()?.id !== node.id) return false;
    // A new step works on what is seen; a modifier, on what those before it leave.
    const { mesh } = shapePolygons(node, scene.meshes, this.earlier(node, modifier?.id ?? null));
    if (!mesh.faces.length) { this.modeling.message.set("This piece has no faces to work on."); return false; }
    this.modeling.editLattice(null);
    this.modeling.message.set("");
    this.tool.set({ id: node.id, node, modifier: modifier?.id ?? null, render: modifier?.render ?? 2, before: mesh, loses: this.edit.loses(scene, node), options: options(mesh), result: null, working: true, why: "" });
    this.work();
    return true;
  }
  private earlier(node: Node3D, before: string | null) { const list = node.modifiers ?? [], at = list.findIndex((item) => item.id === before); return acting(at < 0 ? list : list.slice(0, at), false); }
  /** The levels of the final picture, which the view does not show. */
  setRender(render: number): void { const tool = this.tool(); if (tool) this.tool.set({ ...tool, render, why: "" }); }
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
    void Promise.all([job.done, cache()]).then(([{ mesh, why }, { rememberModified }]) => {
      const now = this.tool(), scene = this.modeling.layer()?.scene3d;
      if (this.job !== job || !now) return;
      this.job = null;
      this.tool.set({ ...now, working: false, result: mesh ?? null, why: mesh ? "" : why || "This mesh cannot be made again with these options." });
      if (!mesh || !scene) { this.modeling.preview(null); return; }
      // The views find it made when it stays as a modifier.
      if (isModifier(now.options)) rememberModified(now.node, scene.meshes, [...this.earlier(now.node, now.modifier), now.options], mesh);
      this.modeling.preview(now.modifier ? this.withModifier(scene, now) : this.edit.sceneWith(now.id, mesh, true)!.scene);
    });
  }
  private withModifier(scene: Scene3D, tool: Tool): Scene3D | null {
    const options = tool.options;
    if (!isModifier(options)) return null;
    const list = tool.node.modifiers ?? [], next: Modifier3D = { id: tool.modifier ?? crypto.randomUUID(), on: true, options, ...(options.how === "subdivide" ? { render: tool.render } : {}) };
    const modifiers = tool.modifier ? list.map((item) => (item.id === tool.modifier ? next : item)) : [...list, next];
    return { ...scene, nodes: scene.nodes.map((node) => (node.id === tool.id ? { ...node, modifiers } : node)) };
  }
  /** Keeps the options as a modifier: the shape stays as it is, and they can be changed later. */
  keep(): boolean {
    const tool = this.tool(), scene = this.modeling.layer()?.scene3d;
    if (!tool?.result || tool.working || !scene || !isModifier(tool.options)) return false;
    const refuse = (why: string) => { this.tool.set({ ...tool, why }); return false; };
    if (!tool.modifier && (tool.node.modifiers?.length ?? 0) >= MAX_MODIFIERS) return refuse("A piece takes up to 8 modifiers. Apply or remove one first.");
    if (tool.options.how === "subdivide" && facesAfter(tool.before, tool.render) > MOST_FACES) return refuse("The levels of the render would make too many faces. Choose fewer.");
    const next = this.withModifier(scene, tool);
    this.modeling.preview(null);
    this.tool.set(null);
    return !!next && this.modeling.commit(next);
  }
  /** Why a modifier of the active piece does nothing, by its name. */
  readonly problems = signal<Readonly<Record<string, string>>>({});
  private async look(node: Node3D, scene: Scene3D): Promise<void> {
    const { shapePolygons } = await geometry(), found: Record<string, string> = {}, before: Modifier3D[] = [];
    for (const item of node.modifiers ?? []) { before.push(item); if (acting([item], false).length) { const { why } = shapePolygons(node, scene.meshes, acting(before, false)); if (why) found[item.id] = why; } }
    if (this.modeling.active() === node) this.problems.set(found);
  }
  /** Puts what is seen in the place of the shape, for good. */
  apply(): boolean {
    const tool = this.tool();
    if (!tool?.result || tool.working) return false;
    this.modeling.preview(null);
    this.tool.set(null);
    const next = tool.result === tool.before ? null : this.edit.sceneWith(tool.id, tool.result, true);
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
