import { NgTemplateOutlet } from "@angular/common";
import { AfterViewInit, Component, ElementRef, OnDestroy, QueryList, ViewChild, ViewChildren, computed, effect, input, signal, untracked } from "@angular/core";
import { CORNER_VIEW, Effects3D, NO_EFFECTS, ENVIRONMENTS, MAP_SLOTS, type World3D, SPHERE_KINDS, SphereKind, asSphere, View3D, Light3D, MapSlot, Material3D, Node3D, PRIMITIVES, PrimitiveType, Vec3, nodeOf, withDescendants, newMaterial } from "../../../../packages/domain/src/scene3d";
import { degreesFromQuat, quatFromDegrees } from "../../../../packages/domain/src/space3d";
import { TurnAxis, drawingOutlines, drawingScale } from "../../../../packages/domain/src/drawing3d";
import { gearFeature } from "../../../../packages/domain/src/gear3d";
import { FLOOR_PLANE } from "../../../../packages/domain/src/part3d";
import { EXPORTS, ExportFormat, IMPORTS } from "../../../../packages/renderer-3d/src/exchange";
import { Gizmo, Shading, Viewport } from "../../../../packages/renderer-3d/src/viewport";
import type { PartKind, PickArea, PickWhat } from "../../../../packages/domain/src/select3d";
import { LatticeKind, recount, resetLattice } from "../../../../packages/domain/src/ffd3d";
import { cameraOf } from "../../../../packages/renderer-3d/src/stage";
import { EditorService } from "./editor.service";
import { erases, writes } from "./typing";
import { PreferencesService } from "./preferences.service";
import { translate } from "./i18n";
import { ViewGizmoComponent } from "./view-gizmo.component";
import { ContextMenuComponent, ContextMenuEntry } from "./context-menu.component";
import { ModelingEntry, menuActions } from "./modeling-menu";
import type { Combine } from "../../../../packages/domain/src/combine3d";
import type { EdgeQuery, Feature3D, Operation, SketchPlane } from "../../../../packages/domain/src/part3d";
import { RingSize, resizeRing, ringSize, sizeLabels, Ring, SNAP_KINDS, Segment, SnapKind, circle, facePlane, fromPlane, moveRing, polygon, rectangle, ringAt, ringSides, sketchOutlines, snapTargets, snapTo, tangentRadius, toPlane, usable, addPathPoint, closePath, constrain45 } from "../../../../packages/domain/src/sketch3d";
import { EDIT_TOOLS, EditTool, MeshEditService } from "./mesh-edit.service";
import { filesOf, isPicture } from "./picture-files";
import { REMESH_TOOLS, RemeshService } from "./remesh.service";
import { Modifier3D, acting } from "../../../../packages/domain/src/modifiers3d";
import type { EditKind } from "../../../../packages/domain/src/mesh-edit3d";
import { MaterialPictureComponent } from "./material-picture.component";
import { MATERIAL_FAMILIES, MaterialFamily, READY_MATERIALS, ReadyMaterial } from "../../../../packages/domain/src/material-library";
import { MaterialControl, controlValue, shownControls, graphLinks } from "../../../../packages/domain/src/material-graph";
import { LIGHT_NAMES, ModelingService, PRIMITIVE_NAMES } from "./modeling.service";

const READY_LOOKS = new Map<ReadyMaterial, Material3D>(READY_MATERIALS.map((ready) => [ready, newMaterial(ready.id, ready.name, { ...ready.look, ...(ready.graph ? { graph: ready.graph } : {}) })]));
interface Row { node: Node3D; depth: number; children: boolean; open: boolean }
interface ShapeField { key: string; label: string; min: number; max: number; step: number; whole?: boolean; index?: number; plain?: boolean }
const UNITS = { m: 1, cm: 100, mm: 1000 } as const;
/** What can be typed of each shape; lengths follow the unit of the workspace. */
const size = (key: string, label: string, index?: number): ShapeField => ({ key, label, min: 0.0001, max: 1e6, step: 0.01, ...(index === undefined ? {} : { index }) });
const parts = (key: string, label: string, min: number, max: number, index?: number): ShapeField => ({ key, label, min, max, step: 1, whole: true, plain: true, ...(index === undefined ? {} : { index }) });
const SHAPE_FIELDS: Record<string, ShapeField[]> = {
  box: [size("size", "Width", 0), size("size", "Height", 1), size("size", "Depth", 2), parts("segments", "Parts X", 1, 200, 0), parts("segments", "Parts Y", 1, 200, 1), parts("segments", "Parts Z", 1, 200, 2)],
  sphere: [size("radius", "Radius"), parts("segments", "Segments", 3, 512), parts("rings", "Rings", 2, 256)],
  quadSphere: [size("radius", "Radius"), parts("segments", "Segments", 1, 200)],
  icoSphere: [size("radius", "Radius"), parts("detail", "Subdivisions", 0, 6)],
  cylinder: [{ ...size("top", "Top radius"), min: 0 }, { ...size("bottom", "Bottom radius"), min: 0 }, size("height", "Height"), parts("segments", "Segments", 3, 512)],
  torus: [size("radius", "Radius"), size("tube", "Thickness"), parts("segments", "Segments", 3, 512), parts("sides", "Sides", 3, 256)],
  capsule: [size("radius", "Radius"), { ...size("length", "Length"), min: 0 }, parts("segments", "Segments", 3, 256)],
  plane: [size("width", "Width"), size("height", "Height"), parts("segments", "Segments", 1, 500)],
  extrude: [size("depth", "Depth"), { ...size("bevel", "Bevel"), min: 0, step: 0.005 }, parts("bevelSegments", "Bevel segments", 0, 32)],
  lathe: [{ key: "angle", label: "Angle", min: 1, max: 360, step: 5, plain: true }, parts("segments", "Segments", 3, 512)],
  sweep: [{ ...size("radius", "Radius"), step: 0.005 }, parts("segments", "Segments", 1, 5000), parts("sides", "Sides", 3, 256)],
};
/** What the solid kernel could not do, in words for the person (SC-0175). */
const FEATURE_ERRORS: Readonly<Record<string, string>> = {
  "no-edges": "No edge to change here.", "no-faces": "No face to open here.", "nothing-to-cut": "The tool does not touch the piece.", "nothing-to-change": "This step changes nothing.",
  "open-mesh": "This piece is not closed, so it has no inside.", "mesh-too-large": "This piece has too many triangles to be used as a solid.", "invalid-result": "The result would not be a valid solid: try a smaller size.",
  "empty-result": "Nothing would be left.", "unsupported-placement": "A piece placed with no size cannot be combined.", "invalid-input": "A size of this step is not possible.", kernel: "The solid kernel could not do this step: try a smaller size, or leave it out.",
};
const SIDE_NAMES: Readonly<Record<string, string>> = { front: "Front", back: "Back", right: "Right", left: "Left", top: "Top", bottom: "Bottom", corner: CORNER_VIEW.name };
const SIDES: Readonly<Record<string, { label: string; from: Vec3 }>> = {
  front: { label: "Front view", from: [0, 0, 1] }, back: { label: "Back view", from: [0, 0, -1] }, right: { label: "Right view", from: [1, 0, 0] }, left: { label: "Left view", from: [-1, 0, 0] },
  top: { label: "Top view", from: [0, 1, 0.0001] }, bottom: { label: "Bottom view", from: [0, -1, 0.0001] }, corner: { label: "Corner view", from: CORNER_VIEW.from },
};

