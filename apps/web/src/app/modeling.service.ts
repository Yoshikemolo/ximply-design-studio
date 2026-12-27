import type { Station } from "../../../../packages/domain/src/project3d";
import type { ReadyMaterial } from "../../../../packages/domain/src/material-library";
import { type MaterialControl, fitGraph, setControl, validGraph } from "../../../../packages/domain/src/material-graph";
import { pictureName, readPicture } from "./picture-files";
import type { PicturePlace } from "../../../../packages/renderer-3d/src/viewport";
import { Modifier3D, acting } from "../../../../packages/domain/src/modifiers3d";
import { packPolyMesh } from "../../../../packages/domain/src/polymesh-store3d";
import { Injectable, computed, effect, signal, untracked } from "@angular/core";
import type { Layer, StudioDocument } from "../../../../packages/domain/src/document";
import { DrawingScale, TurnAxis, drawingOutlines, drawingPath, drawingProfile, drawingScale } from "../../../../packages/domain/src/drawing3d";
import {
  Camera3D, CornerFraming, Layout3D, Light3D, MapSlot, Mesh3D, SphereKind, asSphere, Material3D, Node3D, PRIMITIVES, PrimitiveType, Scene3D, Shape3D, Vec3, View3D, World3D, copyNodes, emptyScene, freeName, linkNodes, moveInsertion, newCamera, newLight,
  newMaterial, newNode, nodeOf, patchNode, pruneScene, removeNodes, sortNodes, transformNodes, withDescendants, validMesh, pageInk } from "../../../../packages/domain/src/scene3d";
import { Matrix4, packedLength, quatFromDegrees } from "../../../../packages/domain/src/space3d";
import { DEFAULT_RASTER_OPTIONS } from "../../../../packages/domain/src/rasterize";
import { Combine, asPart, bodyShape, combineProblem, combinedPart, withoutTools } from "../../../../packages/domain/src/combine3d";
import { settleScale } from "../../../../packages/domain/src/even-scale3d";
import type { EdgeQuery, Feature3D, Part3D } from "../../../../packages/domain/src/part3d";
import type { CadKernel } from "../../../../packages/cad-kernel/src/client";
import type { FeatureError } from "../../../../packages/cad-kernel/src/protocol";
import type { BuiltPart } from "../../../../packages/domain/src/scene3d-generation";
import type { SceneCamera } from "../../../../packages/renderer-3d/src/stage";
import type { ExportFormat } from "../../../../packages/renderer-3d/src/exchange";
import type { Gizmo, Shading } from "../../../../packages/renderer-3d/src/viewport";
import { Lattice3D, LatticeKind, newLattice } from "../../../../packages/domain/src/ffd3d";
import { PartKind, PartPick, PickArea, PickMode, PickWhat, climb, combine, combineParts, resolvePicks, topOf } from "../../../../packages/domain/src/select3d";
import { EditorService } from "./editor.service";
import { withName } from "./i18n";
import { canBecomeMesh, modelingMenu } from "./modeling-menu";

const SETTINGS_KEY = "xds-3d-settings";
export interface Settings3D {
  shading: Shading;
  grid: boolean;
  helpers: boolean;
  /** Wireframe leaves out the diagonal of each flat four-sided face. */
  plainWires: boolean;
  frame: boolean;
  snap: boolean;
  snapMove: number;
  snapTurn: number;
  snapSize: number;
  /** How many pixels the picture on the page has for each of its own. */
  detail: 1 | 2 | 3;
  unit: "m" | "cm" | "mm";
  /**
   * The tools of the Select and Direct selection families (SC-0185): what a press chooses, the
   * area a drag makes, and which parts of a piece. Whether an area takes what it touches or only
   * what lies inside it is the preference of the page, shared by every workspace.
   */
  pickWhat: PickWhat;
  pickArea: PickArea;
  partKind: PartKind;
}
export const SETTINGS_3D: Settings3D = { shading: "material", grid: true, helpers: true, plainWires: true, frame: true, snap: false, snapMove: 0.1, snapTurn: 15, snapSize: 0.1, detail: 2, unit: "m", pickWhat: "object", pickArea: "click", partKind: "face" };
export function validSettings3D(value: unknown): Settings3D {
  const given = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>, base = SETTINGS_3D;
  const flag = (key: "grid" | "helpers" | "plainWires" | "frame" | "snap") => (typeof given[key] === "boolean" ? (given[key] as boolean) : base[key]);
  const step = (key: "snapMove" | "snapTurn" | "snapSize", most: number) => (typeof given[key] === "number" && (given[key] as number) > 0 && (given[key] as number) <= most ? (given[key] as number) : base[key]);
  const one = <T>(key: keyof Settings3D, options: readonly T[]) => (options.includes(given[key] as T) ? (given[key] as T) : (base[key] as T));
  return {
    shading: one("shading", ["rendered", "material", "solid", "outline", "wire"] as const), grid: flag("grid"), helpers: flag("helpers"), plainWires: flag("plainWires"), frame: flag("frame"), snap: flag("snap"),
    snapMove: step("snapMove", 1000), snapTurn: step("snapTurn", 180), snapSize: step("snapSize", 10), detail: one("detail", [1, 2, 3] as const), unit: one("unit", ["m", "cm", "mm"] as const),
    pickWhat: one("pickWhat", ["object", "group", "part"] as const), pickArea: one("pickArea", ["click", "rectangle", "ellipse", "lasso"] as const), partKind: one("partKind", ["vertex", "edge", "face"] as const), 
  };
}
export const PRIMITIVE_NAMES: Readonly<Record<PrimitiveType, string>> = { box: "Cube", sphere: "Sphere", quadSphere: "Quad sphere", icoSphere: "Ico sphere", cylinder: "Cylinder", torus: "Torus", capsule: "Capsule", plane: "Plane" };
export const LIGHT_NAMES: Readonly<Record<Light3D["type"], string>> = { sun: "Sun", point: "Point light", spot: "Spotlight", area: "Area light" };
const newId = () => crypto.randomUUID();
/** Why the last step of a part failed, said in the view; the list marks it in red as well. */
const FAILED_STEP: Readonly<Record<string, string>> = {
  "no-edges": "No edge to change here.", "no-faces": "No face to open here.", "nothing-to-cut": "The tool does not touch the piece.", "empty-result": "Nothing would be left.",
  "invalid-result": "The result would not be a valid solid: try a smaller size.", "invalid-input": "A size of this step is not possible.",
};
/** Why pieces were not combined, naming the one that could not be used: they all stay as they were. */
const NOT_COMBINED: Readonly<Record<string, string>> = {
  "empty-result": "Nothing would be left with “{name}”, so the pieces stay as they were. The first piece chosen stays and the others act on it: try choosing them in the other order.",
  "nothing-to-cut": "“{name}” does not touch the first piece chosen, so the pieces stay as they were. Move it, or leave it out.",
  "open-mesh": "“{name}” is not closed: its surface has gaps, so it has no inside. The pieces stay as they were. Close its gaps or make it again, or choose another piece.",
  "mesh-too-large": "“{name}” has too many triangles to be used as a solid, so the pieces stay as they were. Use a version with fewer triangles.",
  "unsupported-placement": "“{name}” has no size along one of its axes, so the pieces stay as they were. Give it a size and try again.",
  "invalid-result": "The result with “{name}” would not be a valid solid, so the pieces stay as they were. Move or resize it a little and try again.",
};
const NOT_USED = "The solid kernel could not use “{name}”, so the pieces stay as they were. Move or resize it a little, or use a simpler piece.";
const NOTHING = emptyScene();
/** Points picked on a piece once its scale is kept in its shape. */
const stretchedPoints = (points: readonly number[], scale: Vec3): number[] => points.map((value, index) => value * scale[index % 3]);
const partFeatures = (node: Node3D | undefined): readonly Feature3D[] => (node?.shape?.type === "part" ? node.shape.features : []);

/**
 * The 3D Modeling workspace (FEAT-0014): which 3D object of the page is open, what is chosen in
 * it and every change to it. A change is one step of the history of the document, and the
 * picture that the page shows is drawn again after it.
 */
