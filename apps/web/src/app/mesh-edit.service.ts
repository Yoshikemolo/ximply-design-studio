import { Injectable, computed, effect, signal, untracked } from "@angular/core";
import { EditAction, EditChoice, EditKind, EditPull, NO_CHOICE, choiceOn, choose, chooseAll, chosenCount, chosenPoints, convertChoice, editMesh, pulled, settled, startPull } from "../../../../packages/domain/src/mesh-edit3d";
import { packPolyMesh, readPolygons } from "../../../../packages/domain/src/polymesh-store3d";
import { PolyError, PolyMesh, allEdges, edgeKey, fromTriangles, movePoints, separate } from "../../../../packages/domain/src/polymesh3d";
import { Mesh3D, Node3D, Scene3D, Shape3D, Vec3, freeName, nodeOf, pruneScene, removeNodes } from "../../../../packages/domain/src/scene3d";
import { Matrix4, unpackFloats, unpackIndices } from "../../../../packages/domain/src/space3d";
import type { PickMode } from "../../../../packages/domain/src/select3d";
import { DrawTarget, drawTo, faceAround } from "../../../../packages/domain/src/poly-draw3d";
import type { MeshEdit3D } from "../../../../packages/renderer-3d/src/edit-view";
import type { PenTarget } from "../../../../packages/renderer-3d/src/viewport";
import { ModelingService } from "./modeling.service";

export type EditTool = EditAction | "extrude" | "inset" | "separate";
/** The tools of Edit mode, in the order of the toolbar and the menu; the keys are those of Blender. */
export const EDIT_TOOLS: readonly { id: EditTool; label: string; icon: string; key?: string; section: string; destructive?: boolean }[] = [
  { id: "extrude", label: "Extrude", icon: "mesh-extrude", key: "E", section: "build" },
  { id: "inset", label: "Inset the faces", icon: "mesh-inset", key: "I", section: "build" },
  { id: "fill", label: "Fill with an edge or a face", icon: "mesh-fill", key: "F", section: "build" },
  { id: "connect", label: "Connect two points", icon: "mesh-connect", key: "J", section: "build" },
  { id: "subdivide", label: "Subdivide", icon: "mesh-subdivide", section: "build" },
  { id: "merge-centre", label: "Sew at the centre", icon: "mesh-sew", key: "M", section: "sew" },
  { id: "merge-first", label: "Sew at the first point", icon: "mesh-sew-first", section: "sew" },
  { id: "merge-last", label: "Sew at the last point", icon: "mesh-sew-last", section: "sew" },
  { id: "merge-near", label: "Sew nearby points", icon: "mesh-sew-near", section: "sew" },
  { id: "split", label: "Part the mesh at the points or edges", icon: "mesh-split", key: "V", section: "take" },
  { id: "separate", label: "Separate the faces", icon: "mesh-separate", key: "P", section: "take" },
  { id: "flip", label: "Turn the faces over", icon: "mesh-flip", section: "take" },
  { id: "outwards", label: "Make the faces look outwards", icon: "mesh-outwards", key: "Shift+N", section: "take" },
  { id: "dissolve", label: "Dissolve", icon: "mesh-dissolve", key: "Ctrl+X", section: "delete" },
  { id: "delete", label: "Delete", icon: "delete", key: "Delete / X", section: "delete", destructive: true },
];
/** What the key of a parametric shape says about it: undoing gives the same shape back as another object. */
const nameOf = (shape: Shape3D) => JSON.stringify(shape);

/** Edit mode of the 3D workspace (SC-0188): the mesh of one piece, what is chosen in it and its tools. */
@Injectable({ providedIn: "root" })
export class MeshEditService {
  readonly kind = signal<EditKind>("vertex");
  /** Chooses and shows what is behind too. */
  readonly xray = signal(false);
  /** How near points must be to be sewn together, in the units of the shape. */
  readonly nearness = signal(0.001);
  /** The piece whose colours or texture an edit would lose, until the person answers. */
  readonly asking = signal<string | null>(null);
  readonly pull = signal<EditPull | null>(null);
  private readonly chosen = signal<EditChoice>(NO_CHOICE);
  /** The faces of a shape with sizes, which becomes a mesh with its first change. */
  private readonly made = signal<{ name: string; mesh: PolyMesh } | null>(null);
  /** Meshes read already, by their name: a stored mesh never changes, a new one takes its place. */
  private readonly read = new Map<string, PolyMesh>();