/** The 3D Modeling workspace: tools on the left, the scene in the middle and its pieces on the right. */
@Component({ selector: "xds-modeling", standalone: true, imports: [NgTemplateOutlet, ViewGizmoComponent, ContextMenuComponent, MaterialPictureComponent], templateUrl: "./modeling.component.html", host: { class: "modeling", "(document:pointerdown)": "byPointer = true", "(contextmenu)": "$event.preventDefault()" } })
export class ModelingComponent implements AfterViewInit, OnDestroy {
  readonly locale = input("en");
  readonly theme = input("dark");
  @ViewChildren("pane") private paneHosts?: QueryList<ElementRef<HTMLElement>>;
  @ViewChild("modelFile") private modelFile?: ElementRef<HTMLInputElement>;
  @ViewChild("mapFile") private mapFile?: ElementRef<HTMLInputElement>;
  @ViewChild("panoramaFile") panoramaFile?: ElementRef<HTMLInputElement>;
  /** One interactive view for each part of the divided screen. */
  private views: Viewport[] = [];
  private readonly alive = signal(0);
  /** The view the keys and the menus act on: the last one used. */
  readonly activePane = signal(0);
  /** The scene itself is chosen in the list, to see its own properties. */
  readonly sceneChosen = signal(false);
  readonly splits: readonly { id: "single" | "columns" | "rows" | "quad"; label: string; icon: string }[] = [
    { id: "single", label: "One view", icon: "view-single" }, { id: "columns", label: "Two views side by side", icon: "view-columns" }, { id: "rows", label: "Two views, one above the other", icon: "view-rows" }, { id: "quad", label: "Four views", icon: "view-quad" },
  ];
  private get view(): Viewport | undefined { return this.views[this.activePane()] ?? this.views[0]; }
  readonly menu = signal<string | null>(null);
  readonly menuPlace = signal({ x: 0, y: 0 });
  readonly dialog = signal<"extrude" | "lathe" | "sweep" | "texture" | "export" | "fillet" | "chamfer" | "picture" | "sketchDrawing" | null>(null);
  /** The longest side, in the unit of the workspace, of drawings of the page brought into a sketch. */
  readonly drawingSize = signal(0.5);
  /** The radius of a fillet or the distance of a chamfer, in the unit of the workspace. */
  readonly edgeSize = signal(0.05);
  readonly booleans: readonly { id: Combine; label: string }[] = [{ id: "union", label: "Union" }, { id: "subtract", label: "Subtract" }, { id: "intersect", label: "Intersect" }];
  readonly chosenDrawings = signal<readonly string[]>([]);
  readonly axis = signal<TurnAxis>("left");
  readonly exportFormat = signal<ExportFormat>("glb");
  readonly exportChosen = signal(false);
  readonly renaming = signal<string | null>(null);
  readonly frameBox = signal<{ width: number; height: number } | null>(null);
  readonly toolsOpen = signal(false);
  readonly panelsOpen = signal(false);
  private readonly closed = signal<ReadonlySet<string>>(new Set());
  private slot: MapSlot = "color";
  /** One sphere in the menu: its kind is chosen in its properties. */
  readonly primitives = (Object.keys(PRIMITIVES) as PrimitiveType[]).filter((type) => type !== "icoSphere" && type !== "quadSphere");
  readonly sphereKinds: readonly { id: SphereKind; label: string }[] = [{ id: "sphere", label: "UV sphere (quadrilaterals and poles)" }, { id: "icoSphere", label: "Ico sphere (equal triangles)" }, { id: "quadSphere", label: "Quad sphere (quadrilaterals, no poles)" }];
  isSphere(type: string) { return (SPHERE_KINDS as readonly string[]).includes(type); }
  readonly primitiveNames = PRIMITIVE_NAMES;
  readonly lights = Object.keys(LIGHT_NAMES) as Light3D["type"][];
  readonly lightNames = LIGHT_NAMES;
  // ---- The collection of materials (SC-0195) -------------------------------------------------------
  readonly families = MATERIAL_FAMILIES;
  readonly familyNames: Readonly<Record<MaterialFamily, string>> = { basic: "Basic", glass: "Glass", stone: "Stone", concrete: "Concrete", marble: "Marble", wood: "Wood", metal: "Metals", ceramic: "Ceramic", plastic: "Plastics", leather: "Leather", rough: "Rough surfaces", ice: "Ice and snow" };
  readonly family = signal<MaterialFamily>("stone");
  readonly collectionOpen = signal(false);
  /** Each ready material as it is drawn in the list; the same object while the page lives, so that it is drawn once. */
  readonly collection = computed(() => READY_MATERIALS.filter((item) => item.family === this.family()).map((ready) => ({ ready, material: READY_LOOKS.get(ready)! })));
  readonly controlValue = controlValue;
  readonly shownControls = shownControls;
  isNumber(value: number | string): value is number { return typeof value === "number"; }
  round(value: number) { return Number(value.toPrecision(3)); }
  /** Metal and roughness come from the pattern when it gives them; the rest is a part of what it gives. */
  ruledByPattern(material: Material3D, name: string) { return (name === "roughness" || name === "metalness") && graphLinks(material.graph, name); }
  readonly graphLinks = graphLinks;
  /** Sliders of sizes move by proportion, since what is right for a coin and for a wall is far apart. */
  controlRange(material: Material3D, control: MaterialControl) {
    const value = controlValue(material.graph!, control) as number, min = Math.min(control.min ?? 0, value), max = Math.max(control.max ?? 1, value);
    return { min, max, step: Number(((max - min) / 1000).toPrecision(2)) || 0.001 };
  }
  changeControl(material: Material3D, control: MaterialControl, event: Event, moving = false) {
    const text = this.text(event), value = control.stop === undefined && typeof controlValue(material.graph!, control) === "number" ? Number(text) : text;
    if (typeof value === "string" || Number.isFinite(value)) this.modeling.setMaterialControl(material.id, control, value, moving);
  }
  readonly formats = EXPORTS;
  /** STEP is offered when the scene has a part, which the kernel writes exactly. */
  readonly hasParts = computed(() => this.modeling.scene().nodes.some((node) => node.shape?.type === "part"));
  readonly accepts = [...IMPORTS, "step", "stp"].map((format) => "." + format).join(",");
  readonly slots = MAP_SLOTS;
  readonly slotNames: Record<MapSlot, string> = { color: "Color", normal: "Relief (normal)", roughness: "Roughness", metalness: "Metal", occlusion: "Contact shadows", emissive: "Glow", displacement: "Displacement", opacity: "Opacity" };
  readonly environments = ENVIRONMENTS.map((id) => ({ id, label: { studio: "Studio", soft: "Soft sky", picture: "Panorama picture", none: "None" }[id] }));
  /** The light around: a panorama without a picture asks for one first. */
  chooseEnvironment(event: Event) {
    const field = event.target as HTMLSelectElement, kind = field.value as World3D["environment"];
    if (this.modeling.setEnvironment(kind)) return;
    field.value = this.modeling.scene().world.environment;
    this.panoramaFile?.nativeElement.click();
  }
  readPanorama(event: Event) { const field = event.target as HTMLInputElement, file = field.files?.[0]; field.value = ""; if (file) void this.modeling.setPanorama(file); }
  readonly gizmos: readonly { id: Gizmo; label: string; icon: string; key: string }[] = [
    { id: "select", label: "Select", icon: "select", key: "Q" }, { id: "move", label: "Move", icon: "move-3d", key: "G" }, { id: "turn", label: "Rotate", icon: "rotate-3d", key: "R" }, { id: "size", label: "Scale", icon: "scale", key: "S" },
  ];
  /**
   * The Select and Direct selection families of the toolbar, with the very tools, icons and names
   * of Drawing (SC-0185); the parts a direct selection takes are chosen in its menu.
   */
  readonly selectTools: readonly { id: PickArea; label: string; icon: string }[] = [{ id: "click", label: "Select", icon: "select" }, { id: "rectangle", label: "Rectangular selection", icon: "select-rectangle" }, { id: "ellipse", label: "Circular selection", icon: "select-circle" }, { id: "lasso", label: "Freehand selection", icon: "select-lasso" }];
  readonly directTools: readonly { id: "part" | "group"; label: string; icon: string }[] = [{ id: "part", label: "Direct selection", icon: "direct" }, { id: "group", label: "Group selection", icon: "groupSelect" }];
  readonly partKinds: readonly { id: PartKind; label: string; icon: string }[] = [{ id: "vertex", label: "Corners", icon: "pick-vertex" }, { id: "edge", label: "Edges", icon: "pick-edge" }, { id: "face", label: "Faces", icon: "pick-face" }];
  /** The tool each family shows: the one used last. */
  readonly selectTool = computed(() => this.selectTools.find((item) => item.id === this.modeling.settings().pickArea)!);
  private readonly lastDirect = signal<"part" | "group">(this.modeling.settings().pickWhat === "group" ? "group" : "part");
  readonly directTool = computed(() => this.directTools.find((item) => item.id === this.lastDirect())!);
  readonly selecting = computed(() => this.modeling.gizmo() === "select" && this.modeling.settings().pickWhat === "object");
  readonly directing = computed(() => this.modeling.gizmo() === "select" && this.modeling.settings().pickWhat !== "object");
  /** A tool of the Select family: whole linked sets, by a press or by an area. */
  chooseSelect(area: PickArea) { if (this.edit.drawing()) this.edit.toggleDrawing(false); this.modeling.set({ pickWhat: "object", pickArea: area }); this.modeling.gizmo.set("select"); this.menu.set(null); }
  /** A tool of the Direct selection family: parts of pieces, or one level of links per press. */
  chooseDirect(what: "part" | "group") { if (this.edit.drawing()) this.edit.toggleDrawing(false); this.lastDirect.set(what); this.modeling.set({ pickWhat: what }); this.modeling.gizmo.set("select"); this.menu.set(null); }
  /** The kinds of free-form deformation, as 3ds Max names them (SC-0186). */
  readonly latticeKinds: readonly { id: LatticeKind; label: string }[] = [{ id: "ffd2", label: "FFD 2×2×2" }, { id: "ffd3", label: "FFD 3×3×3" }, { id: "ffd4", label: "FFD 4×4×4" }, { id: "box", label: "FFD Box" }];
  readonly subdivisions: readonly { id: number; label: string }[] = [{ id: 0, label: "Do not subdivide" }, { id: 1, label: "Each triangle in 4" }, { id: 2, label: "Each triangle in 16" }, { id: 3, label: "Each triangle in 64" }];
  addLattice(kind: LatticeKind) { this.menu.set(null); void this.modeling.addLattice(kind); }
  setLatticeKind(id: string, kind: LatticeKind) { this.modeling.changeLattice(id, (lattice) => recount(lattice, kind)); }
  setLatticeCount(id: string, axis: number, event: Event) {
    const value = Math.round(Number(this.text(event)));
    if (!Number.isFinite(value)) return;
    this.modeling.changeLattice(id, (lattice) => recount(lattice, "box", lattice.count.map((n, at) => (at === axis ? value : n))));
  }
  setSubdivide(id: string, event: Event) { const value = Number(this.text(event)); this.modeling.changeLattice(id, (lattice) => ({ ...lattice, subdivide: value })); }
  latticeOn(id: string, on: boolean) { this.modeling.changeLattice(id, (lattice) => ({ ...lattice, on })); }
  latticeReset(id: string) { this.modeling.changeLattice(id, resetLattice); }
  /** The handles move whole pieces: moving, turning or scaling goes back to choosing pieces. */
  setGizmo(gizmo: Gizmo) { if (this.edit.drawing()) this.edit.toggleDrawing(false); if (gizmo !== "select" && this.modeling.settings().pickWhat === "part") this.modeling.set({ pickWhat: "object" }); this.modeling.gizmo.set(gizmo); }
  readonly shadings: readonly { id: Shading; label: string; icon: string }[] = [
    { id: "wire", label: "Wireframe", icon: "shade-wire" }, { id: "outline", label: "Outlines: edges and silhouettes, hidden lines left out", icon: "shade-outline" }, { id: "solid", label: "Solid", icon: "shade-solid" }, { id: "material", label: "Material preview", icon: "shade-material" }, { id: "rendered", label: "Rendered, as on the page", icon: "shade-rendered" },
  ];
  readonly sides = Object.entries(SIDES).map(([id, { label }]) => ({ id, label }));
  readonly axes: readonly { id: TurnAxis; label: string }[] = [{ id: "left", label: "Left edge" }, { id: "middle", label: "Middle" }, { id: "right", label: "Right edge" }];
  readonly unitScale = computed(() => UNITS[this.modeling.settings().unit]);
  readonly rows = computed<Row[]>(() => {
    const { nodes } = this.modeling.scene(), closed = this.closed(), depth = new Map<string, number>(), hidden = new Set<string>(), parents = new Set(nodes.map((node) => node.parent));
    return nodes.flatMap((node) => {
      const level = node.parent ? (depth.get(node.parent) ?? 0) + 1 : 0, open = !closed.has(node.id);
      depth.set(node.id, level);
      if (node.parent && hidden.has(node.parent)) { hidden.add(node.id); return []; }
      if (!open) hidden.add(node.id);
      return [{ node, depth: level, children: parents.has(node.id), open }];
    });
  });
  readonly turn = computed(() => { const node = this.modeling.active(); return node ? degreesFromQuat(node.rotation) : null; });
  readonly shapeFields = computed(() => SHAPE_FIELDS[this.modeling.active()?.shape?.type ?? ""] ?? []);
  readonly counts = computed(() => { const { nodes } = this.modeling.scene(); return { pieces: nodes.length, chosen: this.modeling.selection().length }; });