@Injectable({ providedIn: "root" })
export class ModelingService {
  readonly layerId = signal<string | null>(null);
  readonly gizmo = signal<Gizmo>("move");
  readonly local = signal(false);
  readonly message = signal("");
  readonly busy = signal("");
  readonly settings = signal<Settings3D>(ModelingService.load());
  /** The workspace opens with this dialog, when a menu of the page asks for it. */
  readonly request = signal<"export" | null>(null);
  /** The graphics card that draws, once anything 3D has been drawn. */
  readonly card = signal<{ name: string; software: boolean } | null>(null);
  private readonly picked = signal<readonly string[]>([]);
  /** Chosen faces, edges or corners of pieces, while parts are chosen (SC-0185). */
  private readonly partsPicked = signal<readonly PartPick[]>([]);
  /** The scene as a drag leaves it, until it ends. */
  private readonly draft = signal<Scene3D | null>(null);
  readonly layer = computed<Layer | null>(() => this.editor.document().layers.find((layer) => layer.id === this.layerId() && layer.scene3d) ?? null);
  readonly scene = computed<Scene3D>(() => this.draft() ?? this.layer()?.scene3d ?? NOTHING);
  readonly selection = computed(() => this.picked().filter((id) => this.scene().nodes.some((node) => node.id === id)));
  readonly parts = computed(() => this.settings().pickWhat !== "part" ? [] : this.partsPicked().filter((part) => this.scene().nodes.some((node) => node.id === part.id)));
  readonly partCount = computed(() => this.parts().reduce((sum, part) => sum + part.points.length / 3, 0));
  readonly active = computed(() => nodeOf(this.scene(), this.selection().at(-1)));
  readonly objects = computed(() => this.editor.document().layers.filter((layer) => layer.scene3d));
  readonly material = computed(() => this.scene().materials.find((material) => material.id === this.active()?.material));
  private camera?: SceneCamera;
  private timer?: ReturnType<typeof setTimeout>;
  private drawing: Promise<void> = Promise.resolve();

  constructor(private readonly editor: EditorService) {
    // The stroke of a 3D object in Drawing colours its lines on the page: a change draws it again.
    let inks = new Map<string, string>();
    effect(() => {
      const next = new Map(this.editor.document().layers.filter((layer) => layer.scene3d).map((layer) => [layer.id, JSON.stringify(pageInk(layer, 1) ?? null)] as const));
      const changed = [...next].filter(([id, ink]) => inks.has(id) && inks.get(id) !== ink).map(([id]) => id);
      inks = next;
      for (const id of changed) void untracked(() => this.render(id));
    });
  }