  readonly node = computed<Node3D | null>(() => {
    const id = this.modeling.editId(), node = id && this.modeling.selection().at(-1) === id ? nodeOf(this.modeling.scene(), id) : undefined;
    return node?.shape && !node.deform ? node : null;
  });
  readonly mesh = computed<PolyMesh | null>(() => { const node = this.node(); return node ? this.meshOf(this.modeling.scene(), node.shape!) : null; });
  readonly editing = computed(() => !!this.mesh());
  readonly choice = computed<EditChoice>(() => { const mesh = this.mesh(); return mesh ? settled(mesh, this.chosen()) : NO_CHOICE; });
  readonly count = computed(() => chosenCount(this.choice()));
  readonly view = computed<MeshEdit3D | null>(() => {
    const node = this.node(), mesh = this.mesh(), pull = this.pull();
    return node && mesh ? { id: node.id, mesh, kind: this.kind(), choice: this.choice(), xray: this.xray() || this.onSurface(), pull: pull && { how: pull.how, along: pull.along } } : null;
  });

  /** Presses in the view draw lines point by point (SC-0191). */
  readonly drawing = signal(false);
  /** A line is a face from its third point on. */
  readonly drawFaces = signal(true);
  /** Every point is put on the surface of the pieces under the pointer: a retopology by hand (SC-0192). */
  readonly onSurface = signal(false);
  /** The points of the line being drawn, in order. Undo takes the last ones out of the mesh, and the line goes on from the one before. */
  private readonly trail = signal<readonly number[]>([]);
  private readonly penNormal = signal<Vec3 | null>(null);
  /** The mesh as the press that closed the line left it: once that is undone, the line goes on. */
  private readonly closedAs = signal<PolyMesh | null>(null);
  private readonly drawn = computed(() => {
    const mesh = this.mesh();
    return mesh && mesh !== this.closedAs() ? this.trail().filter((i) => i < mesh.points.length) : [];
  });
  /** The point the next one is joined to: the last one drawn, or the only one chosen. */
  private readonly penFrom = computed<number | null>(() => { const drawn = this.drawn(), { points } = this.choice(); return drawn.at(-1) ?? (points.length === 1 ? points[0] : null); });
  readonly lining = computed(() => this.drawing() && this.penFrom() !== null);
  readonly pen = computed(() => { if (!this.drawing()) return null; const from = this.penFrom(); return { from: from === null ? null : this.mesh()!.points[from], normal: this.penNormal(), onSurface: this.onSurface() }; });

  constructor(private readonly modeling: ModelingService) {
    // Undoing past the first change brings back a shape with sizes, whose faces are worked out again.
    effect(() => {
      const node = this.node();
      if (node && !this.mesh()) untracked(() => void this.load(node.shape!));
      // The piece went away, was bent or is not the chosen one any more.
      else if (!node && this.modeling.editId()) untracked(() => this.leave());
    });
  }