  constructor(readonly modeling: ModelingService, readonly editor: EditorService, readonly preferences: PreferencesService, readonly remesh: RemeshService, readonly edit: MeshEditService) {
    effect(() => {
      const again = this.remesh.view(), mesh = this.edit.view() ?? again, pen = this.edit.pen(), tool = this.edgeTool(), other = this.featureTool(), sketch = this.sketch(), lines = this.sketchLines(), mark = this.snapMark(), extrude = this.extrudePreview(), alive = this.alive(), scene = modeling.scene(), layout = modeling.layout(), chosen = modeling.selection(), settings = modeling.settings(), gizmo = modeling.gizmo(), local = modeling.local(), dark = this.theme() !== "light", areaMode = this.preferences.areaSelectionMode(), parts = modeling.parts(), bend = modeling.latticeNode(), bendChosen = modeling.latticeChosen();
      modeling.layer();
      if (!alive) return;
      untracked(() => {
        const options = {
          shading: settings.shading, pen: pen && !tool && !sketch && !other ? pen : null, gizmo: pen || again || tool || sketch || other || (settings.pickWhat === "part" && !bend && !mesh) ? "select" as Gizmo : (bend || mesh) && gizmo === "select" ? "move" as Gizmo : gizmo, local, edgePick: tool ? { id: tool.id, points: tool.points } : other?.kind === "thread" ? { id: other.id, points: other.points } : null,
          facePick: sketch?.stage === "face" ? sketch.id : other?.kind === "shell" || (other?.kind === "mirror" && other.plane === "face") ? other.id : null, sketch: sketch?.plane ? { id: sketch.id, origin: sketch.plane.origin, normal: sketch.plane.normal, lines, drawing: sketch.stage === "draw", snap: mark, labels: this.sketchLabels() } : null, extrude, grid: settings.grid, helpers: settings.helpers, plainWires: settings.plainWires, accent: dark ? "#5b92ff" : "#0d59f2", background: dark ? "#1b1f28" : "#dfe4ec", gridColor: dark ? "#8fa3c4" : "#4b5a73",
          // Areas belong to the tools of choosing; with the handles a press chooses.
          pickWhat: settings.pickWhat, pickArea: gizmo === "select" || bend || mesh ? settings.pickArea : "click" as const, partKind: settings.partKind, areaMode, parts, lattice: bend?.deform && !tool && !sketch && !other ? { id: bend.id, lattice: bend.deform, chosen: bendChosen } : null,
          snap: settings.snap ? { move: settings.snapMove, turn: settings.snapTurn, size: settings.snapSize } : { move: 0, turn: 0, size: 0 },
        };
        // The main view shows what the page shows, a camera of the scene included.
        this.views.forEach((view, index) => {
          const shading = layout.panes[index]?.shading ?? settings.shading;
          // Nothing hides what is behind in wireframe, so there it can be chosen too.
          view.show(index === layout.main ? scene : { ...scene, view: layout.panes[index]?.view ?? scene.view }, chosen, { ...options, shading, edit: mesh && !tool && !sketch && !other ? { ...mesh, xray: mesh.xray || shading === "wire" } : null });
        });
        this.measure();
      });
    });
  }
  ngAfterViewInit() {
    this.modeling.cornerFraming = (pane, ids) => this.views[pane]?.framing(ids, CORNER_VIEW.from) ?? null;
    this.modeling.enter();
    if (this.modeling.request() === "export") { this.modeling.request.set(null); queueMicrotask(() => this.openDialog("export")); }
    this.build();
    this.paneHosts?.changes.subscribe(() => this.build());
  }
  /** A view for each pane of the screen, made again when the screen is divided another way. */
  private build() {
    for (const view of this.views) view.dispose();
    this.views = [];
    try {
      this.views = (this.paneHosts?.toArray() ?? []).map((host, index) => new Viewport(host.nativeElement, {
        pick: (id, add) => { this.activePane.set(index); this.sceneChosen.set(false); this.modeling.pickAt(id, add); },
        pickMany: (ids, mode) => { this.activePane.set(index); this.sceneChosen.set(false); this.modeling.pickMany(ids, mode); },
        wouldPick: (ids, area) => this.modeling.wouldPick(ids, area),
        latticePick: (points, mode) => { this.activePane.set(index); this.modeling.pickLattice(points, mode); },
        latticeMove: (points, done) => { const id = this.modeling.latticeId(); if (id) this.modeling.moveLattice(id, points, done); },
        editPick: (met, mode) => { this.activePane.set(index); this.edit.pick(met, mode); },
        pen: (target) => { this.activePane.set(index); this.sceneChosen.set(false); this.edit.draw(target); },
        editMove: (matrix, done) => this.edit.move(matrix, done),
        editPull: (by, distance, end) => { this.activePane.set(index); if (end === "leave") this.rightAt = performance.now(); this.edit.pullTo(by, distance, end); },
        pickParts: (parts, mode) => { this.activePane.set(index); this.sceneChosen.set(false); this.modeling.pickParts(parts, mode); }, drag: (delta, done, copy) => this.modeling.drag(delta, done, copy),
        edge: (point) => { this.activePane.set(index); const tool = this.featureTool(); if (tool?.kind === "thread") this.featureTool.set({ ...tool, points: [...point] }); else this.chooseEdge(point); },
        face: (point, normal) => { this.activePane.set(index); if (this.featureTool()) this.toolFace(point, normal); else this.chooseFace(point, normal); },
        sketch: (phase, point, shift) => { this.activePane.set(index); this.sketchAt(phase, point, shift); },
        depth: (value) => this.dragDepth(value),
        view: (view) => { const layout = this.modeling.layout(); if (!(index === layout.main ? this.modeling.scene().view : layout.panes[index]?.view)?.camera) this.modeling.paneView(index, view); },
      }));
      if (this.activePane() >= this.views.length) this.activePane.set(this.modeling.layout().main);
      this.alive.update((count) => count + 1);
    } catch { this.modeling.message.set("This browser cannot draw 3D: WebGL is off or not available."); }
  }
  ngOnDestroy() {
    this.modeling.cornerFraming = undefined;
    for (const view of this.views) view.dispose();
    void this.modeling.leave();
  }
  t(text: string) { return translate(text, this.locale()); }
  text(event: Event) { return (event.target as HTMLInputElement | HTMLSelectElement).value; }
  checked(event: Event) { return (event.target as HTMLInputElement).checked; }
  /** What the page will show, drawn over the view while there is room for it. */
  private measure() {
    const layer = this.modeling.layer(), host = this.paneHosts?.get(this.modeling.layout().main)?.nativeElement;
    if (!layer || !host || !this.modeling.settings().frame) { this.frameBox.set(null); return; }
    const height = host.clientHeight, width = (height * layer.width) / layer.height;
    this.frameBox.set(width < host.clientWidth ? { width, height } : null);
  }