  private static load(): Settings3D {
    try { return validSettings3D(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}")); } catch { return SETTINGS_3D; }
  }
  set(change: Partial<Settings3D>): void {
    if (change.pickWhat && change.pickWhat !== this.settings().pickWhat || change.partKind && change.partKind !== this.settings().partKind) this.partsPicked.set([]);
    this.settings.set(validSettings3D({ ...this.settings(), ...change }));
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings())); } catch { /* They last until the page closes. */ }
  }

  /** Opens the chosen 3D object of the page, or the one that was open, or leaves an empty space to start in. */
  enter(): void {
    const chosen = this.editor.selected();
    if (chosen?.scene3d) this.open(chosen.id);
    else if (!this.layer()) this.open(this.objects().at(-1)?.id ?? null);
  }
  open(id: string | null): void {
    if (id !== this.layerId()) { this.picked.set([]); this.partsPicked.set([]); this.draft.set(null); this.editLattice(null); this.editId.set(null); }
    this.layerId.set(id);
  }
  /** The page must show the last change before anybody sees it again. */
  async leave(): Promise<void> {
    this.draft.set(null);
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; await this.render(); }
    await this.drawing;
  }
  /** The piece whose mesh is being edited (SC-0188). Choosing another one ends it. */
  readonly editId = signal<string | null>(null);
  /** What a drag of the mesh shows until it ends. */
  preview(scene: Scene3D | null): void { this.draft.set(scene); }
  pick(id: string | null, add = false): void {
    if (id !== this.editId() || add) this.editId.set(null);
    if (!id) { if (!add) this.picked.set([]); return; }
    const now = this.selection();
    this.picked.set(!add ? [id] : now.includes(id) ? now.filter((item) => item !== id) : [...now, id]);
  }
  /**
   * A press on a piece by the way of choosing in the header: Select takes the whole linked set,
   * Group selection climbs one level with each press (SC-0185).
   */
  pickAt(id: string | null, add = false): void {
    if (!id) { this.pick(null, add); return; }
    if (this.settings().pickWhat !== "group") { this.pick(topOf(this.scene(), id), add); return; }
    const level = this.levelAt(id);
    this.groupPress = { id, level };
    // With Shift a first press turns the piece over; a press that climbs adds the level, keeping the rest.
    if (add && level !== id) this.picked.set(combine(this.selection(), [level], "add")); else this.pick(level, add);
  }
  private levelAt(id: string): string {
    const last = this.groupPress;
    return climb(this.scene(), id, last?.id === id && this.selection().includes(last.level) ? last.level : null);
  }
  /** What a press on a piece, or an area that met some, would choose, for the view to light it first (SC-0189). */
  wouldPick(ids: readonly string[], area = false): string[] {
    if (this.settings().pickWhat !== "group") return resolvePicks(this.scene(), ids, "object");
    return area ? [...ids] : ids.map((id) => this.levelAt(id));
  }
  /** The piece last pressed with Group selection and the level it reached. */
  private groupPress?: { id: string; level: string };
  /** The pieces an area met, chosen by the way of choosing in the header. */
  pickMany(ids: readonly string[], mode: PickMode): void {
    const met = resolvePicks(this.scene(), ids, this.settings().pickWhat === "group" ? "group" : "object");
    this.picked.set(combine(this.selection(), met, mode));
  }
  /** Faces, edges or corners met by a press or an area; the pieces they belong to are chosen with them. */
  pickParts(met: readonly PartPick[], mode: PickMode): void {
    const parts = combineParts(this.parts(), met.filter((part) => part.kind === this.settings().partKind), mode);
    this.partsPicked.set(parts);
    this.picked.set([...new Set(parts.map((part) => part.id))]);
  }
  pickAll(): void { this.picked.set(this.scene().nodes.filter((node) => !node.locked && node.visible).map((node) => node.id)); }

  // ---- Changes --------------------------------------------------------------------------------
  /** One step of the history. The first one makes the object on the page. */
  commit(next: Scene3D | null, pick?: readonly string[]): boolean {
    this.draft.set(null);
    if (!next) return false;
    const layer = this.layer();
    if (next === layer?.scene3d) return false;
    if (layer && this.editor.isEffectivelyLocked(layer)) { this.message.set("Unlock the 3D object on the page to change it."); return false; }
    const id = layer ? this.editor.changeScene(layer.id, next) : this.editor.addScene(next, this.name());
    if (!id) { this.message.set(this.editor.status()); return false; }
    this.message.set("");
    this.layerId.set(id);
    if (pick) this.picked.set(pick);
    this.renderSoon();
    return true;
  }
  private name(): string { return freeName(this.editor.document().layers, "3D object"); }
  private change(update: (scene: Scene3D) => Scene3D | null, pick?: readonly string[]): boolean { return this.commit(update(this.layer()?.scene3d ?? emptyScene()), pick); }

  add(name: string, extra: Partial<Node3D>, parent: string | null = null, meshes: readonly Mesh3D[] = []): string {
    const id = newId(), scene = this.layer()?.scene3d ?? emptyScene();
    const drawn = !!extra.shape && !extra.material, first = drawn && !scene.materials.length;
    const material = first ? newMaterial(newId(), "Material") : scene.materials.find((item) => item.id === this.material()?.id) ?? scene.materials[0];
    const node = newNode(id, freeName(scene.nodes, name), { parent, ...(drawn && material ? { material: material.id } : {}), ...extra });
    this.commit({ ...scene, ...(meshes.length ? { meshes: [...scene.meshes, ...meshes] } : {}), materials: first ? [...scene.materials, material] : scene.materials, nodes: sortNodes([...scene.nodes, node]) }, [id]);
    return id;
  }
  addPrimitive(type: PrimitiveType): void {
    const shape = PRIMITIVES[type];
    // It stands on the ground instead of being half under it.
    this.add(PRIMITIVE_NAMES[type], { shape: structuredClone(shape), position: [0, type === "plane" ? 0 : type === "torus" ? 0.55 : type === "capsule" ? 0.6 : 0.5, 0], ...(type === "plane" ? { rotation: quatFromDegrees([-90, 0, 0]) } : {}) });
  }
  addLight(type: Light3D["type"]): void {
    this.add(LIGHT_NAMES[type], { light: newLight(type), position: [1.6, 2.6, 1.8], rotation: quatFromDegrees([-50, 38, 0]) });
  }
  /** A camera where the view is now, so that it frames the same. */
  addCamera(place: Pick<Node3D, "position" | "rotation">): void { this.add("Camera", { camera: newCamera({ fov: this.scene().view.fov }), ...place }); }
  group(): void {
    const ids = this.selection(), id = newId();
    if (!ids.length) return;
    this.change((scene) => linkNodes({ ...scene, nodes: sortNodes([...scene.nodes, newNode(id, freeName(scene.nodes, "Group"))]) }, ids.filter((item) => !ids.includes(nodeOf(scene, item)!.parent ?? "")), id), [id]);
  }
  link(parent: string | null): void {
    const ids = this.selection().filter((id) => id !== parent);
    const next = ids.length ? linkNodes(this.scene(), ids, parent) : null;
    if (!next) { if (ids.length) this.message.set("A piece cannot be linked to one that hangs from it."); return; }
    this.commit(next);
  }
  linkTo(ids: readonly string[], parent: string | null): void { this.picked.set(ids); this.link(parent); }
  /** How the open views frame pieces from the corner, for those left without their camera. */
  cornerFraming?: CornerFraming;
  /** Deletes the chosen pieces with what hangs from them, in one step. Locked pieces stay, as on the page. */
  remove(): void {
    const chosen = this.selection(), ids = chosen.filter((id) => !nodeOf(this.scene(), id)?.locked);
    if (ids.length) this.change((scene) => removeNodes(scene, ids, this.cornerFraming), chosen.filter((id) => !ids.includes(id)));
    else if (chosen.length) this.message.set("Unlock the piece to delete it.");
  }
  duplicate(): void {
    const ids = this.selection();
    if (!ids.length) return;
    const scene = this.scene(), own = ids.filter((id) => !ids.some((other) => other !== id && withDescendants(scene, [other]).has(id)));
    const { scene: copied, ids: copies } = copyNodes(scene, own, newId);
    let named = copied;
    for (const id of copies) named = patchNode(named, id, { name: freeName(named.nodes.filter((node) => node.id !== id), nodeOf(named, id)!.name) });
    this.commit(named, copies);
  }
  patch(id: string, patch: Partial<Node3D>): void { this.change((scene) => patchNode(scene, id, patch)); }
  patchShape(id: string, patch: object): void {
    const node = nodeOf(this.scene(), id);
    if (node?.shape) this.patch(id, { shape: { ...node.shape, ...patch } as Shape3D });
  }
  /** Turns a ball into another kind of ball of the same radius. */
  sphereKind(id: string, kind: SphereKind): void { const node = nodeOf(this.scene(), id); if (node?.shape && node.shape.type !== kind) this.patch(id, { shape: asSphere(node.shape, kind) }); }
  patchLight(id: string, patch: Partial<Light3D>): void { const node = nodeOf(this.scene(), id); if (node?.light) this.patch(id, { light: { ...node.light, ...patch } }); }
  patchCamera(id: string, patch: Partial<Camera3D>): void { const node = nodeOf(this.scene(), id); if (node?.camera) this.patch(id, { camera: { ...node.camera, ...patch } }); }
  insertion(id: string, pivot: Vec3): void { this.change((scene) => moveInsertion(scene, id, pivot)); }
  patchWorld(patch: Partial<World3D>): void { this.change((scene) => ({ ...scene, world: { ...scene.world, ...patch } })); }
  toggle(key: "visible" | "locked"): void {
    const ids = new Set(this.selection()), on = this.scene().nodes.some((node) => ids.has(node.id) && node[key]);
    if (ids.size) this.change((scene) => ({ ...scene, nodes: scene.nodes.map((node) => (ids.has(node.id) ? { ...node, [key]: !on } : node)) }));
  }
  showAll(): void { this.change((scene) => (scene.nodes.some((node) => !node.visible) ? { ...scene, nodes: scene.nodes.map((node) => (node.visible ? node : { ...node, visible: true })) } : scene)); }
  /** A drag of the handles: what is chosen as it goes, and one step when it ends. */
  drag(delta: Matrix4, done: boolean, copy = false): void {
    const stored = this.layer()?.scene3d, ids = this.selection();
    if (!stored || !ids.length) return;
    const still = delta.every((value, index) => Math.abs(value - (index % 5 ? 0 : 1)) < 1e-9);
    if (copy && !still) {
      // Alt, as on the page: copies go where the drag ends and the originals stay.
      const own = ids.filter((id) => !ids.some((other) => other !== id && withDescendants(stored, [other]).has(id)));
      const { scene: copied, ids: copies } = copyNodes(stored, own, newId);
      let named = transformNodes(copied, copies, delta);
      for (const id of copies) named = patchNode(named, id, { name: freeName(named.nodes.filter((node) => node.id !== id), nodeOf(named, id)!.name) });
      if (done) this.commit(named, copies); else this.draft.set(named);
      return;
    }
    const next = still ? stored : transformNodes(stored, ids, delta);
    if (done) this.commit(next); else this.draft.set(next);
  }
  /** Where the view stands is kept with the object, but it is not a step to undo. */
  view(view: Partial<View3D>): void { this.paneView(this.layout().main, view); }

  // ---- Divided screen ---------------------------------------------------------------------------
  /** The views of the workspace: one, unless the screen has been divided. The main one is the view of the scene. */
  readonly layout = computed<Layout3D>(() => {
    const scene = this.scene();
    return scene.layout ?? { split: "single", panes: [{ name: "Perspective", view: scene.view }], main: 0 };
  });
  private keepLayout(layout: Layout3D): void {
    const layer = this.layer();
    if (!layer || this.draft()) return;
    // A page that looks through a camera of the scene keeps it while the views move.
    const { layout: _old, ...scene } = layer.scene3d!, view = scene.view.camera ? scene.view : layout.panes[layout.main].view;
    this.editor.refreshScene(layer.id, { ...scene, view, layout });
    // The page follows the main view: where it looks from and how it draws.
    if (view !== scene.view || _old?.panes[_old.main]?.shading !== layout.panes[layout.main]?.shading || _old?.main !== layout.main) this.renderSoon();
  }
  /** Divides the screen as Blender does: four views are top, front, right and the one there was, which stays the main one. */
  split(split: Layout3D["split"]): void {
    const now = this.layout(), main = now.panes[now.main], flat = (name: string, position: Vec3): { name: string; view: View3D } => ({ name, view: { ...main.view, camera: null, orthographic: true, target: main.view.target, position: position.map((value, index) => main.view.target[index] + value * this.reach(main.view)) as Vec3 } });
    const top = flat("Top", [0, 1, 0.0001]), front = flat("Front", [0, 0, 1]), right = flat("Right", [1, 0, 0]);
    const panes = split === "single" ? [main] : split === "quad" ? [top, front, right, main] : split === "columns" ? [main, front] : [main, top];
    this.keepLayout({ split, panes, main: split === "quad" ? 3 : 0 });
  }
  private reach(view: View3D): number { return Math.hypot(...view.position.map((value, index) => value - view.target[index])) || 4; }
  paneView(index: number, patch: Partial<View3D>): void {
    const now = this.layout(), pane = now.panes[index];
    if (!pane) return;
    this.keepLayout({ ...now, panes: now.panes.map((item, at) => (at === index ? { ...item, view: { ...item.view, ...patch } } : item)) });
  }
  /** Looks through a camera of the scene in the main view, which the page follows, or leaves it. */
  lookThrough(camera: string | null): void {
    const layer = this.layer();
    if (!layer || this.draft()) return;
    const scene = layer.scene3d!, view = { ...scene.view, camera }, layout = scene.layout;
    this.editor.refreshScene(layer.id, { ...scene, view, ...(layout ? { layout: { ...layout, panes: layout.panes.map((pane, index) => (index === layout.main ? { ...pane, view: { ...pane.view, camera } } : pane)) } } : {}) });
    this.renderSoon();
  }
  /** How a view draws: its own way when the screen is divided, the one of the workspace otherwise. */
  paneShading(index: number): Shading {
    const layout = this.layout();
    return layout.panes[index]?.shading || this.settings().shading;
  }
  setShading(index: number, shading: Shading): void {
    const layout = this.layout();
    // The workspace remembers it for new objects; the object keeps it for its views and its page.
    if (layout.split === "single") this.set({ shading });
    if (!this.layer()) return;
    this.keepLayout({ ...layout, panes: layout.panes.map((pane, at) => (at === index ? { ...pane, shading } : pane)) });
  }
  /** A view gets the name of what it shows: a side, a camera, or a free perspective. */
  renamePane(index: number, name: string): void {
    const now = this.layout();
    if (now.panes[index] && now.panes[index].name !== name) this.keepLayout({ ...now, panes: now.panes.map((pane, at) => (at === index ? { ...pane, name: name.slice(0, 60) } : pane)) });
  }
  setMain(index: number): void { const now = this.layout(); if (now.panes[index] && index !== now.main) this.keepLayout({ ...now, main: index }); }
  /**
   * What the page shows of a 3D object: one of its views, or one of its cameras. It changes the
   * page, so it is one step of the history (SC-0173).
   */
  showOnPage(id: string, choice: { pane: number } | { camera: string }): void {
    const layer = this.editor.document().layers.find((item) => item.id === id);
    const scene = layer?.scene3d;
    if (!layer || !scene || this.editor.isEffectivelyLocked(layer)) return;
    const layout = scene.layout ?? { split: "single" as const, panes: [{ name: "Perspective", view: scene.view }], main: 0 };
    const next = "pane" in choice
      ? (layout.panes[choice.pane] ? { ...scene, view: { ...layout.panes[choice.pane].view, camera: null }, ...(scene.layout ? { layout: { ...layout, main: choice.pane } } : {}) } : null)
      : scene.nodes.some((node) => node.id === choice.camera && node.camera) ? { ...scene, view: { ...scene.view, camera: choice.camera } } : null;
    if (next && this.editor.changeScene(id, next)) void this.render(id);
  }

  /**
   * The gizmo of the page turns the point of view of a 3D object (SC-0172): the picture follows
   * the drag roughly, and its end is one step of the history, drawn again in full.
   */
  private turning?: { id: string; before: StudioDocument };
  private quick = false;
  private again = false;
  turnView(id: string, view: View3D, done: boolean): void {
    const layer = this.editor.document().layers.find((item) => item.id === id);
    if (!layer?.scene3d || this.editor.isEffectivelyLocked(layer)) return;
    if (this.turning?.id !== id) this.turning = { id, before: this.editor.document() };
    // The main view of the workspace turns with the page, unless the page looks through a camera.
    const layout = layer.scene3d.layout, main = layout && !view.camera ? { ...layout, panes: layout.panes.map((pane, index) => (index === layout.main ? { ...pane, view } : pane)) } : layout;
    const scene = { ...layer.scene3d, view, ...(main ? { layout: main } : {}) };
    if (!done) {
      if (this.camera) {
        const scale = Math.min(1, 1600 / Math.max(layer.width, layer.height));
        this.editor.liveScene = { id, canvas: this.camera.live(scene, layer.width * scale, layer.height * scale, pageInk({ ...layer, scene3d: scene }, scale)) };
      } else this.renderQuick(id);
      // The page draws again on its next frame, with the canvas just drawn.
      this.editor.refreshScene(id, scene);
      return;
    }
    const before = this.turning.before;
    this.turning = undefined;
    this.again = false;
    const settled = this.editor.settleScene(id, scene, before);
    // The live canvas stays until the finished picture is on the page, so nothing blinks.
    void (settled ? this.render(id) : Promise.resolve()).finally(() => { if (!this.turning) this.editor.liveScene = undefined; });
  }
  private renderQuick(id: string): void {
    if (this.quick) { this.again = true; return; }
    this.quick = true;
    // Each picture is drawn just before a frame of the screen, never more often than it shows them.
    void new Promise((frame) => requestAnimationFrame(frame)).then(() => this.render(id, 1, true)).finally(() => {
      this.quick = false;
      if (this.again && this.turning) { this.again = false; this.renderQuick(id); }
    });
  }

  // ---- Parts and booleans (SC-0175) --------------------------------------------------------------
  private kernel?: CadKernel;
  /** What the solid kernel could not build in each part, by piece, from its last build. */
  readonly partErrors = signal<Readonly<Record<string, readonly FeatureError[]>>>({});
  private async solid(): Promise<CadKernel> {
    this.kernel ??= new (await import("../../../../packages/cad-kernel/src/client")).CadKernel();
    return this.kernel;
  }
  /**
   * Builds parts and keeps them as one step: each part is evaluated by the kernel and its result
   * stored as the mesh of the scene, so the part draws and exports without the kernel. When one of
   * the features `needed` cannot be built nothing changes: the piece it came from would be lost.
   */
  private async buildParts(scene: Scene3D, parts: readonly { id: string; part: Part3D }[], extraMeshes: readonly Mesh3D[], pick?: readonly string[], needed: readonly string[] = []): Promise<boolean> {
    this.busy.set("Building the part…");
    try {
      const kernel = await this.solid(), meshes = [...scene.meshes, ...extraMeshes], bodies = Object.fromEntries(meshes.map((mesh) => [mesh.id, mesh]));
      let next: Scene3D = { ...scene, meshes };
      const errors = { ...this.partErrors() };
      for (const { id, part } of parts) {
        const built = await kernel.buildPart(part.features, bodies);
        const lost = built.errors.find((error) => needed.includes(error.feature));
        if (lost) { this.message.set(withName(NOT_COMBINED[lost.code] ?? NOT_USED, part.features.find((feature) => feature.id === lost.feature)?.name ?? "")); return false; }
        errors[id] = built.errors;
        if (!packedLength(built.indices)) { this.partErrors.set(errors); this.message.set("The part has no volume left: change or undo the last step."); return false; }
        const mesh: Mesh3D = { id: newId(), positions: built.positions, normals: built.normals, indices: built.indices, ...(packedLength(built.lines) ? { lines: built.lines } : {}) };
        next = { ...next, meshes: [...next.meshes, mesh], nodes: next.nodes.map((node) => (node.id === id ? { ...node, shape: { ...part, mesh: mesh.id } } : node)) };
      }
      this.partErrors.set(errors);
      const done = this.commit(pruneScene(next), pick);
      // A step the kernel could not build is said at once, not only marked in the list.
      const failed = parts.flatMap(({ id, part }) => (errors[id] ?? []).filter((error) => error.feature === part.features.at(-1)?.id));
      if (done && failed.length) this.message.set(FAILED_STEP[failed[0].code] ?? "The solid kernel could not do this step: try a smaller size, or leave it out.");
      return done;
    } catch (error) {
      this.message.set(error instanceof Error && /policy|wasm|WebAssembly/i.test(error.message) ? "The solid kernel cannot start in this browser or on this server." : "The solid kernel could not build the part.");
      return false;
    } finally { this.busy.set(""); }
  }
  /**
   * Builds the features of a part outside any scene, for a 3D object the model answered with
   * (SC-0174): its mesh and the features the kernel could not build, or null when nothing is left.
   */
  async partMesh(features: Feature3D[]): Promise<BuiltPart | null> {
    const built = await (await this.solid()).buildPart(features, {});
    if (!packedLength(built.indices)) return null;
    return { mesh: { positions: built.positions, normals: built.normals, indices: built.indices, ...(packedLength(built.lines) ? { lines: built.lines } : {}) },
      failed: [...new Set(built.errors.map((error) => error.feature))] };
  }
  /** A scene, or a part of it, seen from its sides, for the model that corrects it (SC-0197). */
  async sheet(scene: Scene3D, shots?: readonly { low: Vec3; high: Vec3; from?: Vec3; flat?: boolean; station?: Station }[], view?: { from: Vec3; station?: Station }): Promise<string> { const { shotsAround, viewSheet } = await import("../../../../packages/renderer-3d/src/view-sheet"); return viewSheet(scene, shots?.flatMap((shot) => (shot.from ? [{ ...shot, from: shot.from }] : shotsAround(shot.low, shot.high))), view); }
  /** Meshes of the pieces the kernel can neither build exactly nor finds stored, made by Three.js. */
  private async meshesFor(scene: Scene3D, ids: readonly string[]): Promise<{ meshes: Mesh3D[]; meshOf: (id: string) => string }> {
    const { buildShape, storedMesh } = await import("../../../../packages/renderer-3d/src/geometry"), { mergeVertices } = await import("three/addons/utils/BufferGeometryUtils.js");
    const made = new Map<string, Mesh3D>();
    for (const id of ids) {
      const node = nodeOf(scene, id)!;
      if (!node.shape || bodyShape(node.shape) !== "mesh") continue;
      const raw = buildShape(node.shape, scene.meshes);
      for (const name of Object.keys(raw.attributes)) if (name !== "position") raw.deleteAttribute(name);
      raw.computeBoundingSphere();
      made.set(id, storedMesh(newId(), mergeVertices(raw, raw.boundingSphere!.radius * 1e-6)));
    }
    return { meshes: [...made.values()], meshOf: (id) => made.get(id)!.id };
  }
  // ---- Free-form deformation (SC-0186) ---------------------------------------------------------
  /** The piece whose box of points is being edited, and the points chosen in it. */
  readonly latticeId = signal<string | null>(null);
  private readonly latticePoints = signal<readonly number[]>([]);
  readonly latticeNode = computed(() => { const id = this.latticeId(), node = id ? nodeOf(this.scene(), id) : undefined; return node?.deform ? node : undefined; });
  readonly latticeChosen = computed(() => { const node = this.latticeNode(); if (!node?.deform) return []; const total = node.deform.points.length / 3; return this.latticePoints().filter((i) => i < total); });
  private setDeform(id: string, deform: Lattice3D | undefined, done = true): boolean {
    const scene = this.layer()?.scene3d;
    if (!scene) return false;
    const next = { ...scene, nodes: scene.nodes.map((node) => { if (node.id !== id) return node; const { deform: _old, ...rest } = node; return deform ? { ...rest, deform } : rest; }) };
    if (!done) { this.draft.set(next); return true; }
    return this.commit(next);
  }
  /** A box of points around the chosen piece, at rest, ready for its points to be moved. */
  async addLattice(kind: LatticeKind): Promise<void> {
    const node = this.active();
    if (!node?.shape) { this.message.set("Choose a piece with a shape to deform."); return; }
    const { buildShape } = await import("../../../../packages/renderer-3d/src/geometry");
    const geometry = buildShape(node.shape, this.scene().meshes);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    geometry.dispose();
    if (box.isEmpty()) { this.message.set("This piece has no size to deform."); return; }
    if (this.setDeform(node.id, newLattice(kind, box.min.toArray(), box.max.toArray(), kind === "box" ? node.deform?.count : undefined))) this.editLattice(node.id);
  }
  // ---- Modifiers (SC-0193) ---------------------------------------------------------------------
  /** Changes the list of modifiers of a piece, in one step of the history. */
  changeModifiers(id: string, update: (list: readonly Modifier3D[]) => readonly Modifier3D[]): boolean {
    const scene = this.layer()?.scene3d, node = scene && nodeOf(scene, id);
    if (!scene || !node?.modifiers || node.locked) return false;
    const list = update(node.modifiers), { modifiers: _old, ...rest } = node;
    return this.commit({ ...scene, nodes: scene.nodes.map((item) => (item.id === id ? (list.length ? { ...rest, modifiers: [...list] } : rest) : item)) });
  }
  /** A modifier and those before it, with the deformation they act on, become the mesh of the piece; those after it stay. */
  async applyModifier(id: string, modifier: string): Promise<boolean> {
    const scene = this.layer()?.scene3d, node = scene && nodeOf(scene, id), at = node?.modifiers?.findIndex((item) => item.id === modifier) ?? -1;
    if (!scene || !node?.shape || node.locked || at < 0) return false;
    const { shapePolygons } = await import("../../../../packages/renderer-3d/src/geometry");
    if (this.layer()?.scene3d !== scene) return false;
    const { mesh, why } = shapePolygons(node, scene.meshes, acting(node.modifiers!.slice(0, at + 1).map((item, i) => (i === at ? { ...item, on: true } : item)), false));
    if (why) { this.message.set(why); return false; }
    const stored = packPolyMesh(newId(), mesh), next: Node3D = { ...node, shape: { type: "mesh", mesh: stored.id }, modifiers: node.modifiers!.slice(at + 1) };
    delete next.deform;
    if (!next.modifiers!.length) delete next.modifiers;
    if (this.latticeId() === id) this.editLattice(null);
    return this.commit(pruneScene({ ...scene, meshes: [...scene.meshes, stored], nodes: scene.nodes.map((item) => (item.id === id ? next : item)) }));
  }
  editLattice(id: string | null): void { this.latticeId.set(id); this.latticePoints.set([]); }
  pickLattice(points: readonly number[], mode: PickMode): void { this.latticePoints.set(combine(this.latticeChosen(), points, mode)); }
  /** The chosen points where a drag of the handles leaves them; the change is one step when it ends. */
  moveLattice(id: string, points: number[], done: boolean): void {
    const node = nodeOf(this.layer()?.scene3d ?? NOTHING, id);
    if (node?.deform) this.setDeform(id, { ...node.deform, points }, done);
  }
  changeLattice(id: string, update: (lattice: Lattice3D) => Lattice3D): void {
    const node = nodeOf(this.scene(), id);
    if (node?.deform) { this.setDeform(id, update(node.deform)); this.latticePoints.set([]); }
  }
  removeLattice(id: string): void { if (this.setDeform(id, undefined) && this.latticeId() === id) this.editLattice(null); }
  /** The bent shape becomes the shape of the piece, a mesh; a part leaves its features behind. */
  async applyLattice(id: string): Promise<void> {
    const scene = this.layer()?.scene3d, node = scene && nodeOf(scene, id);
    if (!scene || !node?.shape || !node.deform) return;
    const { shapeGeometry, storedMesh } = await import("../../../../packages/renderer-3d/src/geometry");
    const geometry = shapeGeometry({ shape: node.shape, deform: { ...node.deform, on: true } }, scene.meshes), mesh = storedMesh(newId(), geometry);
    geometry.dispose();
    const { deform: _old, ...rest } = node;
    if (this.commit(pruneScene({ ...scene, meshes: [...scene.meshes, mesh], nodes: scene.nodes.map((item) => (item.id === id ? { ...rest, shape: { type: "mesh", mesh: mesh.id } } : item)) }))) this.editLattice(null);
  }
  /** What can be done with the chosen pieces, for the menu of a right press and Object in the menu bar (SC-0187). */
  readonly menu = computed(() => modelingMenu({ scene: this.scene(), chosen: this.selection(), lattice: this.latticeId(), editing: this.editId(), busy: !!this.busy() }));
  /**
   * Pieces as plain meshes, as they are seen: sizes, features and deformations are given up in
   * one step of the history. A deformation turned off is left out, since it is not seen.
   */
  async convertToMesh(ids: readonly string[] = this.selection()): Promise<boolean> {
    const scene = this.layer()?.scene3d, wanted = scene?.nodes.filter((node) => ids.includes(node.id) && canBecomeMesh(node)) ?? [];
    if (!scene || !wanted.length) { this.message.set("Choose a piece that is not a mesh yet."); return false; }
    const { shapeGeometry, shapePolygons, storedMesh } = await import("../../../../packages/renderer-3d/src/geometry");
    const made: Mesh3D[] = [], shapes = new Map<string, Shape3D>();
    for (const node of wanted) {
      const shape = node.shape!;
      const changed = acting(node.modifiers, false);
      if (changed.length) { const mesh = packPolyMesh(newId(), shapePolygons(node, scene.meshes, changed).mesh); made.push(mesh); shapes.set(node.id, { type: "mesh", mesh: mesh.id }); continue; }
      // The result of a part is a mesh already: it stays as it is, with the lines of its edges.
      if (shape.type === "part" && !node.deform?.on) { shapes.set(node.id, { type: "mesh", mesh: shape.mesh }); continue; }
      if (shape.type === "mesh" && !node.deform?.on) { shapes.set(node.id, shape); continue; }
      const geometry = shapeGeometry(node, scene.meshes), mesh = storedMesh(newId(), geometry);
      geometry.dispose();
      made.push(mesh);
      shapes.set(node.id, { type: "mesh", mesh: mesh.id });
    }
    // Something may have changed while the geometry code was loading: the change goes on what is there now.
    if (this.layer()?.scene3d !== scene) return false;
    const next = pruneScene({ ...scene, meshes: [...scene.meshes, ...made], nodes: scene.nodes.map((node) => {
      const shape = shapes.get(node.id);
      if (!shape) return node;
      const { deform: _old, modifiers: _list, ...rest } = node;
      return { ...rest, shape };
    }) });
    if (!this.commit(next)) return false;
    if (shapes.has(this.latticeId() ?? "")) this.editLattice(null);
    return true;
  }
  /** Every piece of a 3D object of the page as a mesh, without opening its workspace. */
  async convertObject(id: string): Promise<boolean> {
    this.open(id);
    return this.convertToMesh(this.scene().nodes.map((node) => node.id));
  }
  /** Union, subtract or intersect: the first chosen piece stays and the others act on it and are used up. */
  async combine(how: Combine): Promise<void> {
    const scene = this.layer()?.scene3d, ids = this.selection();
    const problem = scene ? combineProblem(scene, ids) : { text: "Choose two pieces or more: the first one stays and the others act on it." };
    if (problem) { this.message.set(problem.name === undefined ? problem.text : withName(problem.text, problem.name)); return; }
    // The solid kernel builds shapes unbent: a deformation is applied first, or it would be lost.
    if (ids.some((id) => nodeOf(scene!, id)?.deform?.on)) { this.message.set("Apply or turn off the free-form deformation of the pieces first."); return; }
    if (ids.some((id) => acting(nodeOf(scene!, id)?.modifiers, false).length)) { this.message.set("Apply or turn off the modifiers of the pieces first."); return; }
    const { meshes, meshOf } = await this.meshesFor(scene!, ids), settled = settleScale(scene!, ids[0], newId, meshOf), part = combinedPart(settled, ids, how, newId, meshOf, "pending");
    if (!part) { this.message.set("A piece placed with no size cannot be combined."); return; }
    const [target] = ids, own = new Set(partFeatures(nodeOf(scene!, target)).map((feature) => feature.id));
    // Each tool is needed, and so is the shape of the target itself when it was not a part yet.
    await this.buildParts(withoutTools(settled, ids) ?? withoutTools(scene!, ids)!, [{ id: target, part }], meshes, [target], part.features.flatMap((feature) => (own.has(feature.id) ? [] : [feature.id])));
  }
  /** Rounds or bevels every edge of the chosen piece, which becomes a part if it was not one. */
  async edges(type: "fillet" | "chamfer", size: number, edges: EdgeQuery = { kind: "all" }): Promise<void> {
    const scene = this.layer()?.scene3d, node = this.active();
    if (!scene || !node?.shape) { this.message.set("Choose a solid piece first."); return; }
    const { meshes, meshOf } = await this.meshesFor(scene, [node.id]), settled = settleScale(scene, node.id, newId, meshOf), kept = nodeOf(settled, node.id)!, part = asPart(kept, newId, meshOf, "pending");
    if (!part) { this.message.set("A plane or an open cylinder has no inside: it cannot be combined."); return; }
    if (settled !== scene && edges.kind === "picked") edges = { kind: "picked", points: stretchedPoints(edges.points, node.scale) };
    const feature: Feature3D = type === "fillet"
      ? { id: newId(), name: freeName(part.features, "Fillet"), suppressed: false, type: "fillet", edges, radius: size }
      : { id: newId(), name: freeName(part.features, "Chamfer"), suppressed: false, type: "chamfer", edges, distance: size };
    const features = [...part.features, feature];
    await this.buildParts(settled, [{ id: node.id, part: { ...part, features, rollback: features.length } }], meshes, [node.id], node.shape.type === "part" ? [] : part.features.map((item) => item.id));
  }
  /** Adds a feature to a piece, which becomes a part if it was not one, and builds it (a sketch extruded or revolved, for one). */
  async addFeature(id: string, feature: Feature3D): Promise<boolean> {
    const scene = this.layer()?.scene3d, node = nodeOf(scene ?? emptyScene(), id);
    if (!scene || !node?.shape) { this.message.set("Choose a solid piece first."); return false; }
    const { meshes, meshOf } = await this.meshesFor(scene, [id]);
    // A thread, a round or a wall has one size all around, so a piece stretched unevenly is settled first; what else is drawn on it keeps its look.
    const even = feature.type === "thread" || feature.type === "shell" || ((feature.type === "fillet" || feature.type === "chamfer") && feature.edges.kind !== "feature"), settled = even ? settleScale(scene, id, newId, meshOf) : scene;
    const part = asPart(nodeOf(settled, id)!, newId, meshOf, "pending");
    if (!part) { this.message.set("A plane or an open cylinder has no inside: it cannot be combined."); return false; }
    if (settled !== scene) {
      if (feature.type === "shell") feature = { ...feature, faces: { points: stretchedPoints(feature.faces.points, node.scale) } };
      else if ("edges" in feature && feature.edges.kind === "picked") feature = { ...feature, edges: { ...feature.edges, points: stretchedPoints(feature.edges.points, node.scale) } } as Feature3D;
    }
    const named = { ...feature, name: freeName(part.features, feature.name) }, features = [...part.features, named];
    return this.buildParts(settled, [{ id, part: { ...part, features, rollback: features.length } }], meshes, [id], node.shape.type === "part" ? [] : part.features.map((item) => item.id));
  }
  /** A new part made of features alone, such as a gear, standing on the floor and chosen. */
  async addPart(name: string, features: Feature3D[], position: Vec3 = [0, 0, 0]): Promise<boolean> {
    const scene = this.layer()?.scene3d ?? emptyScene(), id = newId(), first = !scene.materials.length;
    const material = first ? newMaterial(newId(), "Material") : scene.materials.find((item) => item.id === this.material()?.id) ?? scene.materials[0];
    const part: Part3D = { type: "part", features, rollback: features.length, mesh: "pending" };
    const node = newNode(id, freeName(scene.nodes, name), { shape: part, material: material.id, position });
    return this.buildParts({ ...scene, materials: first ? [...scene.materials, material] : scene.materials, nodes: [...scene.nodes, node] }, [{ id, part }], [], [id]);
  }
  /** The chosen part, or the only one, as a STEP file in millimetres for other CAD programs. */
  async exportStep(): Promise<void> {
    const scene = this.scene(), parts = scene.nodes.filter((node) => node.shape?.type === "part"), node = parts.find((item) => this.selection().includes(item.id)) ?? (parts.length === 1 ? parts[0] : undefined);
    if (!node || node.shape?.type !== "part") { this.message.set("Choose a part to export as STEP."); return; }
    this.busy.set("Writing the 3D file…");
    try {
      const kernel = await this.solid(), bodies = Object.fromEntries(scene.meshes.map((mesh) => [mesh.id, mesh]));
      const data = await kernel.exportStep(node.shape.features.slice(0, node.shape.rollback), bodies);
      this.editor.download(new Blob([data], { type: "model/step" }), `${node.name}.step`);
    } catch { this.message.set("The 3D file cannot be written."); } finally { this.busy.set(""); }
  }
  /** Changes the features of a part, as its list in the properties does, and builds it again. */
  async editPart(id: string, features: readonly Feature3D[], rollback = features.length): Promise<void> {
    const scene = this.layer()?.scene3d, node = nodeOf(scene ?? emptyScene(), id);
    if (!scene || node?.shape?.type !== "part" || !features.length) return;
    await this.buildParts(scene, [{ id, part: { ...node.shape, features: [...features], rollback: Math.min(rollback, features.length) } }], []);
  }

  // ---- Materials and textures -----------------------------------------------------------------
  /** The last material taken from the collection, while nothing else has changed it: trying another takes its place. */
  private tried: Material3D | null = null;
  /** Puts a material of the collection on the chosen pieces, its pattern fitted to the largest of them. */
  async addMaterial(ready: ReadyMaterial): Promise<void> {
    const scene = this.scene(), ids = new Set(this.selection()), nodes = scene.nodes.filter((node) => ids.has(node.id) && node.shape && !node.locked);
    if (!nodes.length) { this.message.set("Choose a piece to give it a material."); return; }
    let size = 0;
    if (ready.graph) {
      const { nodeGeometry } = await import("../../../../packages/renderer-3d/src/geometry");
      if (this.scene() !== scene) return;
      for (const node of nodes) { const geometry = nodeGeometry(node, scene.meshes); geometry.computeBoundingBox(); const { min, max } = geometry.boundingBox!; size = Math.max(size, max.x - min.x, max.y - min.y, max.z - min.z); geometry.dispose(); }
    }
    const made = newMaterial(newId(), freeName(scene.materials.filter((item) => item !== this.tried), ready.name), { ...ready.look, ...(ready.graph ? { graph: size > 0 && Number.isFinite(size) ? fitGraph(ready.graph, size) : ready.graph } : {}) });
    const next = scene.nodes.map((node) => (nodes.includes(node) ? { ...node, material: made.id } : node)), old = this.tried, spare = old && scene.materials.includes(old) && !next.some((node) => node.material === old.id);
    if (this.commit(pruneScene({ ...scene, materials: [...(spare ? scene.materials.filter((item) => item !== old) : scene.materials), made], nodes: next }))) this.tried = made;
  }
  /** A value a material offers by name; while a slider moves it is only shown. */
  setMaterialControl(id: string, control: MaterialControl, value: number | string, moving = false): void {
    const scene = this.layer()?.scene3d, material = scene?.materials.find((item) => item.id === id);
    if (!scene || !material?.graph) return;
    const graph = setControl(material.graph, control, value), next = { ...scene, materials: scene.materials.map((item) => (item === material ? { ...item, graph } : item)) };
    if (!validGraph(graph)) return;
    if (moving) this.preview(next); else { this.preview(null); this.commit(next); }
  }
  private swatches?: Promise<import("../../../../packages/renderer-3d/src/swatch").Swatches>;
  /** A small picture of a material on a ball. */
  async swatch(material: Material3D, name = ""): Promise<string> {
    const swatches = await (this.swatches ??= import("../../../../packages/renderer-3d/src/swatch").then(({ Swatches }) => new Swatches()));
    return swatches.picture(material, this.scene().textures, name);
  }
  useMaterial(id: string): void {
    const ids = new Set(this.selection());
    if (ids.size) this.change((scene) => ({ ...scene, nodes: scene.nodes.map((node) => (ids.has(node.id) && node.shape ? { ...node, material: id } : node)) }));
  }
  patchMaterial(id: string, patch: Partial<Material3D>): void { this.change((scene) => pruneScene({ ...scene, materials: scene.materials.map((material) => (material.id === id ? { ...material, ...patch } : material)) })); }
  removeMaterial(id: string): void {
    this.change((scene) => pruneScene({ ...scene, materials: scene.materials.filter((material) => material.id !== id), nodes: scene.nodes.map((node) => { if (node.material !== id) return node; const { material: _gone, ...rest } = node; return rest; }) }));
  }
  setMap(material: string, slot: MapSlot, source: string | null, name = "Texture"): void {
    this.change((scene) => {
      const id = newId();
      const maps = (item: Material3D) => { const { [slot]: _old, ...rest } = item.maps; return source ? { ...rest, [slot]: id } : rest; };
      return pruneScene({ ...scene, textures: source ? [...scene.textures, { id, name: name.slice(0, 150), source }] : scene.textures,
        // White under a picture leaves its colours as they are.
        materials: scene.materials.map((item) => (item.id === material ? { ...item, maps: maps(item), ...(source && slot === "color" && !item.maps.color ? { color: "#ffffff" } : {}), ...(source && slot === "displacement" && !item.displacementScale ? { displacementScale: 0.05 } : {}) } : item)) });
    });
  }
  /** A panorama, two units wide for one high, that lights the scene from all around (SC-0183); one step. */
  async setPanorama(file: File): Promise<void> {
    try {
      const source = await pictureFile(file), id = newId();
      this.change((scene) => pruneScene({ ...scene, textures: [...scene.textures, { id, name: file.name.slice(0, 150), source }], world: { ...scene.world, environment: "picture", picture: id } }));
    } catch (error) { this.message.set(error instanceof Error ? error.message : "The picture cannot be read."); }
  }
  /** The light around chosen; a panorama with no picture yet waits for one. */
  setEnvironment(kind: World3D["environment"]): boolean {
    if (kind === "picture" && !this.scene().world.picture) return false;
    this.patchWorld({ environment: kind });
    return true;
  }
  async setMapFromFile(material: string, slot: MapSlot, file: File): Promise<void> {
    try { this.setMap(material, slot, await pictureFile(file), file.name); } catch (error) { this.message.set(error instanceof Error ? error.message : "The picture cannot be read."); }
  }
  /** Artwork of the page as a texture. */
  async setMapFromPage(material: string, slot: MapSlot, layers: readonly string[]): Promise<void> {
    const image = layers.length ? await this.editor.rasterizePng(DEFAULT_RASTER_OPTIONS, [...layers]) : null;
    if (image) this.setMap(material, slot, image.source, this.editor.document().layers.find((layer) => layer.id === layers[0])?.name);
    else this.message.set(this.editor.status());
  }

  // ---- From the drawings of the page -----------------------------------------------------------
  /** What may be used from the page: anything visible that is not a 3D object itself. */
  readonly drawings = computed(() => this.editor.document().layers.filter((layer) => !layer.scene3d && !layer.guide && !layer.dimension && this.editor.isShown(layer)).reverse());
  fromDrawing(kind: "extrude" | "lathe" | "sweep", ids: readonly string[], axis: TurnAxis = "left"): boolean {
    const layers = this.editor.document().layers.filter((layer) => ids.includes(layer.id)), place = drawingScale(layers);
    const shape = place && this.drawn(kind, layers, place, axis);
    if (!shape) { this.message.set(kind === "extrude" ? "Choose closed shapes; turn text into outlines first." : "Choose a path or a shape; turn text into outlines first."); return false; }
    const paint = layers.find((layer) => /^#[0-9a-f]{6}/i.test(layer.fill))?.fill.slice(0, 7), scene = this.layer()?.scene3d ?? emptyScene();
    const material = newMaterial(newId(), freeName(scene.materials, layers[0].name.slice(0, 140)), { ...(paint ? { color: paint } : {}), doubleSided: kind === "lathe" });
    const id = newId();
    return this.commit({ ...scene, materials: [...scene.materials, material], nodes: [...scene.nodes, newNode(id, freeName(scene.nodes, layers[0].name.slice(0, 140)), { shape, material: material.id, position: [0, 0.5, 0] })] }, [id]);
  }
  private drawn(kind: "extrude" | "lathe" | "sweep", layers: readonly Layer[], place: DrawingScale, axis: TurnAxis): Shape3D | null {
    if (kind === "extrude") { const outlines = drawingOutlines(layers, place); return outlines.length ? { type: "extrude", outlines, depth: 0.2, bevel: 0, bevelSegments: 0 } : null; }
    if (kind === "lathe") { const profile = drawingProfile(layers, place, axis); return profile ? { type: "lathe", profile, segments: 64, angle: 360 } : null; }
    const path = drawingPath(layers, place);
    return path ? { type: "sweep", path: path.path, radius: 0.04, section: [], segments: Math.min(1000, path.path.length), sides: 16, closed: path.closed } : null;
  }

  /**
   * Artwork of the page, drawings or pictures, placed in the scene as a picture on an upright
   * plane, its longest side one metre: the colours as its texture and, where the artwork lets the
   * page show through, the same in 3D through an opacity map. One step of the history.
   */
  async pictureFromPage(ids: readonly string[]): Promise<boolean> {
    if (!ids.length) { this.message.set("Choose a 3D object or a drawing first."); return false; }
    this.busy.set("Placing the picture…");
    try {
      const image = await this.editor.rasterizePng({ ...DEFAULT_RASTER_OPTIONS, ppi: 150 }, [...ids]);
      if (!image) { this.message.set(this.editor.status()); return false; }
      const { colour, alpha, width, height } = await splitAlpha(image.source);
      const scene = this.layer()?.scene3d ?? emptyScene(), name = (this.editor.document().layers.find((layer) => layer.id === ids[0])?.name ?? "Picture").slice(0, 140);
      const long = Math.max(width, height), w = width / long, h = height / long, colourId = newId(), alphaId = newId(), materialId = newId(), id = newId();
      const textures = [...scene.textures, { id: colourId, name, source: colour }, ...(alpha ? [{ id: alphaId, name: name + " · opacity", source: alpha }] : [])];
      const material = newMaterial(materialId, freeName(scene.materials, name), { color: "#ffffff", roughness: 0.85, doubleSided: true, unlit: true, maps: { color: colourId, ...(alpha ? { opacity: alphaId } : {}) } });
      const node = newNode(id, freeName(scene.nodes, name), { shape: { type: "plane", width: w, height: h, segments: 1 }, material: materialId, position: [0, h / 2, 0] });
      return this.commit({ ...scene, textures, materials: [...scene.materials, material], nodes: [...scene.nodes, node] }, [id]);
    } catch { this.message.set("The picture cannot be read."); return false; } finally { this.busy.set(""); }
  }

  /**
   * Picture files or bitmaps of the clipboard, each on a plane that looks at the view: upright, or
   * lying on the ground when it is seen from above. One step of the history.
   */
  async placePictures(files: readonly File[], place: PicturePlace, pick = true): Promise<boolean> {
    this.busy.set("Placing the picture…");
    try {
      const read = await Promise.all(files.map(async (file) => ({ name: pictureName(file), ...(await splitAlpha((await readPicture(file)).toDataURL("image/png"))) })));
      const scene = this.layer()?.scene3d ?? emptyScene(), textures = [...scene.textures], materials = [...scene.materials], nodes = [...scene.nodes], made: string[] = [];
      let along = 0;
      for (const { name, colour, alpha, width, height } of read) {
        const long = Math.max(width, height), w = (width / long) * place.size, h = (height / long) * place.size, colourId = newId(), alphaId = newId(), materialId = newId(), id = newId();
        textures.push({ id: colourId, name, source: colour }, ...(alpha ? [{ id: alphaId, name: name + " · opacity", source: alpha }] : []));
        materials.push(newMaterial(materialId, freeName(materials, name), { color: "#ffffff", roughness: 0.85, doubleSided: true, unlit: true, maps: { color: colourId, ...(alpha ? { opacity: alphaId } : {}) } }));
        // On the ground a picture stands on its lower side; elsewhere its middle is at the place.
        const shift = made.length ? along + w / 2 : 0, up = place.stands ? h / 2 : 0;
        along = (made.length ? along + w : w / 2) + place.size / 10;
        nodes.push(newNode(id, freeName(nodes, name), { shape: { type: "plane", width: w, height: h, segments: 1 }, material: materialId, position: [place.point[0] + place.right[0] * shift, place.point[1] + place.right[1] * shift + up, place.point[2] + place.right[2] * shift], rotation: place.rotation }));
        made.push(id);
      }
      return made.length > 0 && this.commit({ ...scene, textures, materials, nodes }, pick ? made : undefined);
    } catch (error) { this.message.set(error instanceof Error ? error.message : "The picture cannot be read."); return false; } finally { this.busy.set(""); }
  }

  // ---- Files -----------------------------------------------------------------------------------
  async importFile(file: File): Promise<void> {
    if (/\.(step|stp)$/i.test(file.name)) return this.importStep(file);
    this.busy.set("Reading the 3D file…");
    try {
      const { importModel } = await import("../../../../packages/renderer-3d/src/exchange");
      const scene = this.layer()?.scene3d ?? emptyScene(), read = await importModel(file.name, await file.arrayBuffer(), newId, scene.nodes);
      this.commit({ ...scene, nodes: [...scene.nodes, ...read.nodes], materials: [...scene.materials, ...read.materials], textures: [...scene.textures, ...read.textures], meshes: [...scene.meshes, ...read.meshes] },
        read.nodes.filter((node) => !node.parent).map((node) => node.id));
    } catch (error) { this.message.set(error instanceof Error ? error.message : "The 3D file cannot be read."); } finally { this.busy.set(""); }
  }
  /**
   * A STEP file read by the solid kernel (SC-0180): its solids become one piece with the drawn
   * edges of the file, in metres. It is a mesh, not a part: its history stays in the program
   * that wrote it.
   */
  private async importStep(file: File): Promise<void> {
    const { MAX_STEP } = await import("../../../../packages/cad-kernel/src/protocol");
    if (file.size > MAX_STEP) { this.message.set("Choose a 3D file under 100 MB."); return; }
    this.busy.set("Reading the 3D file…");
    try {
      const read = await (await this.solid()).readStep(await file.arrayBuffer());
      const meshId = newId(), mesh: Mesh3D = { id: meshId, positions: read.positions, normals: read.normals, indices: read.indices, ...(read.lines ? { lines: read.lines } : {}) };
      if (!validMesh(mesh)) throw new Error("The 3D file cannot be read.");
      // The mesh and its piece go in as one step, so one undo takes the file away.
      const scene = this.layer()?.scene3d ?? emptyScene(), first = !scene.materials.length, material = first ? newMaterial(newId(), "Material") : scene.materials[0];
      const id = newId(), node = newNode(id, freeName(scene.nodes, file.name.replace(/\.(step|stp)$/i, "").slice(0, 140) || "STEP"), { shape: { type: "mesh", mesh: meshId }, material: material.id });
      if (!this.commit({ ...scene, materials: first ? [...scene.materials, material] : scene.materials, meshes: [...scene.meshes, mesh], nodes: sortNodes([...scene.nodes, node]) }, [id])) throw new Error("The 3D file cannot be read.");
    } catch (error) {
      this.message.set(error instanceof Error && /^(The 3D file|Choose)/.test(error.message) ? error.message : "The STEP file cannot be read.");
    } finally { this.busy.set(""); }
  }
  async exportFile(format: ExportFormat, onlyChosen: boolean): Promise<void> {
    this.busy.set("Writing the 3D file…");
    try {
      const { EXPORTS, exportScene } = await import("../../../../packages/renderer-3d/src/exchange"), name = this.layer()?.name ?? "model";
      const blob = await exportScene(this.scene(), format, { name, ...(onlyChosen && this.selection().length ? { ids: [...withDescendants(this.scene(), this.selection())] } : {}) });
      this.editor.download(blob, `${name}.${EXPORTS.find((item) => item.id === format)!.extension}`);
      const used = new Set(this.scene().nodes.map((node) => node.material));
      if (this.scene().materials.some((material) => material.graph && used.has(material.id))) this.message.set("The file is written. Patterns of materials do not go into files yet: each leaves its middle colour.");
    } catch (error) { this.message.set(error instanceof Error ? error.message : "The 3D file cannot be written."); } finally { this.busy.set(""); }
  }

  // ---- The picture on the page -----------------------------------------------------------------
  private renderSoon(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; void this.render(); }, 350);
  }
  /** Draws the object again for the page, one picture at a time. */
  render(id = this.layerId(), detail: number = this.settings().detail, quick = false): Promise<void> {
    return (this.drawing = this.drawing.then(async () => {
      const layer = this.editor.document().layers.find((item) => item.id === id && item.scene3d);
      if (!layer?.scene3d) return;
      try {
        if (!this.camera) {
          this.camera = new (await import("../../../../packages/renderer-3d/src/stage")).SceneCamera();
          try { this.card.set(this.camera.card()); } catch { /* Some browsers do not say. */ }
        }
        const { scene3d: scene, width, height } = layer, scale = Math.min(detail, 2048 / Math.max(width, height));
        const source = await this.camera.picture(scene, width * scale, height * scale, quick, pageInk(layer, scale));
        this.editor.refreshScene(layer.id, scene, source);
      } catch { this.message.set("This browser cannot draw 3D: WebGL is off or not available."); }
    }));
  }
}