  // ---- Going in and out ---------------------------------------------------------------------------
  /** The active piece as points and faces, or a message that says why its mesh cannot be changed. */
  async meshToChange(): Promise<{ node: Node3D; mesh: PolyMesh; loses: boolean } | null> {
    const node = this.modeling.active(), scene = this.modeling.layer()?.scene3d, stop = (why: string) => { this.modeling.message.set(why); return null; };
    if (!node?.shape || !scene) return stop("Choose a piece with a shape to edit its mesh.");
    if (node.locked) return stop("Unlock the piece to edit its mesh.");
    if (node.deform) return stop("Apply or remove the free-form deformation to edit the mesh.");
    await this.load(node.shape);
    const now = this.modeling.layer()?.scene3d, mesh = this.modeling.active()?.id === node.id && now && this.meshOf(now, node.shape);
    return mesh ? { node, mesh, loses: this.loses(scene, node) } : null;
  }
  /** Starts to edit the active piece, or asks first when its colours or its texture would be lost. */
  async enter(sure = false): Promise<boolean> {
    const node = this.modeling.active(), scene = this.modeling.layer()?.scene3d;
    if (!node?.shape || !scene) { this.modeling.message.set("Choose a piece with a shape to edit its mesh."); return false; }
    if (node.locked) { this.modeling.message.set("Unlock the piece to edit its mesh."); return false; }
    if (node.deform) { this.modeling.message.set("Apply or remove the free-form deformation to edit the mesh."); return false; }
    if (!sure && this.loses(scene, node)) { this.asking.set(node.id); return false; }
    this.asking.set(null);
    await this.load(node.shape);
    if (this.modeling.active()?.id !== node.id) return false;
    this.chosen.set(NO_CHOICE);
    this.pull.set(null);
    this.modeling.editLattice(null);
    this.modeling.editId.set(node.id);
    this.modeling.message.set(node.shape.type === "mesh" ? "" : "The first change makes this shape a mesh: its sizes and steps are given up. Undo brings them back.");
    return true;
  }
  leave(): void {
    this.cancelPull();
    this.trail.set([]);
    this.penNormal.set(null);
    this.asking.set(null);
    this.modeling.editId.set(null);
    this.chosen.set(NO_CHOICE);
  }
  toggle(): void { this.drawing.set(false); if (this.modeling.editId() && this.node()) this.leave(); else void this.enter(); }
  /** The model of points and faces has no texture coordinates nor colours of points yet (ADR-0045). */
  private loses(scene: Scene3D, node: Node3D): boolean {
    const shape = node.shape!, mesh = shape.type === "mesh" ? scene.meshes.find((item) => item.id === shape.mesh) : undefined, material = scene.materials.find((item) => item.id === node.material);
    if (mesh?.polygons) return false;
    return !!mesh?.uvs || !!mesh?.colors || Object.values(material?.maps ?? {}).some(Boolean);
  }
  private async load(shape: Shape3D): Promise<void> {
    if (shape.type === "mesh" || shape.type === "part" || this.made()?.name === nameOf(shape)) return;
    const { buildShape } = await import("../../../../packages/renderer-3d/src/geometry"), geometry = buildShape(shape, []), position = geometry.getAttribute("position");
    const index = geometry.index?.array ?? Uint32Array.from({ length: position.count }, (_, i) => i);
    this.made.set({ name: nameOf(shape), mesh: fromTriangles(position.array, index) });
    geometry.dispose();
  }
  private meshOf(scene: Scene3D, shape: Shape3D): PolyMesh | null {
    if (shape.type !== "mesh" && shape.type !== "part") { const made = this.made(); return made?.name === nameOf(shape) ? made.mesh : null; }
    const stored = scene.meshes.find((item) => item.id === shape.mesh);
    if (!stored) return null;
    return this.read.get(stored.id) ?? this.remember(stored.id, stored.polygons ? readPolygons(stored.polygons) : fromTriangles(unpackFloats(stored.positions), unpackIndices(stored.indices)));
  }
  private remember(id: string, mesh: PolyMesh): PolyMesh {
    this.read.set(id, mesh);
    if (this.read.size > 12) this.read.delete(this.read.keys().next().value!);
    return mesh;
  }

  // ---- Choosing -----------------------------------------------------------------------------------
  pick(met: EditChoice, mode: PickMode): void { this.trail.set([]); const mesh = this.mesh(); if (mesh && !this.pull()) this.chosen.set(choose(mesh, this.kind(), this.choice(), met, mode)); }
  pickAll(all = true): void { this.trail.set([]); const mesh = this.mesh(); if (mesh && !this.pull()) this.chosen.set(all ? chooseAll(mesh, this.kind()) : NO_CHOICE); }
  setKind(kind: EditKind): void {
    const mesh = this.mesh();
    if (this.pull()) return;
    if (kind !== "vertex") { this.drawing.set(false); this.trail.set([]); }
    if (mesh) this.chosen.set(convertChoice(mesh, this.choice(), kind));
    this.kind.set(kind);
  }