  // ---- What can be done with the chosen pieces (SC-0187) ------------------------------------------
  readonly context = signal<{ x: number; y: number } | null>(null);
  readonly contextEntries = computed(() => this.edit.editing() ? this.editEntries() : this.translated(this.modeling.menu()));
  /** In Edit mode the menu has the tools for what is chosen in the mesh. */
  private editEntries(): ContextMenuEntry[] {
    return [...EDIT_TOOLS.map(({ id, label, section, key, destructive }) => ({ id, label: this.t(label), section, disabled: !this.edit.can(id), ...(key ? { shortcut: key } : {}), ...(destructive ? { destructive } : {}) })),
      { id: "edit-mesh", label: this.t("Leave Edit mode"), section: "mode", shortcut: "Tab" }];
  }
  // ---- Remesh (SC-0192) ---------------------------------------------------------------------------
  readonly remeshTools = REMESH_TOOLS;
  openRemesh(id: string) {
    this.closeTools();
    if (id === "draw") { this.edit.endLine(); this.remesh.cancel(); if (this.edit.editing()) this.edit.toggle(); if (this.modeling.latticeId()) this.modeling.editLattice(null); this.edit.toggleDrawing(true, true); return; }
    void this.remesh.open(REMESH_TOOLS.find((tool) => tool.id === id)!.id as Exclude<(typeof REMESH_TOOLS)[number]["id"], "draw">);
  }
  /** Any other tool leaves what is being tried out. */
  leaveRemesh(event: Event) { if (!(event.target as HTMLElement).closest(".remesh-tool")) this.remesh.cancel(); }
  readonly remeshCounts = computed(() => {
    const tool = this.remesh.tool(), of = (mesh: { faces: number[][] } | null | undefined) => mesh && { faces: mesh.faces.length, triangles: mesh.faces.reduce((sum, face) => sum + face.length - 2, 0) };
    return { before: of(tool?.before) ?? { faces: 0, triangles: 0 }, after: of(tool?.result) ?? null };
  });
  /** A number of the panel, taken only when it is one. */
  remeshNumber(name: string, event: Event, scale = 1) { const text = this.text(event), value = Number(text); if (text !== "" && Number.isFinite(value)) this.remesh.patch({ [name]: value / scale }); }
  // ---- Modifiers (SC-0193) ------------------------------------------------------------------------
  modifierLabel(item: Modifier3D) { return item.options.how === "subdivide" ? "Subdivision surface" : "Simplify (Decimate)"; }
  /** The options that matter most, to tell modifiers of one kind apart. */
  modifierNote({ options: o, render }: Modifier3D): string {
    if (o.how === "subdivide") return `${this.t(o.smooth ? "Catmull-Clark" : "Simple")} · ${this.t("Levels")} ${o.levels} / ${render ?? o.levels}`;
    return o.by === "collapse" ? `${this.t("Collapse")} · ${Math.round(o.ratio * 100)}%` : o.by === "planar" ? `${this.t("Planar")} · ${o.angle}°` : `${this.t("Un-subdivide")} · ${o.iterations}`;
  }
  toggleModifier(node: string, id: string) { this.modeling.changeModifiers(node, (list) => list.map((item) => (item.id === id ? { ...item, on: !item.on } : item))); }
  removeModifier(node: string, id: string) { this.modeling.changeModifiers(node, (list) => list.filter((item) => item.id !== id)); }
  raiseModifier(node: string, at: number) { this.modeling.changeModifiers(node, (list) => list.map((item, i) => (i === at - 1 ? list[at] : i === at ? list[at - 1] : item))); }
  adjustModifier(id: string) { this.closeTools(); this.sceneChosen.set(false); if (this.edit.editing()) this.edit.toggle(); void this.remesh.adjust(id); }
  // ---- Edit mode (SC-0188) ------------------------------------------------------------------------
  readonly editTools = EDIT_TOOLS;
  /** The last thing used was the pointer, not Tab to go from one control to the next. */
  byPointer = false;
  readonly editKinds: readonly { id: EditKind; label: string; icon: string }[] = [
    { id: "vertex", label: "Points", icon: "pick-vertex" }, { id: "edge", label: "Edges", icon: "pick-edge" }, { id: "border", label: "Borders", icon: "pick-border" }, { id: "face", label: "Faces", icon: "pick-face" }, { id: "element", label: "Elements", icon: "pick-element" },
  ];
  readonly editCounts = computed(() => { const mesh = this.edit.mesh(); return mesh ? { points: mesh.points.length, faces: mesh.faces.length } : { points: 0, faces: 0 }; });
  toggleEdit() {
    if (!this.modeling.editId()) { this.edgeTool.set(null); this.featureTool.set(null); this.sketch.set(null); this.sceneChosen.set(false); }
    this.edit.toggle();
  }
  /** The tool that draws lines point by point, in a new piece or in the mesh being edited (SC-0191). */
  togglePen() {
    this.remesh.cancel();
    if (this.edit.drawing() && this.edit.onSurface()) this.edit.toggleDrawing(false);
    this.edgeTool.set(null); this.featureTool.set(null); this.sketch.set(null); this.menu.set(null);
    if (this.modeling.latticeId()) this.modeling.editLattice(null);
    this.edit.toggleDrawing();
  }
  editTool(id: EditTool) { this.edit.run(id); }
  setNearness(event: Event) { const value = Number(this.text(event)) / this.unitScale(); if (value > 0) this.edit.nearness.set(value); }
  /** The keys of Blender while a mesh is edited; those of the pieces wait outside. */
  private editKey(event: KeyboardEvent): boolean {
    const letter = event.key.toLowerCase(), mod = event.ctrlKey || event.metaKey, edit = this.edit, run = (action: () => void) => { action(); return true; };
    if (edit.pull()) {
      if (letter === "escape") return run(() => edit.cancelPull());
      if (letter === "enter") return run(() => edit.keepPull());
      // Undoing or another tool in the middle of a pull would leave it without its mesh.
      return !["shift", "control", "alt", "meta"].includes(letter);
    }
    if (mod) return letter === "a" ? run(() => edit.pickAll()) : letter === "x" ? run(() => this.editTool("dissolve")) : ["g", "c", "d", "j"].includes(letter);
    if (event.altKey) return letter === "a" ? run(() => edit.pickAll(false)) : letter === "z" ? run(() => edit.xray.set(!edit.xray())) : false;
    if (event.shiftKey) return letter === "n" ? run(() => this.editTool("outwards")) : letter === "d";
    const digit = /^Digit([1-5])$/.exec(event.code);
    if (digit) return run(() => edit.setKind(this.editKinds[Number(digit[1]) - 1].id));
    switch (letter) {
      case "a": return run(() => edit.pickAll());
      case "e": return run(() => this.editTool("extrude"));
      case "i": return run(() => this.editTool("inset"));
      case "f": return run(() => this.editTool("fill"));
      case "j": return run(() => this.editTool("connect"));
      case "m": return run(() => this.editTool("merge-centre"));
      case "p": return run(() => this.editTool("separate"));
      case "v": return run(() => this.editTool("split"));
      case "x": case "delete": case "backspace": return run(() => this.editTool("delete"));
      case "h": return true;
      // As in Blender, only Tab leaves: Escape pressed once too often must not end the work.
      case "escape": return run(() => edit.pickAll(false));
      default: return false;
    }
  }
  private translated(entries: readonly ModelingEntry[]): ContextMenuEntry[] {
    return entries.map(({ named, children, ...entry }) => ({ ...entry, label: named ? entry.label : this.t(entry.label), ...(children ? { children: this.translated(children) } : {}) }));
  }
  /** The right button also moves the view: only a press that stays in place opens the menu. */
  private rightPress: { x: number; y: number; moved: boolean } | null = null;
  private rightAt = -Infinity;
  paneDown(event: PointerEvent, index: number) {
    this.activePane.set(index);
    this.context.set(null);
    this.rightPress = event.button === 2 ? { x: event.clientX, y: event.clientY, moved: false } : null;
  }
  paneMove(event: PointerEvent) {
    const press = this.rightPress;
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) press.moved = true;
  }
  paneUp(event: PointerEvent, index: number) {
    const press = this.rightPress;
    if (event.button !== 2 || !press) return;
    this.rightPress = null;
    this.rightAt = event.timeStamp;
    // Ctrl with the right button is kept for adding points to a mesh, as in Blender.
    if (this.edit.editing() && (event.ctrlKey || event.metaKey)) {
      const target = press.moved ? null : this.views[index]?.penAt(event.clientX, event.clientY, false, true);
      if (target) this.edit.draw(target);
      return;
    }
    if (!press.moved) this.openPane(index, event.clientX, event.clientY);
  }
  /** The menu key or a long press; the event that comes with the right button was answered already. */
  paneContext(event: MouseEvent, index: number) {
    event.preventDefault();
    if (this.rightPress || event.timeStamp - this.rightAt < 500) return;
    this.openPane(index, event.clientX, event.clientY);
  }
  private openPane(index: number, x: number, y: number) {
    // While a tool takes the presses of the view, it keeps them.
    if (this.sketch() || this.edgeTool() || this.featureTool() || !this.modeling.layer()) return;
    if (!this.edit.editing()) this.choosePressed(this.views[index]?.pieceAt(x, y) ?? null);
    this.menu.set(null);
    this.context.set({ x, y });
  }
  /** The piece under the menu is chosen first, unless it is already part of what is chosen. */
  private choosePressed(id: string | null) {
    if (!id || this.modeling.latticeId()) return;
    const chosen = this.modeling.selection();
    if (chosen.includes(id) || chosen.some((item) => withDescendants(this.modeling.scene(), [item]).has(id))) return;
    this.sceneChosen.set(false);
    if (this.modeling.settings().pickWhat === "part") this.modeling.pick(id); else this.modeling.pickAt(id);
  }
  rowContext(event: MouseEvent, id: string) {
    event.preventDefault();
    event.stopPropagation();
    if (!this.modeling.selection().includes(id)) { this.sceneChosen.set(false); this.modeling.pick(id); }
    this.menu.set(null);
    // The menu key has no place of its own: the menu opens under the name.
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect(), keyed = !event.clientX && !event.clientY;
    this.context.set(keyed ? { x: box.left, y: box.bottom } : { x: event.clientX, y: event.clientY });
  }
  /** Runs an entry of the menu, or of Object in the menu bar, if it can be used now. */
  runMenu(id: string) {
    this.context.set(null);
    this.remesh.cancel();
    if (id.startsWith("remesh:")) { this.openRemesh(id.slice(7)); return; }
    if (id === "edit-mesh") { this.toggleEdit(); return; }
    if (this.edit.editing() && EDIT_TOOLS.some((tool) => tool.id === id)) { this.editTool(id as EditTool); return; }
    // The other commands act on whole pieces.
    if (this.edit.editing()) this.edit.leave();
    const modeling = this.modeling, node = modeling.active();
    if (!menuActions(modeling.menu()).some((entry) => entry.id === id && !entry.disabled)) return;
    const [kind, value] = id.split(":");
    switch (kind) {
      case "feature": if (node) { this.sceneChosen.set(false); this.editFeature(node.id, Number(value)); } break;
      case "modifier-on": this.toggleModifier(node!.id, value); break;
      case "modifier-adjust": this.adjustModifier(value); break;
      case "modifier-remove": this.removeModifier(node!.id, value); break;
      case "ffd": this.addLattice(value as LatticeKind); break;
      case "ffd-on": this.latticeOn(node!.id, !node!.deform!.on); break;
      case "ffd-edit": modeling.editLattice(modeling.latticeId() === node!.id ? null : node!.id); break;
      case "ffd-reset": this.latticeReset(node!.id); break;
      case "ffd-apply": void modeling.applyLattice(node!.id); break;
      case "ffd-remove": modeling.removeLattice(node!.id); break;
      case "fillet": case "chamfer": this.openEdges(kind); break;
      case "shell": case "mirror": case "pattern": case "thread": this.openTool(kind); break;
      case "union": case "subtract": case "intersect": void modeling.combine(kind); break;
      case "mesh": void modeling.convertToMesh(); break;
      case "rename": this.startRename(node!.id); break;
      case "duplicate": modeling.duplicate(); break;
      case "group": modeling.group(); break;
      case "unlink": modeling.link(null); break;
      case "frame": this.frame(); break;
      case "visible": case "locked": modeling.toggle(kind); break;
      case "show-all": modeling.showAll(); break;
      case "delete": this.remove(); break;
    }
  }

  /** Deletes what is chosen, as on the page: parts with Direct selection, whole pieces otherwise. */
  remove(): void {
    const { modeling } = this, chosen = modeling.selection(), parts = modeling.parts().filter((part) => chosen.includes(part.id));
    if (parts.length) { void this.edit.removeParts(this.view?.partBodies(parts) ?? []); return; }
    // The points of a box are not things to delete, and the piece must not go in their place.
    if (modeling.latticeId() && modeling.latticeChosen().length) { modeling.message.set("The points of the deformation box cannot be deleted. Press Escape to leave them, and Delete then deletes the piece."); return; }
    modeling.remove();
  }

  // ---- Keys -------------------------------------------------------------------------------------
  /** The keys of Blender for what it has too. Returns whether the key was taken. */
  key(event: KeyboardEvent): boolean {
    if (this.edit.asking()) { if (event.key === "Escape") { this.edit.asking.set(null); return true; } return false; }
    // Delete with the menu of a piece open deletes the piece, as the entry of the menu does.
    if (this.context()) { if (event.key === "Escape" || erases(event)) this.context.set(null); if (!erases(event)) return true; }
    if (this.dialog()) { if (event.key === "Escape") { this.dialog.set(null); return true; } return false; }
    if (this.remesh.tool() && !(event.key === "Tab")) {
      const pressed = (event.target as HTMLElement | null)?.closest?.("button, select");
      if (event.key === "Escape") { this.remesh.cancel(); return true; }
      if (event.key === "Enter" && !pressed) { if (this.remesh.modifies()) this.remesh.keep(); else this.remesh.apply(); return true; }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { this.remesh.cancel(); return true; }
      // The keys that look at the scene go on working; the others would act on what is only being tried.
      if (!/^(Shift|Control|Alt|Meta|f|F|Home|[0-9.])$/.test(event.key)) return !(event.target as HTMLElement | null)?.closest?.("input, select, textarea");
    }
    if (this.edgeTool() && event.key === "Escape") { this.edgeTool.set(null); return true; }
    if (this.featureTool() && event.key === "Escape") { this.featureTool.set(null); return true; }
    // A line being drawn: Enter closes it into a shape, Escape leaves it out and keeps the sketch.
    if (this.sketch()?.path?.length && event.key === "Enter" && !(event.target as HTMLElement | null)?.closest?.("button, input, select")) { this.closeSketchLine(); return true; }
    if (this.sketch()?.path?.length && event.key === "Escape") { this.sketch.set({ ...this.sketch()!, path: [], hover: null }); this.snapMark.set(null); return true; }
    if (this.sketch() && event.key === "Escape") { const sketch = this.sketch()!; this.sketch.set(sketch.stage === "extrude" || sketch.stage === "revolve" ? { ...sketch, stage: "draw" } : null); return true; }
    if (this.sketch() && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && this.sketch()!.rings.length) { this.undoSketchShape(); return true; }
    if (this.edgeTool() && event.key === "Enter" && !(event.target as HTMLElement | null)?.closest?.("button")) { this.applyEdges(); return true; }
    if (this.menu() && event.key === "Escape") { this.menu.set(null); return true; }
    // Escape or Enter end the line, and once more leave the tool.
    if (this.edit.drawing() && (event.key === "Escape" || (event.key === "Enter" && !(event.target as HTMLElement | null)?.closest?.("button, input, select")))) { if (this.edit.lining()) this.edit.endLine(); else this.edit.toggleDrawing(false); return true; }
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('input,textarea,select,[contenteditable="true"]') && (writes(target) || !erases(event))) return false;
    // Tab keeps moving between the controls for a person who goes through them with the keyboard.
    if (event.key === "Tab" && !this.byPointer) return false;
    if (event.key === "Tab") this.byPointer = false;
    if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.altKey && (this.edit.editing() || this.modeling.active()?.shape)) { this.byPointer = true; if (!this.edit.pull()) this.toggleEdit(); return true; }
    if (this.edit.editing() && !this.sketch() && !this.edgeTool() && !this.featureTool()) {
      if (event.key === "Enter" && !this.edit.pull()) return false;
      if (this.editKey(event)) return true;
    }
    const letter = event.key.toLowerCase(), mod = event.ctrlKey || event.metaKey, modeling = this.modeling;
    const run = (action: () => void) => { action(); return true; };
    if (mod) return letter === "g" ? run(() => modeling.group()) : letter === "a" ? run(() => modeling.pickAll()) : false;
    if (event.altKey) return letter === "h" ? run(() => modeling.showAll()) : letter === "p" ? run(() => modeling.link(null)) : false;
    if (event.code.startsWith("Numpad")) {
      const side = { Numpad1: "front", Numpad3: "right", Numpad7: "top", Numpad9: "bottom", Numpad0: "corner" }[event.code];
      if (side) return run(() => this.look(side));
      if (event.code === "Numpad5") return run(() => this.flatten());
      if (event.code === "NumpadDecimal" && event.key !== "Delete") return run(() => this.frame());
    }
    if (event.shiftKey) return letter === "d" ? run(() => modeling.duplicate()) : false;
    switch (letter) {
      case "q": case "w": return run(() => this.setGizmo("select"));
      case "g": return run(() => this.setGizmo("move"));
      case "r": return run(() => this.setGizmo("turn"));
      case "s": return run(() => this.setGizmo("size"));
      case "a": return run(() => modeling.pickAll());
      // A list or a slider that had the focus gives it up, so that Ctrl+Z reaches the editor next.
      case "x": case "delete": case "backspace": return run(() => { if (erases(event)) target?.blur?.(); this.remove(); });
      case "h": return run(() => modeling.toggle("visible"));
      case "f": case ".": return run(() => this.frame());
      case "z": return run(() => this.nextShading());
      case "escape": return run(() => modeling.latticeChosen().length ? modeling.pickLattice([], "set") : modeling.latticeId() ? modeling.editLattice(null) : modeling.partCount() ? modeling.pickParts([], "set") : modeling.pick(null));
      case "f2": return run(() => { const id = modeling.active()?.id; if (id) this.startRename(id); });
      default: return false;
    }
  }
  private nextShading() {
    const pane = this.activePane(), now = this.shadings.findIndex((item) => item.id === this.modeling.paneShading(pane));
    this.modeling.setShading(pane, this.shadings[(now + 1) % this.shadings.length].id);
  }

  // ---- Views ------------------------------------------------------------------------------------
  /** Looks from a side, as the numbers of Blender do: from a side without perspective, from a corner with it. */
  look(side: string) {
    const pane = this.activePane(), view = this.view?.framing(this.modeling.selection(), SIDES[side].from);
    if (pane === this.modeling.layout().main && this.modeling.scene().view.camera) this.modeling.lookThrough(null);
    this.modeling.paneView(pane, { ...(view ?? {}), camera: null, orthographic: side !== "corner" });
    this.modeling.renamePane(pane, SIDE_NAMES[side]);
    this.menu.set(null);
  }
  /** Opens the quick views of a pane from its name. */
  paneMenu(index: number, event: MouseEvent) { this.activePane.set(index); this.openMenu("views", event); }
  /** Looks through a camera of the scene in the view in use. */
  paneCamera(id: string) {
    const pane = this.activePane(), camera = nodeOf(this.modeling.scene(), id);
    if (pane === this.modeling.layout().main) this.modeling.lookThrough(id); else this.modeling.paneView(pane, { camera: id });
    if (camera) this.modeling.renamePane(pane, camera.name);
    this.menu.set(null);
  }
  frame() { const view = this.view?.framing(this.modeling.selection()); if (view) this.modeling.paneView(this.activePane(), { ...view, camera: null }); }
  flatten() { const pane = this.modeling.layout().panes[this.activePane()]; if (pane) { this.modeling.paneView(this.activePane(), { orthographic: !pane.view.orthographic }); if (pane.name === "Perspective" && !pane.view.orthographic) this.modeling.renamePane(this.activePane(), "Parallel"); else if (pane.name === "Parallel") this.modeling.renamePane(this.activePane(), "Perspective"); } }
  /** The view a pane shows: the main one shows the view of the scene, which may be a camera. */
  paneView(index: number) { const layout = this.modeling.layout(); return index === layout.main ? this.modeling.scene().view : layout.panes[index].view; }
  /** The gizmo of a pane turns its view; looking through a camera, it leaves the camera first. */
  turnPane(index: number, view: View3D) {
    this.activePane.set(index);
    if (index === this.modeling.layout().main && this.modeling.scene().view.camera) this.modeling.lookThrough(null);
    this.modeling.paneView(index, { ...view, camera: null });
  }
  /**
   * Rounding or bevelling opens in the panel, as a CAD program does, so that edges are chosen in
   * the view meanwhile: a press on an edge takes it, a second one gives it back, none means all.
   */
  readonly edgeTool = signal<{ type: "fillet" | "chamfer"; id: string; points: number[]; editing?: number } | null>(null);
  /** Hollowing, mirroring and repeating a part, each in the panel as a CAD program shows them. */
  readonly featureTool = signal<
    | { kind: "shell"; id: string; points: number[]; thickness: number; editing?: number }
    | { kind: "mirror"; id: string; plane: "x" | "y" | "z" | "face"; face: SketchPlane | null; editing?: number }
    | { kind: "pattern"; id: string; mode: "linear" | "circular"; axis: "x" | "y" | "z"; count: number; step: number; editing?: number }
    | { kind: "gear"; id: string; teeth: number; module: number; pressureAngle: number; width: number; bore: number; editing?: number }
    | { kind: "thread"; id: string; points: number[]; pitch: number; length: number; external: boolean; turn: "right" | "left"; editing?: number }
    | null>(null);
  readonly axisNames: readonly { id: "x" | "y" | "z"; label: string }[] = [{ id: "x", label: "X" }, { id: "y", label: "Y" }, { id: "z", label: "Z" }];
  private static readonly AXES: Record<"x" | "y" | "z", Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  /** A feature made new, or the one being edited put back in its place with its name. */
  private async commitFeature(id: string, feature: Feature3D, editing?: number) {
    const shape = nodeOf(this.modeling.scene(), id)?.shape;
    if (editing === undefined || shape?.type !== "part" || !shape.features[editing]) { await this.modeling.addFeature(id, feature); return; }
    const features = [...shape.features], old = features[editing];
    features[editing] = { ...feature, id: old.id, name: old.name, suppressed: old.suppressed } as Feature3D;
    await this.modeling.editPart(id, features);
  }
  private closeTools() { this.remesh.cancel(); this.edgeTool.set(null); this.sketch.set(null); this.featureTool.set(null); this.menu.set(null); this.modeling.message.set(""); this.sceneChosen.set(false); }
  openTool(kind: "shell" | "mirror" | "pattern" | "gear" | "thread") {
    const node = this.modeling.active(), scale = this.unitScale();
    if (kind === "gear") { this.closeTools(); this.featureTool.set({ kind, id: "", teeth: 24, module: +(0.02 * scale).toFixed(4), pressureAngle: 20, width: +(0.1 * scale).toFixed(4), bore: +(0.1 * scale).toFixed(4) }); return; }
    if (!node?.shape) return;
    if (this.bentNow(node)) return;
    this.closeTools();
    if (kind === "thread") { this.featureTool.set({ kind, id: node.id, points: [], pitch: +(0.05 * scale).toFixed(4), length: +(0.3 * scale).toFixed(4), external: true, turn: "right" }); return; }
    this.featureTool.set(kind === "shell" ? { kind, id: node.id, points: [], thickness: +(0.05 * this.unitScale()).toFixed(4) } : kind === "mirror" ? { kind, id: node.id, plane: "x", face: null } : { kind, id: node.id, mode: "linear", axis: "x", count: 3, step: +(1.2 * this.unitScale()).toFixed(4) });
  }
  patchTool(patch: object) { const tool = this.featureTool(); if (tool) this.featureTool.set({ ...tool, ...patch } as never); }
  /** A face pressed while hollowing opens it, a second press closes it again; while mirroring it gives the plane. */
  private toolFace(point: Vec3, normal: Vec3) {
    const tool = this.featureTool();
    if (tool?.kind === "shell") {
      const near = Array.from({ length: tool.points.length / 3 }, (_, i) => i).find((i) => Math.hypot(...tool.points.slice(i * 3, i * 3 + 3).map((value, axis) => value - point[axis])) < 1e-3);
      this.featureTool.set({ ...tool, points: near === undefined ? [...tool.points, ...point] : [...tool.points.slice(0, near * 3), ...tool.points.slice(near * 3 + 3)] });
    } else if (tool?.kind === "mirror" && tool.plane === "face") this.featureTool.set({ ...tool, face: facePlane(point, normal) });
  }
  async applyTool() {
    const tool = this.featureTool();
    if (!tool) return;
    let feature: Feature3D;
    if (tool.kind === "shell") {
      const thickness = tool.thickness / this.unitScale();
      if (!tool.points.length || !thickness) return;
      feature = { id: crypto.randomUUID(), name: "Shell", suppressed: false, type: "shell", faces: { points: tool.points }, thickness };
    } else if (tool.kind === "gear") {
      const scale = this.unitScale();
      try {
        const gear = gearFeature({ id: crypto.randomUUID(), name: "Gear", teeth: Math.round(tool.teeth), module: tool.module / scale, pressureAngle: tool.pressureAngle, bore: tool.bore / scale / 2, width: tool.width / scale, plane: FLOOR_PLANE });
        this.featureTool.set(null);
        await this.modeling.addPart("Gear " + Math.round(tool.teeth), [gear]);
      } catch (error) { this.modeling.message.set(error instanceof RangeError ? "These sizes do not make a gear: check the teeth, the module and the bore." : "The gear could not be made."); }
      return;
    } else if (tool.kind === "thread") {
      const scale = this.unitScale();
      if (tool.points.length !== 3 || !(tool.pitch > 0) || !(tool.length > 0)) return;
      feature = { id: crypto.randomUUID(), name: tool.external ? "Screw thread" : "Nut thread", suppressed: false, type: "thread", edges: { kind: "picked", points: tool.points }, pitch: tool.pitch / scale, length: tool.length / scale, external: tool.external, turn: tool.turn };
    } else if (tool.kind === "mirror") {
      const plane = tool.plane === "face" ? tool.face : facePlane([0, 0, 0], ModelingComponent.AXES[tool.plane]);
      if (!plane) return;
      feature = { id: crypto.randomUUID(), name: "Mirror", suppressed: false, type: "mirror", plane };
    } else {
      if (!(tool.count >= 2) || !tool.step) return;
      feature = { id: crypto.randomUUID(), name: "Pattern", suppressed: false, type: "pattern", mode: tool.mode, direction: ModelingComponent.AXES[tool.axis], point: [0, 0, 0], count: Math.round(tool.count), step: tool.mode === "linear" ? tool.step / this.unitScale() : tool.step };
    }
    this.featureTool.set(null);
    await this.commitFeature(tool.id, feature, tool.editing);
  }
  /** A feature of the list opened again in its panel, to change it in its place. */
  editFeature(id: string, editing: number) {
    const shape = nodeOf(this.modeling.scene(), id)?.shape;
    const feature = shape?.type === "part" ? shape.features[editing] : undefined;
    if (!feature || feature.type === "body") return;
    this.closeTools();
    const scale = this.unitScale();
    switch (feature.type) {
      case "extrude": case "revolve": {
        const rings = feature.profile.flatMap((outline) => [outline.points, ...outline.holes]);
        this.extrudeHow.set(feature.operation === "remove" ? "cut" : feature.operation);
        if (feature.type === "extrude") { this.extrudeDepth.set(+(Math.max(feature.depth, feature.back) * scale).toFixed(4)); this.symmetric.set(feature.symmetric); this.throughAll.set(false); }
        else { this.revolveAxis.set(feature.axis); this.revolveAngle.set(feature.angle); }
        this.sketch.set({ id, stage: feature.type, plane: feature.plane, rings, draft: null, start: null, editing });
        break;
      }
      case "fillet": case "chamfer":
        this.edgeSize.set(+((feature.type === "fillet" ? feature.radius : feature.distance) * scale).toFixed(4));
        this.edgeTool.set({ type: feature.type, id, points: feature.edges.kind === "picked" ? [...feature.edges.points] : [], editing });
        break;
      case "shell": this.featureTool.set({ kind: "shell", id, points: [...feature.faces.points], thickness: +(feature.thickness * scale).toFixed(4), editing }); break;
      case "mirror": this.featureTool.set({ kind: "mirror", id, plane: "face", face: feature.plane, editing }); break;
      case "thread": {
        this.featureTool.set({ kind: "thread", id, points: [...feature.edges.points], pitch: +(feature.pitch * scale).toFixed(4), length: +(feature.length * scale).toFixed(4), external: feature.external, turn: feature.turn, editing });
        break;
      }
      case "pattern": {
        const axis = (["x", "y", "z"] as const).find((name) => ModelingComponent.AXES[name].every((value, at) => Math.abs(value - feature.direction[at]) < 1e-9)) ?? "x";
        this.featureTool.set({ kind: "pattern", id, mode: feature.mode, axis, count: feature.count, step: feature.mode === "linear" ? +(feature.step * scale).toFixed(4) : feature.step, editing });
        break;
      }
    }
  }
  openEdges(kind: "fillet" | "chamfer") {
    const node = this.modeling.active();
    if (!node?.shape) return;
    if (this.bentNow(node)) return;
    this.closeTools();
    this.edgeSize.set(+(0.05 * this.unitScale()).toFixed(4));
    this.edgeTool.set({ type: kind, id: node.id, points: [] });
  }
  // ---- Sketches on faces, extruded or revolved (SC-0177) ------------------------------------------
  /**
   * A sketch as a CAD program opens one: a face is chosen, the view looks straight at it, shapes
   * are drawn on its plane, and the sketch is extruded out to add, in to cut, or revolved.
   */
  readonly sketch = signal<{ id: string; stage: "face" | "draw" | "extrude" | "revolve"; plane: SketchPlane | null; rings: Ring[]; draft: Ring | null; start: [number, number] | null; editing?: number;
    /** Edges of the face, as segments of the plane, and its middle: what drawn points snap to besides the sketch. */
    edges?: Segment[]; centre?: [number, number] | null;
    /** A shape being moved: which one, where it was, and the corner that snaps. */
    grab?: { index: number; ring: Ring; from: [number, number]; anchor: [number, number] } | null;
    /** A line drawn point by point and not yet closed, and where the pointer is, for its next segment (SC-0182). */
    path?: number[]; hover?: [number, number] | null;
    /** The first section of a loft, while its end is drawn on a plane further along the normal (SC-0181). */
    loftBase?: { plane: SketchPlane; ring: Ring } | null } | null>(null);
  readonly loftDistance = signal(0.2);
  readonly loftRuled = signal(false);
  /** Starts a loft from the one shape drawn: it stays as the first section and the end is drawn further along. */
  startLoft() {
    const sketch = this.sketch();
    if (!sketch?.plane || sketch.rings.length !== 1) return;
    const base = { plane: sketch.plane, ring: sketch.rings[0] }, distance = this.loftDistance() / this.unitScale();
    this.sketch.set({ ...sketch, loftBase: base, plane: this.shifted(base.plane, distance), rings: [], draft: null, start: null });
  }
  /** The end plane moved to a distance typed in the unit of the workspace. */
  setLoftDistance(event: Event) {
    const sketch = this.sketch(), value = this.typed(event, -1e6, 1e6);
    if (!sketch?.loftBase || value === null || !value) return;
    this.loftDistance.set(value);
    this.sketch.set({ ...sketch, plane: this.shifted(sketch.loftBase.plane, value / this.unitScale()) });
  }
  cancelLoft() {
    const sketch = this.sketch();
    if (sketch?.loftBase) this.sketch.set({ ...sketch, plane: sketch.loftBase.plane, rings: [sketch.loftBase.ring], loftBase: null, draft: null, start: null });
  }
  private shifted(plane: SketchPlane, distance: number): SketchPlane {
    return { ...plane, origin: plane.origin.map((value, axis) => value + plane.normal[axis] * distance) as Vec3 };
  }
  async applyLoft() {
    const sketch = this.sketch(), base = sketch?.loftBase;
    if (!sketch?.plane || !base || sketch.rings.length !== 1) return;
    const how = this.extrudeHow(), operation: Operation = how === "add" ? "add" : how === "cut" ? "remove" : how;
    const feature: Feature3D = { id: crypto.randomUUID(), name: "Loft", suppressed: false, type: "loft", sections: [{ plane: base.plane, points: [...base.ring] }, { plane: sketch.plane, points: [...sketch.rings[0]] }], ruled: this.loftRuled(), operation };
    this.sketch.set(null);
    await this.commitFeature(sketch.id, feature, sketch.editing);
  }
  readonly sketchShape = signal<"rectangle" | "circle" | "polygon" | "line" | "move">("rectangle");
  /** The kinds of point a sketch snaps to, each switched on or off with its icon. */
  readonly snapKinds = signal<ReadonlySet<SnapKind>>(new Set(SNAP_KINDS));
  readonly snapMark = signal<{ point: Vec3; kind: SnapKind } | null>(null);
  readonly snapIcons: readonly { id: SnapKind; label: string }[] = [{ id: "vertex", label: "Snap to corners and ends" }, { id: "midpoint", label: "Snap to middles" }, { id: "intersection", label: "Snap to crossings" }, { id: "centre", label: "Snap to centres of circles and of the face" }, { id: "tangent", label: "Snap circles tangent to sides" }];
  toggleSnap(kind: SnapKind) { this.snapKinds.update((kinds) => { const next = new Set(kinds); if (!next.delete(kind)) next.add(kind); return next; }); }
  readonly polygonSides = signal(6);
  readonly extrudeDepth = signal(0.2);
  readonly extrudeHow = signal<"add" | "cut" | "intersect" | "new">("add");
  readonly throughAll = signal(false);
  readonly symmetric = signal(false);
  readonly revolveAxis = signal<"x" | "y">("y");
  readonly revolveAngle = signal(360);
  readonly sketchShapes: readonly { id: "rectangle" | "circle" | "polygon" | "line" | "move"; label: string; icon: string }[] = [{ id: "rectangle", label: "Rectangle", icon: "sketch-rectangle" }, { id: "circle", label: "Circle", icon: "sketch-circle" }, { id: "polygon", label: "Polygon", icon: "sketch-polygon" }, { id: "line", label: "Lines", icon: "sketch-line" }, { id: "move", label: "Move a shape", icon: "sketch-move" }];
  /** Closes the line being drawn into a shape, as Enter does; a line without area is dropped. */
  closeSketchLine() {
    const sketch = this.sketch();
    if (!sketch?.path?.length) return;
    const ring = closePath(sketch.path);
    this.sketch.set({ ...sketch, path: [], hover: null, rings: ring ? [...sketch.rings, ring] : sketch.rings });
    this.snapMark.set(null);
  }
  readonly extrudeKinds: readonly { id: "add" | "cut" | "intersect" | "new"; label: string; icon: string }[] = [{ id: "add", label: "Add", icon: "union" }, { id: "cut", label: "Cut", icon: "subtract" }, { id: "intersect", label: "Intersect", icon: "intersect" }, { id: "new", label: "New part", icon: "part-3d" }];
  /** A bent piece shows a shape its features do not have: tools that pick on it wait until the deformation is applied or off (SC-0186). */
  private bentNow(node: Node3D): boolean {
    if (acting(node.modifiers, false).length) { this.modeling.message.set("Apply or turn off the modifiers of the piece first."); return true; }
    if (!node.deform?.on) return false;
    this.modeling.message.set("Apply or turn off the free-form deformation of the piece first.");
    return true;
  }
  openSketch() {
    const node = this.modeling.active();
    if (!node?.shape) return;
    if (this.bentNow(node)) return;
    this.closeTools();
    this.extrudeDepth.set(+(0.2 * this.unitScale()).toFixed(4));
    this.sketch.set({ id: node.id, stage: "face", plane: null, rings: [], draft: null, start: null });
  }
  /** A face was pressed: the sketch opens on its plane and the view looks straight at it, without perspective. */
  chooseFace(point: Vec3, normal: Vec3) {
    const sketch = this.sketch();
    if (!sketch || sketch.stage !== "face") return;
    const plane = facePlane(point, normal), flat = this.view?.planeEdges(sketch.id, plane.origin, plane.normal) ?? [];
    const edges: Segment[] = [];
    for (let at = 0; at + 5 < flat.length; at += 6) edges.push([...toPlane(plane, flat.slice(at, at + 3) as Vec3), ...toPlane(plane, flat.slice(at + 3, at + 6) as Vec3)] as Segment);
    // The middle of the face: the middle of the corners of its edges.
    const centre: [number, number] | null = edges.length ? [edges.reduce((sum, [a, , c]) => sum + a + c, 0) / (edges.length * 2), edges.reduce((sum, [, b, , d]) => sum + b + d, 0) / (edges.length * 2)] : null;
    this.sketch.set({ ...sketch, stage: "draw", plane, edges, centre });
    const view = this.view?.faceView(sketch.id, plane.origin, plane.normal);
    if (view) this.modeling.paneView(this.activePane(), { ...view, camera: null, orthographic: true });
  }
  /**
   * Drawing on the plane: a press starts a shape, moving shapes it and the release keeps it.
   * Points snap, within a few pixels, to corners, middles, crossings and centres of the sketch
   * and of the face, and a circle to a side it touches. The Move tool drags a whole shape.
   */
  sketchAt(phase: "down" | "move" | "up", point: Vec3, shift = false) {
    const sketch = this.sketch();
    if (!sketch?.plane || sketch.stage !== "draw") return;
    const plane = sketch.plane, raw = toPlane(plane, point), reach = 10 * (this.view?.unitsPerPixel(sketch.id, point) ?? 0.01), kinds = this.snapKinds();
    const others = sketch.grab ? sketch.rings.filter((_, index) => index !== sketch.grab!.index) : sketch.rings;
    const targets = snapTargets(others, sketch.edges ?? [], sketch.centre ?? null, kinds);
    // The points of a line being drawn are corners too: its first one closes it.
    const open = sketch.path ?? [];
    if (kinds.has("vertex")) for (let i = 0; i < open.length; i += 2) targets.push({ at: [open[i], open[i + 1]], kind: "vertex" });
    const snapped = (at: [number, number]): [number, number] => { const hit = snapTo(at, targets, reach); this.snapMark.set(hit ? { point: fromPlane(plane, ...hit.at), kind: hit.kind } : null); return hit ? hit.at : at; };
    const shape = this.sketchShape();
    if (shape === "move") {
      if (phase === "down") {
        const index = ringAt(sketch.rings, raw, reach);
        if (index === null) return;
        const ring = sketch.rings[index];
        let anchor: [number, number] = [ring[0], ring[1]], gap = Infinity;
        for (let i = 0; i < ring.length; i += 2) { const d = Math.hypot(ring[i] - raw[0], ring[i + 1] - raw[1]); if (d < gap) { gap = d; anchor = [ring[i], ring[i + 1]]; } }
        this.sketch.set({ ...sketch, grab: { index, ring, from: raw, anchor } });
        return;
      }
      const grab = sketch.grab;
      if (!grab) { snapped(raw); return; }
      // The corner nearest to the press snaps; the shape moves with it.
      const moved = snapped([grab.anchor[0] + raw[0] - grab.from[0], grab.anchor[1] + raw[1] - grab.from[1]]);
      const rings = sketch.rings.map((ring, index) => (index === grab.index ? moveRing(grab.ring, moved[0] - grab.anchor[0], moved[1] - grab.anchor[1]) : ring));
      this.sketch.set({ ...sketch, rings, grab: phase === "up" ? null : grab });
      if (phase === "up") this.snapMark.set(null);
      return;
    }
    // With Shift, a segment of a line keeps to multiples of 45 degrees from the last corner.
    const last: [number, number] | null = shape === "line" && shift && open.length ? [open[open.length - 2], open[open.length - 1]] : null;
    const at = last ? constrain45(last, raw) : snapped(raw);
    if (last) this.snapMark.set(null);
    if (shape === "line") {
      if (phase === "move") { this.sketch.set({ ...sketch, hover: at }); return; }
      if (phase !== "down") return;
      const next = addPathPoint(open, at, reach);
      this.sketch.set({ ...sketch, path: next.path, hover: next.path.length ? at : null, rings: next.ring ? [...sketch.rings, next.ring] : sketch.rings });
      if (!next.path.length) this.snapMark.set(null);
      return;
    }
    if (phase === "down") { this.sketch.set({ ...sketch, start: at, draft: null }); return; }
    if (!sketch.start) return;
    const start = sketch.start;
    let ring: Ring;
    if (shape === "circle") {
      let radius = Math.hypot(at[0] - start[0], at[1] - start[1]);
      const touch = kinds.has("tangent") && !this.snapMark() ? tangentRadius(start, radius, [...(sketch.edges ?? []), ...sketch.rings.flatMap(ringSides)], reach) : null;
      if (touch !== null) {
        radius = touch;
        const angle = Math.atan2(raw[1] - start[1], raw[0] - start[0]);
        this.snapMark.set({ point: fromPlane(plane, start[0] + Math.cos(angle) * radius, start[1] + Math.sin(angle) * radius), kind: "tangent" });
      }
      ring = circle(start, radius);
    } else ring = shape === "rectangle" ? rectangle(start, at) : polygon(start, at, this.polygonSides());
    if (phase === "move") { this.sketch.set({ ...sketch, draft: ring }); return; }
    this.snapMark.set(null);
    this.sketch.set({ ...sketch, start: null, draft: null, rings: usable(ring) ? [...sketch.rings, ring] : sketch.rings });
  }
  // ---- The arrow and preview of an extrusion -----------------------------------------------------
  /** Where the extrusion goes along the normal of the sketch, from the operation, the depth and the toggles. */
  private extrudeRange(): { from: number; to: number; arrow: number } {
    const depth = this.extrudeDepth() / this.unitScale(), how = this.extrudeHow(), inward = how === "cut" || how === "intersect";
    if (this.symmetric()) return { from: -depth / 2, to: depth / 2, arrow: depth / 2 };
    if (inward && this.throughAll() && how === "cut") { const box = this.view?.bounds(this.sketch()?.id ?? ""), size = box ? Math.hypot(...box.max.map((value, axis) => value - box.min[axis])) : 2; return { from: -(size * 2 + 1), to: 0, arrow: -Math.max(depth, size / 4) }; }
    return inward ? { from: -depth, to: 0, arrow: -depth } : { from: 0, to: depth, arrow: depth };
  }
  /** The arrow was dragged: its distance along the normal becomes the depth, in the unit of the workspace. */
  dragDepth(value: number) {
    const how = this.extrudeHow(), inward = how === "cut" || how === "intersect", depth = Math.max(0.001, this.symmetric() ? Math.abs(value) * 2 : inward ? -value : value);
    if (this.throughAll()) this.throughAll.set(false);
    this.extrudeDepth.set(+(depth * this.unitScale()).toFixed(4));
  }
  extrudePreview() {
    const sketch = this.sketch();
    if (!sketch?.plane || sketch.stage !== "extrude" || !sketch.rings.length) return null;
    let cu = 0, cv = 0, n = 0;
    for (const ring of sketch.rings) for (let i = 0; i < ring.length; i += 2) { cu += ring[i]; cv += ring[i + 1]; n++; }
    return { id: sketch.id, plane: sketch.plane, outlines: sketchOutlines(sketch.rings), base: fromPlane(sketch.plane, cu / n, cv / n), ...this.extrudeRange() };
  }
  /** The sketch as segments in the coordinates of the shape, for the view to draw. */
  sketchLines(): number[] {
    const sketch = this.sketch();
    if (!sketch?.plane) return [];
    const out: number[] = [];
    const draw = (plane: SketchPlane, ring: Ring) => { for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; out.push(...fromPlane(plane, ring[i], ring[i + 1]), ...fromPlane(plane, ring[j], ring[j + 1])); } };
    for (const ring of [...sketch.rings, ...(sketch.draft ? [sketch.draft] : [])]) draw(sketch.plane, ring);
    // The first section of a loft stays in sight while its end is drawn.
    if (sketch.loftBase) draw(sketch.loftBase.plane, sketch.loftBase.ring);
    // A line being drawn stays open, with a segment to the pointer for the next point.
    const open = [...(sketch.path ?? []), ...(sketch.path?.length && sketch.hover ? sketch.hover : [])];
    for (let i = 0; i + 3 < open.length; i += 2) out.push(...fromPlane(sketch.plane, open[i], open[i + 1]), ...fromPlane(sketch.plane, open[i + 2], open[i + 3]));
    return out;
  }
  // ---- Measures and drawings of the page in a sketch ---------------------------------------------
  /** Each shape of the sketch with what it measures, in the unit of the workspace, for the panel. */
  sketchSizes(): { index: number; size: RingSize }[] { return (this.sketch()?.rings ?? []).map((ring, index) => ({ index, size: ringSize(ring) })); }
  /** A measure of a shape typed in the panel: the shape takes it at once. */
  setShapeSize(index: number, key: "diameter" | "width" | "height", event: Event) {
    const sketch = this.sketch(), value = this.typed(event, 0, 1e6);
    if (!sketch || value === null || !(value > 0)) return;
    const size = ringSize(sketch.rings[index]), metres = value / this.unitScale();
    const next: RingSize = size.kind === "circle" ? { kind: "circle", diameter: metres } : { ...size, [key]: metres };
    this.sketch.set({ ...sketch, rings: sketch.rings.map((ring, at) => (at === index ? resizeRing(ring, next) : ring)) });
  }
  removeShape(index: number) { const sketch = this.sketch(); if (sketch) this.sketch.set({ ...sketch, rings: sketch.rings.filter((_, at) => at !== index) }); }
  /** The measures written in the view beside each shape. */
  sketchLabels(): { point: Vec3; text: string }[] {
    const sketch = this.sketch(), unit = this.modeling.settings().unit, scale = this.unitScale();
    if (!sketch?.plane || sketch.stage !== "draw") return [];
    return sketch.rings.flatMap((ring) => sizeLabels(ring).map((label, at) => ({ point: fromPlane(sketch.plane!, ...label.at), text: (ringSize(ring).kind === "circle" ? "Ø " : "") + +(label.value * scale).toFixed(3) + " " + unit + (at > 1 ? "" : "") })));
  }
  openPageForSketch() { this.drawingSize.set(+(0.5 * this.unitScale()).toFixed(4)); this.openDialog("sketchDrawing"); }
  /** Drawings of the page become shapes of the sketch, centred where it was opened, their longest side as asked. */
  private addPageToSketch(): boolean {
    const sketch = this.sketch(), layers = this.editor.document().layers.filter((layer) => this.chosenDrawings().includes(layer.id));
    const place = drawingScale(layers, this.drawingSize() / this.unitScale()), outlines = place ? drawingOutlines(layers, place) : [];
    if (!sketch?.plane || !outlines.length) { this.modeling.message.set("Choose closed shapes; turn text into outlines first."); return false; }
    this.sketch.set({ ...sketch, rings: [...sketch.rings, ...outlines.flatMap((outline) => [outline.points, ...outline.holes])] });
    return true;
  }
  undoSketchShape() { const sketch = this.sketch(); if (sketch) this.sketch.set({ ...sketch, rings: sketch.rings.slice(0, -1) }); }
  /** Extrudes the sketch: out of the face to add, into it to cut, or both ways alike. */
  async applyExtrude() {
    const sketch = this.sketch(), depth = this.extrudeDepth() / this.unitScale();
    if (!sketch?.plane || !sketch.rings.length || !(depth > 0)) return;
    const how = this.extrudeHow(), box = this.view?.bounds(sketch.id), size = box ? Math.hypot(...box.max.map((value, axis) => value - box.min[axis])) : 10;
    const all = this.throughAll() && how === "cut", reach = all ? size * 2 + 1 : depth;
    const operation: Operation = how === "add" ? "add" : how === "cut" ? "remove" : how;
    const inward = how === "cut" || how === "intersect";
    const feature: Feature3D = { id: crypto.randomUUID(), name: how === "cut" ? "Cut" : "Extrude", suppressed: false, type: "extrude", plane: sketch.plane, profile: sketchOutlines(sketch.rings),
      depth: this.symmetric() ? reach : inward ? 0 : reach, back: this.symmetric() ? 0 : inward ? reach : 0, symmetric: this.symmetric(), draft: 0, operation };
    if (!feature.profile.length) return;
    this.sketch.set(null);
    await this.commitFeature(sketch.id, feature, sketch.editing);
  }
  async applyRevolve() {
    const sketch = this.sketch(), angle = this.revolveAngle();
    if (!sketch?.plane || !sketch.rings.length || !(angle > 0)) return;
    const how = this.extrudeHow(), operation: Operation = how === "add" ? "add" : how === "cut" ? "remove" : how;
    const feature: Feature3D = { id: crypto.randomUUID(), name: "Revolve", suppressed: false, type: "revolve", plane: sketch.plane, profile: sketchOutlines(sketch.rings), axis: this.revolveAxis(), angle: Math.min(360, angle), operation };
    this.sketch.set(null);
    await this.commitFeature(sketch.id, feature, sketch.editing);
  }
  chooseEdge(point: Vec3) {
    const tool = this.edgeTool();
    if (!tool) return;
    const points = tool.points, at = Array.from({ length: points.length / 3 }, (_, i) => i).find((i) => this.view?.sameEdge(tool.id, point, points.slice(i * 3, i * 3 + 3) as Vec3));
    this.edgeTool.set({ ...tool, points: at === undefined ? [...points, ...point] : [...points.slice(0, at * 3), ...points.slice(at * 3 + 3)] });
  }
  applyEdges() {
    const tool = this.edgeTool(), size = this.edgeSize() / this.unitScale();
    if (!tool || !(size > 0)) return;
    this.edgeTool.set(null);
    const edges: EdgeQuery = tool.points.length ? { kind: "picked", points: tool.points } : { kind: "all" };
    if (tool.editing !== undefined) { void this.commitFeature(tool.id, tool.type === "fillet" ? { id: "", name: "", suppressed: false, type: "fillet", edges, radius: size } : { id: "", name: "", suppressed: false, type: "chamfer", edges, distance: size }, tool.editing); return; }
    void this.modeling.edges(tool.type, size, edges);
  }
  // ---- The features of a part, as a CAD program lists them -----------------------------------------
  featureIcon(feature: Feature3D) { return { body: "cube", fillet: "fillet", chamfer: "chamfer", extrude: "extrude", revolve: "rotate-3d", shell: "cube", mirror: "mirror", pattern: "duplicate", thread: "thread-3d", loft: "loft-3d" }[feature.type] ?? "cube"; }
  featureSize(feature: Feature3D): { label: string; value: number } | null {
    return feature.type === "fillet" ? { label: "Radius", value: feature.radius } : feature.type === "chamfer" ? { label: "Distance", value: feature.distance }
      : feature.type === "extrude" ? { label: "Depth", value: Math.max(feature.depth, feature.back) } : feature.type === "shell" ? { label: "Thickness", value: feature.thickness } : null;
  }
  featureError(id: string, feature: string): string | null {
    const error = this.modeling.partErrors()[id]?.find((item) => item.feature === feature);
    return error ? FEATURE_ERRORS[error.code] ?? "This step could not be built." : null;
  }
  private features(id: string): Feature3D[] | null { const shape = nodeOf(this.modeling.scene(), id)?.shape; return shape?.type === "part" ? [...shape.features] : null; }
  setFeatureSize(id: string, at: number, event: Event) {
    const features = this.features(id), value = this.typed(event, 0, 1e6);
    if (!features || value === null || !(value > 0)) return;
    const metres = value / this.unitScale(), feature = features[at];
    features[at] = feature.type === "fillet" ? { ...feature, radius: metres } : feature.type === "chamfer" ? { ...feature, distance: metres } : feature.type === "extrude" ? (feature.back > feature.depth && !feature.symmetric ? { ...feature, back: metres } : { ...feature, depth: metres }) : feature.type === "shell" ? { ...feature, thickness: metres } : feature;
    void this.modeling.editPart(id, features);
  }
  toggleFeature(id: string, at: number) { const features = this.features(id); if (features && at > 0) { features[at] = { ...features[at], suppressed: !features[at].suppressed }; void this.modeling.editPart(id, features); } }
  removeFeature(id: string, at: number) { const features = this.features(id); if (features && at > 0) { features.splice(at, 1); void this.modeling.editPart(id, features); } }
  chooseScene() { this.sceneChosen.set(true); this.modeling.pick(null); }
  /** The view or the camera the page shows: "pane:1" or "camera:<id>". */
  pageChoice(id: string, value: string) {
    const [kind, rest] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
    this.modeling.showOnPage(id, kind === "pane" ? { pane: Number(rest) } : { camera: rest });
  }
  /** The name of a pane as it is shown. */
  paneName(index: number) { return this.t(this.modeling.layout().panes[index]?.name ?? "Perspective"); }
  through(id: string | null) { this.modeling.lookThrough(id); this.menu.set(null); }
  readonly cameras = computed(() => this.modeling.scene().nodes.filter((node) => node.camera));
  addCamera() {
    const view = this.modeling.layout().panes[this.activePane()]?.view ?? this.modeling.scene().view, stage = this.view?.stage;
    if (stage) { const camera = cameraOf(view, stage, 1); this.modeling.addCamera({ position: camera.position.toArray(), rotation: [camera.quaternion.x, camera.quaternion.y, camera.quaternion.z, camera.quaternion.w] }); }
    this.menu.set(null);
  }

  // ---- Menus and dialogs ------------------------------------------------------------------------
  openMenu(id: string, event: MouseEvent) {
    if (this.menu() === id) { this.menu.set(null); return; }
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect(), wide = window.innerWidth;
    this.menuPlace.set({ x: Math.max(8, Math.min(wide - 240, box.left > wide / 2 ? box.right - 230 : box.right + 6)), y: Math.max(8, Math.min(window.innerHeight - 330, box.top)) });
    this.menu.set(id);
  }
  openDialog(kind: "extrude" | "lathe" | "sweep" | "texture" | "export" | "picture" | "sketchDrawing") {
    this.menu.set(null);
    this.modeling.message.set("");
    this.chosenDrawings.set(this.editor.selectedLayers().filter((layer) => !layer.scene3d).map((layer) => layer.id));
    this.dialog.set(kind);
  }
  chooseDrawing(id: string) { this.chosenDrawings.update((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id])); }
  applyDialog() {
    const kind = this.dialog(), material = this.modeling.material();
    if (kind === "texture") { if (material) void this.modeling.setMapFromPage(material.id, this.slot, this.chosenDrawings()); }
    else if (kind === "export") void (this.exportFormat() === ("step" as ExportFormat) ? this.modeling.exportStep() : this.modeling.exportFile(this.exportFormat(), this.exportChosen()));
    else if (kind === "picture") void this.modeling.pictureFromPage(this.chosenDrawings());
    else if (kind === "sketchDrawing") { if (!this.addPageToSketch()) return; }
    else if (kind === "fillet" || kind === "chamfer") { if (!(this.edgeSize() > 0)) return; void this.modeling.edges(kind, this.edgeSize() / this.unitScale()); }
    else if (kind && !this.modeling.fromDrawing(kind, this.chosenDrawings(), this.axis())) return;
    this.dialog.set(null);
  }
  pickModel() { this.menu.set(null); this.modelFile?.nativeElement.click(); }
  readModel(event: Event) { const field = event.target as HTMLInputElement, file = field.files?.[0]; field.value = ""; if (file) void this.modeling.importFile(file); }
  dropModel(event: DragEvent) { event.preventDefault(); void this.bring(filesOf(event.dataTransfer), event); }
  /** Files dropped or pasted: pictures go to planes of the scene, where they fall, and the rest are read as 3D files. */
  async bring(files: readonly File[], at?: { clientX: number; clientY: number }): Promise<void> {
    const pictures = files.filter(isPicture), under = at && document.elementFromPoint(at.clientX, at.clientY), pane = under ? (this.paneHosts?.toArray() ?? []).findIndex((host) => host.nativeElement.contains(under)) : -1;
    const place = (this.views[pane] ?? this.view)?.picturePlace(pane < 0 ? undefined : at);
    // While a mesh is edited, a picture is a reference: it comes in without ending the edition.
    if (pictures.length && place) await this.modeling.placePictures(pictures, place, !this.edit.editing());
    for (const file of files) if (!isPicture(file)) await this.modeling.importFile(file);
  }
  pickMap(slot: MapSlot) { this.slot = slot; this.mapFile?.nativeElement.click(); }
  readMap(event: Event) {
    const field = event.target as HTMLInputElement, file = field.files?.[0], material = this.modeling.material();
    field.value = "";
    if (file && material) void this.modeling.setMapFromFile(material.id, this.slot, file);
  }
  mapFromPage(slot: MapSlot) { this.slot = slot; this.openDialog("texture"); }
  picture(material: Material3D, slot: MapSlot) { return this.modeling.scene().textures.find((texture) => texture.id === material.maps[slot]); }

  // ---- The list of pieces -----------------------------------------------------------------------
  icon(node: Node3D): string {
    if (node.light) return node.light.type === "sun" ? "sun" : "light";
    if (node.camera) return "camera";
    return !node.shape ? "group" : node.shape.type === "part" ? "part-3d" : node.shape.type === "mesh" || node.shape.type === "extrude" || node.shape.type === "lathe" || node.shape.type === "sweep" ? "mesh-3d" : "cube";
  }
  fold(id: string) { this.closed.update((ids) => { const next = new Set(ids); if (!next.delete(id)) next.add(id); return next; }); }
  private dragged: string[] = [];
  dragRow(event: DragEvent, node: Node3D) {
    const chosen = this.modeling.selection();
    this.dragged = chosen.includes(node.id) ? [...chosen] : [node.id];
    event.dataTransfer?.setData("text/plain", node.name);
  }
  dropRow(event: DragEvent, parent: string | null) {
    event.preventDefault();
    event.stopPropagation();
    if (this.dragged.length && !(parent && this.dragged.includes(parent))) this.modeling.linkTo(this.dragged, parent);
    this.dragged = [];
  }
  /** Renaming works as for the layers of Drawing: the name is chosen in its field, Enter or leaving keeps it, Escape does not. */
  startRename(id: string) {
    this.renaming.set(id);
    requestAnimationFrame(() => { const field = document.querySelector<HTMLInputElement>(".piece-name-input"); field?.focus(); field?.select(); });
  }
  endRename(node: Node3D, name: string | null) {
    if (this.renaming() !== node.id) return;
    this.renaming.set(null);
    const clean = name?.trim().slice(0, 150);
    if (clean && clean !== node.name) this.modeling.patch(node.id, { name: clean });
  }
  renameKey(event: KeyboardEvent, node: Node3D) {
    event.stopPropagation();
    if (event.key === "Enter") { event.preventDefault(); this.endRename(node, (event.target as HTMLInputElement).value); }
    if (event.key === "Escape") { event.preventDefault(); this.endRename(node, null); }
  }
  /** What a piece may be linked to: anything that does not hang from what is chosen. */
  readonly parents = computed(() => { const scene = this.modeling.scene(), under = withDescendants(scene, this.modeling.selection()); return scene.nodes.filter((node) => !under.has(node.id)); });
  nameOf(id: string | null) { return nodeOf(this.modeling.scene(), id)?.name ?? ""; }

  // ---- Numbers ----------------------------------------------------------------------------------
  shown(value: number, scale = 1) { return +(value * scale).toFixed(4); }
  private typed(event: Event, min = -1e6, max = 1e6): number | null {
    const field = event.target as HTMLInputElement, value = field.value === "" ? NaN : Number(field.value);
    return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : null;
  }
  place(key: "position" | "scale" | "pivot", axis: number, event: Event) {
    const node = this.modeling.active(), value = this.typed(event);
    if (!node || value === null) return;
    const next = [...node[key]] as Vec3;
    next[axis] = key === "scale" ? value || 0.0001 : value / this.unitScale();
    if (key === "pivot") this.modeling.insertion(node.id, next); else this.modeling.patch(node.id, { [key]: next });
  }
  turnTo(axis: number, event: Event) {
    const node = this.modeling.active(), degrees = this.turn(), value = this.typed(event, -36000, 36000);
    if (!node || !degrees || value === null) return;
    const next = [...degrees] as Vec3;
    next[axis] = value;
    this.modeling.patch(node.id, { rotation: quatFromDegrees(next) });
  }
  shapeValue(field: ShapeField): number {
    const value = (this.modeling.active()!.shape as unknown as Record<string, number | number[]>)[field.key], number = field.index === undefined ? (value as number) : (value as number[])[field.index];
    return this.shown(number, field.plain ? 1 : this.unitScale());
  }
  setShape(field: ShapeField, event: Event) {
    const node = this.modeling.active(), typed = this.typed(event);
    if (!node?.shape || typed === null) return;
    const value = Math.max(field.min, Math.min(field.max, field.whole ? Math.round(typed) : typed / (field.plain ? 1 : this.unitScale())));
    const old = (node.shape as unknown as Record<string, number | number[]>)[field.key];
    this.modeling.patchShape(node.id, { [field.key]: field.index === undefined ? value : (old as number[]).map((item, index) => (index === field.index ? value : item)) });
  }
  centreInsertion(where: "middle" | "base") {
    const node = this.modeling.active(), box = node && this.view?.bounds(node.id);
    if (node && box) this.modeling.insertion(node.id, [(box.min[0] + box.max[0]) / 2 + node.pivot[0], (where === "base" ? box.min[1] : (box.min[1] + box.max[1]) / 2) + node.pivot[1], (box.min[2] + box.max[2]) / 2 + node.pivot[2]]);
  }
  setMaterial(key: keyof Material3D, event: Event, min = 0, max = 1) {
    const material = this.modeling.material(), value = this.typed(event, min, max);
    if (material && value !== null) this.modeling.patchMaterial(material.id, { [key]: value });
  }
  setPair(key: "repeat" | "offset", index: number, event: Event) {
    const material = this.modeling.material(), value = this.typed(event, key === "repeat" ? 0.001 : -1000, 1000);
    if (!material || value === null) return;
    const next = [...material[key]] as [number, number];
    next[index] = value;
    this.modeling.patchMaterial(material.id, { [key]: next });
  }
  setLight(key: keyof Light3D, event: Event, min = 0, max = 100000) { const node = this.modeling.active(), value = this.typed(event, min, max); if (node && value !== null) this.modeling.patchLight(node.id, { [key]: value }); }
  setCamera(key: "fov" | "size", event: Event, min: number, max: number) { const node = this.modeling.active(), value = this.typed(event, min, max); if (node && value !== null) this.modeling.patchCamera(node.id, { [key]: value }); }
  effectsOf(world: { effects?: Effects3D }): Effects3D { return world.effects ?? NO_EFFECTS; }
  /** An effect of the rendered look; the focus is typed in the unit of the workspace and kept in metres. */
  setEffect(key: "occlusion" | "bloom" | "blur" | "focus", event: Event, max: number, scale = 1) {
    const value = this.typed(event, 0, max * scale);
    if (value === null) return;
    const now = this.effectsOf(this.modeling.scene().world), next = { ...now, [key]: value / scale };
    // Blur needs a distance to keep sharp: the middle of the view when none is set.
    if (key === "blur" && value > 0 && !now.focus) { const view = this.modeling.scene().view; next.focus = +Math.hypot(...view.position.map((v, i) => v - view.target[i])).toFixed(3) || 3; }
    this.modeling.patchWorld({ effects: next });
  }
  setWorld(key: "intensity" | "exposure", event: Event, min: number, max: number) { const value = this.typed(event, min, max); if (value !== null) this.modeling.patchWorld({ [key]: value }); }
}