/** A picture file as a texture no larger than 2048 pixels. */
async function pictureFile(file: File): Promise<string> {
  const canvas = await readPicture(file);
  const small = canvas.toDataURL("image/webp", 0.92);
  return small.startsWith("data:image/webp") ? small : canvas.toDataURL("image/png");
}

/**
 * The colours of a picture, at most 2048 pixels, and, when some of it lets what is behind show
 * through, its opacity as a grey picture (white where it covers), which an opacity map reads.
 */
async function splitAlpha(source: string): Promise<{ colour: string; alpha: string | null; width: number; height: number }> {
  const picture = new Image();
  picture.src = source;
  await picture.decode();
  const scale = Math.min(1, 2048 / Math.max(picture.naturalWidth, picture.naturalHeight)), width = Math.max(1, Math.round(picture.naturalWidth * scale)), height = Math.max(1, Math.round(picture.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.drawImage(picture, 0, 0, width, height);
  const colour = canvas.toDataURL("image/png"), pixels = context.getImageData(0, 0, width, height);
  let seeThrough = false;
  for (let i = 3; i < pixels.data.length; i += 4) if (pixels.data[i] < 255) { seeThrough = true; break; }
  if (!seeThrough) return { colour, alpha: null, width, height };
  for (let i = 0; i < pixels.data.length; i += 4) { const a = pixels.data[i + 3]; pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = a; pixels.data[i + 3] = 255; }
  context.putImageData(pixels, 0, 0);
  return { colour, alpha: canvas.toDataURL("image/png"), width, height };
}