  // ---- Changing -----------------------------------------------------------------------------------
  /** The scene with a mesh in the place of the shape being edited. */
  private withMesh(mesh: PolyMesh): { scene: Scene3D; stored: Mesh3D } | null { const id = this.modeling.editId(); return id ? this.sceneWith(id, mesh) : null; }
  sceneWith(id: string, mesh: PolyMesh): { scene: Scene3D; stored: Mesh3D } | null {
    const scene = this.modeling.layer()?.scene3d;
    if (!scene) return null;
    const stored = packPolyMesh(crypto.randomUUID(), mesh);
    this.remember(stored.id, mesh);
    return { stored, scene: { ...scene, meshes: [...scene.meshes, stored], nodes: scene.nodes.map((node) => (node.id === id ? { ...node, shape: { type: "mesh", mesh: stored.id } } : node)) } };
  }
  private keep(mesh: PolyMesh, choice: EditChoice): boolean {
    this.stopFrame();
    const next = this.withMesh(mesh);
    if (!next || !this.modeling.commit(pruneScene(next.scene))) return false;
    this.chosen.set(choice);
    this.trail.set([]);
    return true;
  }
  private frame = 0;
  private waiting: PolyMesh | null = null;
  private stopFrame(): void { cancelAnimationFrame(this.frame); this.frame = 0; this.waiting = null; }
  /** What a drag leaves until it ends, made once for each frame of the screen. */
  private show(mesh: PolyMesh): void {
    this.waiting = mesh;
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      const next = this.waiting && this.withMesh(this.waiting);
      this.waiting = null;
      if (next) this.modeling.preview(next.scene);
    });
  }
  /** The mesh as the document has it, whatever a drag shows now. */
  private kept(): PolyMesh | null {
    const scene = this.modeling.layer()?.scene3d, node = scene && nodeOf(scene, this.modeling.editId() ?? undefined);
    return scene && node?.shape ? this.meshOf(scene, node.shape) : null;
  }
  /** What is chosen, moved by the handles from where it was when the drag began. */
  move(matrix: Matrix4, done: boolean): void {
    const mesh = this.kept(), choice = this.choice();
    if (!mesh || this.pull()) return;
    const next = movePoints(mesh, chosenPoints(mesh, choice), matrix);
    if (done) this.keep(next, choice); else this.show(next);
  }
  run(tool: EditTool): boolean {
    const mesh = this.mesh(), choice = this.choice();
    if (!mesh || this.pull()) return false;
    try {
      if (tool === "extrude" || tool === "inset") {
        this.drawing.set(false);
        const pull = startPull(mesh, this.kind(), choice, tool);
        this.before = choice;
        this.lastPull = null;
        this.modeling.message.set("");
        this.pull.set(pull);
        // The new points are there from the start, so that the handles and the marks follow them.
        if (tool === "extrude") { const next = this.withMesh(pull.start.mesh); if (next) this.modeling.preview(next.scene); this.chosen.set(pull.start.choice); }
        return true;
      }
      if (tool === "separate") return this.separate(mesh, choice);
      const next = editMesh(mesh, this.kind(), choice, tool, this.nearness());
      if (!next.mesh.points.length) throw new PolyError("Nothing would be left: leave Edit mode and delete the piece instead.");
      return this.keep(next.mesh, next.choice);
    } catch (error) {
      if (!(error instanceof PolyError)) throw error;
      this.modeling.message.set(error.message);
      return false;
    }
  }
  private before: EditChoice = NO_CHOICE;
  private lastPull: PolyMesh | null = null;
  /** The pointer says how far. A press keeps it as one step; with no way made, or with Escape, everything stays as it was. */
  pullTo(by: Vec3, distance: number, end: "no" | "keep" | "leave"): void {
    const pull = this.pull();
    if (!pull) return;
    if (end === "leave") { this.cancelPull(); return; }
    const far = pull.how === "inset" ? distance > 0 : by.some((value) => value !== 0), next = far ? pulled(pull, by, distance) : null;
    if (next || !far) this.lastPull = next;
    if (end === "no") { if (this.lastPull) this.show(this.lastPull); else if (pull.how === "extrude") this.show(pull.start.mesh); return; }
    this.keepPull();
  }
  /** Enter keeps the pull as it is shown. */
  keepPull(): void {
    const pull = this.pull(), next = this.lastPull;
    if (!pull) return;
    if (!next) { this.cancelPull(); return; }
    this.pull.set(null);
    this.lastPull = null;
    if (!this.keep(next, pull.start.choice)) this.chosen.set(this.before);
  }
  cancelPull(): void {
    if (!this.pull()) return;
    this.stopFrame();
    this.pull.set(null);
    this.lastPull = null;
    this.modeling.preview(null);
    this.chosen.set(this.before);
  }
  // ---- Drawing lines (SC-0191) --------------------------------------------------------------------
  /** Starts or stops the tool that draws lines. Outside Edit mode the first press makes a new piece. */
  toggleDrawing(on = !this.drawing(), onSurface = false): void {
    this.cancelPull();
    this.trail.set([]);
    this.penNormal.set(null);
    this.drawing.set(on);
    this.onSurface.set(on && onSurface);
    if (on) { this.setKind("vertex"); if (!this.editing()) this.modeling.message.set(onSurface ? "Press on a piece to place the first point: every point stays on its surface." : "Press to place the first point: on the ground, or on a face to draw on it."); }
    else if (!this.editing()) this.modeling.message.set("");
  }
  /** Ends the line being drawn: the next press starts another one. */
  endLine(): void { this.trail.set([]); this.penNormal.set(null); this.chosen.set(NO_CHOICE); }
  /** A press of the pen: the next point of the line, one step of the history. */
  draw(target: PenTarget): boolean {
    const mesh = this.mesh(), first = this.penFrom() === null;
    if (this.pull()) return false;
    if (!mesh) {
      // The faces of a shape with sizes are being worked out.
      if (this.modeling.editId()) return false;
      return this.newLine(target);
    }
    if (this.kind() !== "vertex") this.setKind("vertex");
    const from = this.penFrom(), before = this.drawn(), to: DrawTarget = target.point !== undefined ? { point: target.point } : target.edge ? { edge: target.edge, at: target.at } : { at: target.at };
    if (this.onSurface()) return this.drawOnSurface(mesh, from, before, to, target);
    const step = drawTo(mesh, from, before.at(-2) ?? null, to, this.drawFaces(), target.eye), choice = step.last === null ? NO_CHOICE : { ...NO_CHOICE, points: [step.last] };
    if (step.mesh !== mesh && !this.keep(step.mesh, choice)) return false;
    this.chosen.set(choice);
    this.closedAs.set(step.closed ? step.mesh : null);
    this.trail.set(step.closed ? before : step.last === null ? [] : [...(before.length || from === null ? before : [from]), step.last]);
    if (first) this.penNormal.set(target.normal);
    if (step.last === null && !step.closed) this.penNormal.set(null);
    return true;
  }
  /**
   * On a surface each face is drawn by its corners, new or of the faces beside it: the fourth one
   * makes it, or a press on the first one before or after, and the next press starts another face.
   */
  private drawOnSurface(mesh: PolyMesh, from: number | null, before: readonly number[], to: DrawTarget, target: PenTarget): boolean {
    const line = before.length || from === null ? before : [from];
    try {
      let next = mesh, loop = [...line];
      const closes = "point" in to && loop.length > 2 && to.point === loop[0];
      if (!closes) {
        if ("point" in to && loop.includes(to.point)) { if (to.point === loop.at(-1)) this.endLine(); return true; }
        const step = drawTo(mesh, "point" in to ? null : from, null, to, false, target.eye);
        next = step.mesh;
        if (step.last === null) return false;
        loop = [...loop, step.last];
        // Only the points are kept until there is a face; the lines between them are loose.
        if ("point" in to && from !== null && !allEdges(next).some(([a, b]) => edgeKey(a, b) === edgeKey(from, to.point))) next = { ...next, edges: [...next.edges, [from, to.point]] };
      }
      const made = closes || (this.drawFaces() && loop.length === 4);
      if (made) next = faceAround(next, loop, target.eye);
      const choice = made ? NO_CHOICE : { ...NO_CHOICE, points: [loop.at(-1)!] };
      if (next !== mesh && !this.keep(next, choice)) return false;
      this.chosen.set(choice);
      this.closedAs.set(made ? next : null);
      this.trail.set(made ? line : loop);
      return true;
    } catch (error) {
      if (!(error instanceof PolyError)) throw error;
      this.modeling.message.set(error.message);
      return false;
    }
  }
  /** A piece that is one point, where the pen was pressed, open in Edit mode. */
  private newLine(target: PenTarget): boolean {
    const mesh: PolyMesh = { points: [[0, 0, 0]], faces: [], edges: [] }, stored = packPolyMesh(crypto.randomUUID(), mesh);
    this.remember(stored.id, mesh);
    const id = this.modeling.add(this.onSurface() ? "Retopology" : "Polyline", { shape: { type: "mesh", mesh: stored.id }, position: target.world }, null, [stored]);
    if (!nodeOf(this.modeling.scene(), id)) return false;
    this.modeling.editLattice(null);
    this.modeling.editId.set(id);
    this.kind.set("vertex");
    this.chosen.set({ ...NO_CHOICE, points: [0] });
    this.trail.set([0]);
    this.penNormal.set(target.normal);
    return true;
  }

  /**
   * Deletes faces, edges or corners chosen with Direct selection, outside Edit mode: each piece they
   * belong to becomes a mesh without them, all in one step. A piece left without faces goes.
   */
  async removeParts(parts: readonly { id: string; kind: "vertex" | "edge" | "face"; values: readonly number[] }[]): Promise<boolean> {
    const start = this.modeling.layer()?.scene3d, say = (text: string) => { this.modeling.message.set(text); return false; };
    if (!start || !parts.length) return false;
    const ids = [...new Set(parts.map((part) => part.id))], meshes = new Map<string, PolyMesh>();
    let sized = false;
    for (const id of ids) {
      const node = nodeOf(start, id);
      if (!node?.shape) return false;
      if (node.locked) return say("Unlock the piece to edit its mesh.");
      if (node.deform) return say("Apply or remove the free-form deformation to edit the mesh.");
      if (this.loses(start, node)) return say("Deleting parts of this piece would lose its texture or its colours. Open Edit the mesh to accept it first.");
      await this.load(node.shape);
      const mesh = this.meshOf(start, node.shape);
      if (!mesh) return false;
      sized ||= node.shape.type !== "mesh";
      meshes.set(id, mesh);
    }
    // Something else changed the scene while a shape was being worked out.
    if (this.modeling.layer()?.scene3d !== start) return false;
    let scene = start, found = false;
    const gone: string[] = [];
    for (const [id, mesh] of meshes) {
      const own = parts.filter((part) => part.id === id), choice = choiceOn(mesh, own[0].kind, own.flatMap((part) => [...part.values]));
      if (!chosenCount(choice)) continue;
      found = true;
      const left = editMesh(mesh, own[0].kind, choice, "delete", 0).mesh;
      if (!left.faces.length) { gone.push(id); continue; }
      const stored = packPolyMesh(crypto.randomUUID(), left);
      this.remember(stored.id, left);
      scene = { ...scene, meshes: [...scene.meshes, stored], nodes: scene.nodes.map((node) => (node.id === id ? { ...node, shape: { type: "mesh", mesh: stored.id } } : node)) };
    }
    if (!found) return say("These parts cannot be deleted one by one: open Edit the mesh.");
    this.modeling.pickParts([], "set");
    const done = this.modeling.commit(gone.length ? removeNodes(scene, gone) : pruneScene(scene), ids.filter((id) => !gone.includes(id)));
    if (done && sized && gone.length < ids.length) this.modeling.message.set("The shape is a mesh now. Undo brings back its sizes and steps.");
    return done;
  }
  /** The chosen faces as a piece of their own, in the same place. */
  private separate(mesh: PolyMesh, choice: EditChoice): boolean {
    const { rest, taken } = separate(mesh, choice.faces), node = this.node(), next = this.withMesh(rest);
    if (!node || !next) return false;
    const part = packPolyMesh(crypto.randomUUID(), taken), id = crypto.randomUUID(), at = next.scene.nodes.findIndex((item) => item.id === node.id);
    const copy: Node3D = { ...node, id, name: freeName(next.scene.nodes, node.name), shape: { type: "mesh", mesh: part.id } };
    const nodes = [...next.scene.nodes.slice(0, at + 1), copy, ...next.scene.nodes.slice(at + 1)];
    if (!this.modeling.commit(pruneScene({ ...next.scene, meshes: [...next.scene.meshes, part], nodes }))) return false;
    this.chosen.set(NO_CHOICE);
    return true;
  }
  /** Whether a tool has what it needs. */
  can(tool: EditTool): boolean {
    const choice = this.choice(), mesh = this.mesh();
    if (!mesh || this.pull()) return false;
    const points = chosenPoints(mesh, choice).length;
    switch (tool) {
      case "inset": case "flip": case "separate": return choice.faces.length > 0;
      case "connect": return points === 2;
      case "fill": case "merge-centre": case "merge-first": case "merge-last": return points > 1;
      case "merge-near": case "outwards": return true;
      case "split": return points > 0 && !choice.faces.length;
      default: return points > 0;
    }
  }
}
