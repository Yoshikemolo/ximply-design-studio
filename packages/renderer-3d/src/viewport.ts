import { placePicture, type PicturePlace } from "./picture-place";
export type { PicturePlace } from "./picture-place";
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RectAreaLightHelper } from 'three/addons/helpers/RectAreaLightHelper.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutlinePass } from 'three/addons/postprocessing/OutlinePass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { Node3D, Scene3D, Vec3, View3D, nodeOf, withDescendants, worldMatrix } from '../../domain/src/scene3d';
import { unpackFloats, unpackIndices } from '../../domain/src/space3d';
import { acting } from '../../domain/src/modifiers3d';
import { Lattice3D, deformPoints, movePoints } from '../../domain/src/ffd3d';
import { SHIFT_TURN, constrainMove, constrainScale } from '../../domain/src/constrain3d';
import type { Matrix4 } from '../../domain/src/space3d';
import type { EditChoice } from '../../domain/src/mesh-edit3d';
import { EditView, HOVER, MeshEdit3D } from './edit-view';
import { AreaMode, PartKind, PartPick, PickArea, PickMode, PickWhat, Region, Topology, areaPolygon, nearestPoint, topology } from '../../domain/src/select3d';
import type { Point } from '../../domain/src/document';
import { Stage, cameraOf, makeRenderer, shaped } from './stage';
import { FaceGraph, effectPasses, faceGraph, matcap } from './looks';

export type Shading = 'rendered' | 'material' | 'solid' | 'outline' | 'wire';
export type Gizmo = 'select' | 'move' | 'turn' | 'size';
export interface ViewportOptions {
  shading: Shading;
  gizmo: Gizmo;
  /** Along the axes of the piece, or those of the world. */
  local: boolean;
  /** Steps of a drag, or 0 for none: metres, degrees and times. */
  snap: { move: number; turn: number; size: number };
  grid: boolean;
  helpers: boolean;
  /** In wireframe, the diagonal that splits each flat four-sided face is left out, as in Blender. */
  plainWires: boolean;
  /** Edges of one piece being chosen for a fillet or a chamfer, by points on them in the coordinates of its shape. */
  edgePick?: { id: string; points: readonly number[] } | null;
  /** A face of this piece is being chosen. */
  facePick?: string | null;
  /**
   * A sketch on a plane of a piece: what is drawn, as segments in the coordinates of its shape,
   * and whether presses draw (the left button then draws instead of turning the view).
   */
  sketch?: { id: string; origin: Vec3; normal: Vec3; lines: readonly number[]; drawing: boolean; snap?: { point: Vec3; kind: string } | null; labels?: readonly { point: Vec3; text: string }[] } | null;
  /**
   * An extrusion being made: a see-through preview of the solid from `from` to `to` along the
   * normal of its plane, and an arrow from `base` to `arrow` that is dragged to change it.
   */
  extrude?: { id: string; plane: { origin: Vec3; normal: Vec3; xAxis: Vec3 }; outlines: readonly { points: readonly number[]; holes: readonly (readonly number[])[] }[]; from: number; to: number; base: Vec3; arrow: number } | null;
  background: string;
  gridColor: string;
  accent: string;
  /** What a press chooses and how, which parts of a piece, whether areas take what they touch or what lies inside them, and the parts chosen (SC-0185). */
  pickWhat?: PickWhat;
  pickArea?: PickArea;
  partKind?: PartKind;
  areaMode?: AreaMode;
  parts?: readonly PartPick[];
  /** The box of points of a free-form deformation being edited, and the points chosen in it (SC-0186). */
  lattice?: { id: string; lattice: Lattice3D; chosen: readonly number[] } | null;
  /** The mesh being edited: it takes the presses, the areas and the handles (SC-0188). */
  edit?: MeshEdit3D | null;
  /**
   * Presses draw lines point by point (SC-0191): the point to go on from, in the coordinates of the
   * mesh being edited, and the way the plane they are drawn on looks in the world, when a face set it.
   */
  pen?: { from: Vec3 | null; normal: Vec3 | null; onSurface?: boolean } | null;
}
/** Where a press of the pen falls: in the world and in the coordinates of the mesh being edited (or of the world), on a point or an edge of it or free; the way its plane looks, and the way to the eye. */
export interface PenTarget { world: Vec3; at: Vec3; point?: number; edge?: [number, number]; normal: Vec3; eye: Vec3 }
export interface ViewportEvents {
  /** A press of the pen. */
  pen?(target: PenTarget): void;
  /** A press on a piece, or on nothing. */
  pick(id: string | null, add: boolean): void;
  /** A drag of the handles: how far what is chosen has gone since it began, and whether it leaves a copy (Alt). */
  drag(delta: Matrix4, done: boolean, copy?: boolean): void;
  view(view: Pick<View3D, 'position' | 'target'>): void;
  /** While edges are being chosen: a press on an edge of the piece, at a point in the coordinates of its shape. */
  edge?(point: Vec3): void;
  /** While a face is being chosen: a press on the piece, with the point and the direction of its face in the coordinates of its shape. */
  face?(point: Vec3, normal: Vec3): void;
  /** While sketching: a press, a move or a release on the plane of the sketch, in the coordinates of the shape. */
  /** A point of the sketch plane under the pointer; shift is held to constrain, as in Illustrator. */
  sketch?(phase: 'down' | 'move' | 'up', point: Vec3, shift: boolean): void;
  /** The arrow of an extrusion dragged: how far along the normal of the sketch its tip is, in the coordinates of the shape. */
  depth?(value: number, done: boolean): void;
  /** The pieces an area dragged over the view met, and how they meet what was chosen. */
  pickMany?(ids: string[], mode: PickMode): void;
  /** The faces, edges or corners a press or an area met. */
  pickParts?(parts: PartPick[], mode: PickMode): void;
  /** What a press on a piece, or an area over some, would choose: the pieces to light under the pointer (SC-0189). */
  wouldPick?(ids: string[], area: boolean): string[];
  /** Points of the box of a deformation met by a press or an area. */
  latticePick?(points: number[], mode: PickMode): void;
  /** Where a drag of the handles leaves every point of the box, in the coordinates of the shape. */
  latticeMove?(points: number[], done: boolean): void;
  /** Points, edges or faces of the mesh being edited met by a press or an area. */
  editPick?(met: EditChoice, mode: PickMode): void;
  /** A drag of the handles over what is chosen in the mesh, in the coordinates of its shape. */
  editMove?(matrix: Matrix4, done: boolean): void;
  /** How far the pointer pulls an extrusion or an inset; a press ends it, and the right button leaves it. */
  editPull?(by: Vec3, distance: number, end: 'no' | 'keep' | 'leave'): void;
}

/** The interactive view of a scene: turning around it, choosing pieces and moving them. */
export class Viewport {
  readonly stage: Stage;
  private readonly renderer: THREE.WebGLRenderer;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = new THREE.PerspectiveCamera();
  private readonly orbit: OrbitControls;
  private readonly handles: TransformControls;
  /** What the handles hold: it stands at the middle of what is chosen. */
  private readonly hold = new THREE.Object3D();
  private readonly start = new THREE.Matrix4();
  private readonly aids = new THREE.Group();
  private readonly marks = new THREE.Group();
  /**
   * What the tools draw over a piece (sketches, chosen edges, previews), kept apart from it so
   * that the outline of what is chosen does not take them for part of the piece.
   */
  private readonly overlays = new THREE.Group();
  /** Hangs a drawing on a piece: it follows the piece and is drawn in the coordinates of its object. */
  private attach(id: string, item: THREE.Object3D): void {
    const holder = new THREE.Group();
    holder.userData['follows'] = id;
    holder.matrixAutoUpdate = false;
    // Placed at once: drawings made during a paint come after the pieces were followed.
    const object = this.stage.object(id);
    if (object) { object.updateWorldMatrix(true, false); holder.matrix.copy(object.matrixWorld); }
    holder.add(item);
    this.overlays.add(holder);
  }
  private detach(item: THREE.Object3D | undefined): void {
    const holder = item?.parent;
    item?.removeFromParent();
    if (holder && holder !== this.overlays && !holder.children.length) holder.removeFromParent();
  }
  private grid?: THREE.Group;
  private gridLook = '';
  private readonly flat = new THREE.MeshMatcapMaterial({ color: '#c8ced8', matcap: matcap() });
  private readonly wires = new THREE.MeshBasicMaterial({ color: '#8fa3c4', wireframe: true });
  private readonly edgeLines = new THREE.LineBasicMaterial({ color: '#8fa3c4' });
  /** Outlines: faces in the colour of the background, pushed back so the lines on them win, hiding what is behind. */
  private readonly blank = new THREE.MeshBasicMaterial({ color: '#1b1f28', polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  private readonly outlineInk = new THREE.LineBasicMaterial({ color: '#dfe6f2' });
  private readonly ray = new THREE.Raycaster();
  private readonly watch: ResizeObserver;
  private readonly composer: EffectComposer;
  /** The outline of what is chosen: only the edges of its silhouette, in the accent colour. */
  private outlinePass?: OutlinePass;
  private outlineFlat = false;
  private scene: Scene3D | null = null;
  private chosen: string[] = [];
  private options: ViewportOptions | null = null;
  private frame = 0;
  private press?: { x: number; y: number; add: boolean };
  private dragging = false;

  constructor(private readonly host: HTMLElement, private readonly events: ViewportEvents) {
    RectAreaLightUniformsLib.init();
    this.stage = new Stage(() => this.draw());
    this.stage.patient = true;
    const canvas = host.ownerDocument.createElement('canvas');
    canvas.className = 'viewport-3d-canvas';
    host.appendChild(canvas);
    this.renderer = makeRenderer(canvas);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // The view is drawn into a picture with its own smoothing, then the outline of what is
    // chosen goes over it, and last the tone and colours of the screen.
    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new DrawPass(() => this.paintScene()));
    this.composer.addPass(new OutputPass());
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = false;
    this.orbit.zoomToCursor = true;
    this.orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    this.orbit.addEventListener('change', () => this.draw());
    // Only a view that really moved is kept: a plain press must not undo a view set meanwhile.
    this.orbit.addEventListener('start', () => { this.turned = false; });
    this.orbit.addEventListener('change', () => { this.turned = true; });
    this.orbit.addEventListener('end', () => { if (this.turned) this.events.view(this.where()); this.turned = false; });
    this.handles = new TransformControls(this.camera, canvas);
    this.handles.addEventListener('change', () => this.draw());
    this.handles.addEventListener('mouseDown', () => {
      this.dragging = true;
      this.orbit.enabled = false;
      // A view that looks through what is dragged moves with it: the pointer is measured from where the drag began.
      if (this.scene?.view.camera) this.handles.camera = this.camera.clone();
      this.hold.updateMatrixWorld();
      this.start.copy(this.hold.matrixWorld).invert();
      this.startPosition.copy(this.hold.position);
      this.latticeStart = this.options?.lattice ? [...this.options.lattice.lattice.points] : undefined;
    });
    this.handles.addEventListener('objectChange', () => { if (this.dragging) { this.constrain(); this.dragged(false); } });
    this.handles.addEventListener('mouseUp', () => { this.dragging = false; this.handles.camera = this.camera; this.freeOrbit(); this.dragged(true); });
    // The keys of the page while dragging: Shift constrains and Alt leaves a copy behind.
    const watch = (event: KeyboardEvent | PointerEvent) => {
      const keys = { shift: event.shiftKey, alt: event.altKey };
      if (keys.shift === this.keys.shift && keys.alt === this.keys.alt) return;
      this.keys = keys;
      this.handles.setRotationSnap(keys.shift ? (SHIFT_TURN * Math.PI) / 180 : this.options?.snap.turn ? (this.options.snap.turn * Math.PI) / 180 : null);
      if (this.dragging) { this.constrain(); this.dragged(false); this.draw(); }
    };
    canvas.addEventListener('pointermove', watch);
    canvas.addEventListener('pointerdown', watch);
    canvas.addEventListener('pointerleave', () => { this.rest = null; this.lightSoon(); });
    this.orbit.addEventListener('change', () => { if (this.rest) this.lightSoon(); });
    canvas.addEventListener('pointermove', (event) => {
      if (this.depthDrag) { const value = this.alongNormal(event.clientX, event.clientY); if (value !== null) this.events.depth?.(value, false); }
      else if (this.options?.extrude) canvas.style.cursor = this.onArrow(event.clientX, event.clientY) ? 'grab' : '';
    });
    canvas.addEventListener('pointermove', (event) => { if (this.sketching || this.options?.sketch?.drawing) { const point = this.onSketch(event.clientX, event.clientY); if (point) this.events.sketch?.('move', point, event.shiftKey); } });
    host.ownerDocument.addEventListener('keydown', watch);
    host.ownerDocument.addEventListener('keyup', watch);
    this.unwatch = () => { host.ownerDocument.removeEventListener('keydown', watch); host.ownerDocument.removeEventListener('keyup', watch); };
    this.stage.scene.add(this.hold, this.aids, this.marks, this.overlays, this.handles.getHelper());
    canvas.addEventListener('pointerdown', this.down, { capture: true });
    canvas.addEventListener('pointerup', this.up);
    canvas.addEventListener('pointercancel', () => this.endArea());
    canvas.addEventListener('pointermove', (event) => {
      if (this.options?.edit?.pull) { if (!(event.buttons & 4)) this.pullTo(event, 'no'); }
      else if (this.area) this.growArea(event.clientX, event.clientY);
      // A finger never rests on the view, and with a button down the pointer is doing something else.
      this.rest = event.buttons || event.pointerType === 'touch' ? null : { x: event.clientX, y: event.clientY };
      this.lightSoon();
    });
    this.areaMark = host.ownerDocument.createElementNS(SVG, 'svg');
    this.areaMark.setAttribute('class', 'viewport-3d-area');
    this.areaMark.setAttribute('aria-hidden', 'true');
    this.areaMark.style.display = 'none';
    this.areaMark.appendChild(host.ownerDocument.createElementNS(SVG, 'path'));
    host.appendChild(this.areaMark);
    canvas.addEventListener('webglcontextrestored', () => this.draw());
    this.watch = new ResizeObserver(() => this.resize());
    this.watch.observe(host);
  }
  /**
   * Where the view stands. A view without perspective comes closer by its zoom, which is kept as
   * a shorter distance, so that it is not lost when the view is built again from what is stored.
   */
  where(): Pick<View3D, 'position' | 'target'> {
    const camera = this.camera, target = this.orbit.target, position = camera.position.clone();
    if (camera instanceof THREE.OrthographicCamera && camera.zoom !== 1) position.sub(target).divideScalar(camera.zoom).add(target);
    return { position: position.toArray(), target: target.toArray() };
  }
  /**
   * Badges keep the same size in pixels in every view, with or without perspective and however
   * small the view: what a pixel measures at the distance of each badge is worked out here.
   */
  private sizeBadges(): void {
    const camera = this.camera, height = Math.max(1, this.host.clientHeight), at = new THREE.Vector3();
    this.aids.traverse((item) => {
      const pixels = item.userData['pixels'] as number | undefined;
      if (!pixels || !(item instanceof THREE.Sprite)) return;
      const parent = item.parent?.getWorldScale(at) ?? at.set(1, 1, 1), grown = Math.max(1e-6, (Math.abs(parent.x) + Math.abs(parent.y) + Math.abs(parent.z)) / 3);
      const pixel = camera instanceof THREE.OrthographicCamera
        ? (camera.top - camera.bottom) / camera.zoom / height
        : (2 * item.getWorldPosition(at).distanceTo(camera.position) * Math.tan((camera.fov * Math.PI) / 360)) / height;
      item.scale.setScalar((pixels * pixel) / grown);
    });
  }
  /**
   * The edges of each piece without the diagonals of its flat faces: two triangles that lie in
   * one plane make a four-sided face, and the line between them is not drawn. Each piece keeps
   * its lines while its geometry stays the same.
   */
  private outline(): void {
    this.stage.root.traverse((item) => {
      if (!(item instanceof THREE.Mesh) || item.userData['edgeOf']) return;
      let lines = item.userData['edges'] as THREE.LineSegments | undefined;
      if (lines?.userData['edgeOf'] === item.geometry) return;
      if (lines) { lines.geometry.dispose(); item.remove(lines); }
      // Only faces that are truly flat lose their diagonal: near a pole, faces that merely look
      // flat still meet at a real edge, so the limit is a twentieth of a degree.
      lines = new THREE.LineSegments(new THREE.EdgesGeometry(item.geometry, 0.05), this.edgeLines);
      lines.userData['edgeOf'] = item.geometry;
      lines.layers.set(1);
      lines.raycast = () => undefined;
      item.add(lines);
      item.userData['edges'] = lines;
    });
  }
  private keys = { shift: false, alt: false };
  private readonly startPosition = new THREE.Vector3();
  private unwatch = () => {};
  /**
   * Shift as on the page: a move on a plane keeps to an axis or the diagonal, a scale on a plane
   * or the centre changes its axes alike. Measured along the handles, which may be turned.
   */
  private constrain(): void {
    const axis = this.handles.axis;
    if (!this.keys.shift || !axis) return;
    const turn = this.hold.quaternion;
    if (this.handles.mode === 'translate') {
      const along = this.hold.position.clone().sub(this.startPosition).applyQuaternion(turn.clone().invert());
      const kept = new THREE.Vector3(...constrainMove(along.toArray() as Vec3, axis)).applyQuaternion(turn);
      this.hold.position.copy(this.startPosition).add(kept);
    } else if (this.handles.mode === 'scale') this.hold.scale.fromArray(constrainScale(this.hold.scale.toArray() as Vec3, axis));
    this.hold.updateMatrixWorld();
  }
  /**
   * The lines of the outline view, kept on their own layer for each piece: its edges (those the
   * kernel drew for a part, or where faces meet at more than 30 degrees) and its silhouette as
   * seen from the eye now, where a face turned towards the eye meets one turned away.
   */
  private drawOutlines(options: ViewportOptions): void {
    const dark = new THREE.Color(options.background).getHSL({ h: 0, s: 0, l: 0 }).l < 0.5;
    this.blank.color.set(options.background);
    this.outlineInk.color.set(dark ? '#dfe6f2' : '#1b2330');
    const eye = this.camera.position, ortho = this.camera instanceof THREE.OrthographicCamera, ahead = this.camera.getWorldDirection(new THREE.Vector3());
    for (const node of this.scene!.nodes) {
      const object = this.stage.object(node.id);
      if (!(object instanceof THREE.Mesh) || !node.shape) continue;
      let lines = object.userData['outlines'] as THREE.LineSegments | undefined;
      if (!lines || lines.userData['of'] !== object.geometry) {
        if (lines) { lines.geometry.dispose(); object.remove(lines); }
        const values = this.edgeSegments(node.id);
        const shifted = values ? Array.from(values, (value, i) => value - node.pivot[i % 3]) : [];
        lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(shifted, 3)), this.outlineInk);
        lines.layers.set(3);
        lines.raycast = () => undefined;
        lines.userData['of'] = object.geometry;
        lines.userData['sharp'] = shifted.length;
        lines.userData['faces'] = faceGraph(object.geometry);
        object.add(lines);
        object.userData['outlines'] = lines;
      }
      // The silhouette depends on where the eye is: worked out again in the coordinates of the piece.
      object.updateWorldMatrix(true, false);
      const back = object.matrixWorld.clone().invert(), localEye = eye.clone().applyMatrix4(back), localAhead = ahead.clone().transformDirection(back);
      const graph = lines.userData['faces'] as FaceGraph, sharp = lines.userData['sharp'] as number, out = (lines.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      const silhouette = graph.silhouette(ortho ? null : localEye, localAhead);
      const all = new Float32Array(sharp + silhouette.length);
      all.set(out.subarray(0, sharp));
      all.set(silhouette, sharp);
      lines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(all, 3));
      lines.geometry.computeBoundingSphere();
    }
  }
  private moved(): Matrix4 {
    this.hold.updateMatrixWorld();
    return this.hold.matrixWorld.clone().multiply(this.start).toArray();
  }
  /** The view turns again after a drag, unless a camera of the scene holds it. */
  private freeOrbit(): void { this.orbit.enabled = !this.scene?.view.camera; }
  private sketching = false;
  /** The button that is ending a pull. */
  private pulling: number | null = null;
  private turned = false;
  /** Where the pointer was when a pull began, once it has been over the view. */
  private pullFrom?: Point;
  private pullTo(event: PointerEvent, end: 'no' | 'keep' | 'leave'): void {
    const edit = this.options!.edit!, at = this.local(event.clientX, event.clientY);
    this.pullFrom ??= at;
    this.editView.size = { width: this.host.clientWidth, height: this.host.clientHeight };
    const reach = this.editView.reach(edit, this.pullFrom, at, this.options!.snap.move);
    if (end !== 'no') this.pullFrom = undefined;
    if (reach || end !== 'no') this.events.editPull?.(reach?.by ?? [0, 0, 0], reach?.distance ?? 0, end);
  }
  private readonly down = (event: PointerEvent) => {
    if (this.options?.edit?.pull) {
      // The press belongs to the pull: the view does not turn with it. A finger drags from here.
      if (event.pointerType === 'touch') this.pullFrom = undefined;
      if (event.button === 0) this.pullTo(event, 'no');
      if (event.button !== 1) { this.pulling = event.button; event.stopImmediatePropagation(); }
      return;
    }
    if (event.button === 0 && this.options?.extrude && this.onArrow(event.clientX, event.clientY)) {
      this.depthDrag = true;
      this.orbit.enabled = false;
      event.stopImmediatePropagation();
      return;
    }
    if (event.button === 0 && this.options?.sketch?.drawing) {
      const point = this.onSketch(event.clientX, event.clientY);
      if (point) { this.sketching = true; this.orbit.enabled = false; this.events.sketch?.('down', point, event.shiftKey); }
    }
    if (event.button === 0 && event.isPrimary) this.press = { x: event.clientX, y: event.clientY, add: event.shiftKey || event.ctrlKey || event.metaKey };
    if (event.button === 0 && event.isPrimary && this.areaPicking() && !this.handles.axis && !this.sketching) {
      const start = this.local(event.clientX, event.clientY);
      this.area = { start, points: [start], end: start, mode: event.shiftKey ? 'add' : event.altKey ? 'remove' : 'set', moved: false };
      this.renderer.domElement.setPointerCapture?.(event.pointerId);
    }
  };
  /** A press that did not move chooses; one that moved turned the view or dragged the handles. */
  private readonly up = (event: PointerEvent) => {
    if (this.pulling !== null) { const button = this.pulling; this.pulling = null; if (this.options?.edit?.pull) this.pullTo(event, button === 0 ? 'keep' : 'leave'); return; }
    const press = this.press;
    this.press = undefined;
    if (this.depthDrag) { this.depthDrag = false; this.freeOrbit(); const value = this.alongNormal(event.clientX, event.clientY); if (value !== null) this.events.depth?.(value, true); return; }
    // A drawing drag ends wherever it ends; everything else below is a press that did not move.
    if (this.sketching) { this.sketching = false; this.freeOrbit(); const point = this.onSketch(event.clientX, event.clientY); if (point) this.events.sketch?.('up', point, event.shiftKey); return; }
    const area = this.endArea();
    if (area?.moved) { this.chooseIn(area); return; }
    if (!press || this.dragging || this.handles.axis || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;
    if (this.options?.pen) { const target = this.penAt(event.clientX, event.clientY, event.shiftKey); if (target) this.events.pen?.(target); return; }
    if (this.options?.facePick) { const face = this.faceAt(event.clientX, event.clientY); if (face) this.events.face?.(face.point, face.normal); return; }
    // Choosing edges takes the presses: one on an edge of the piece chooses it, others do nothing.
    if (this.options?.edgePick) { const point = this.edgeAt(event.clientX, event.clientY); if (point) this.events.edge?.(point); return; }
    if (this.options?.edit?.still) return;
    if (this.options?.edit) { const at = this.local(event.clientX, event.clientY); this.events.editPick?.(this.viewOfEdit().at(this.options.edit, at.x, at.y), press.add ? 'toggle' : 'set'); return; }
    if (this.options?.lattice) { const point = this.latticeAt(event.clientX, event.clientY); this.events.latticePick?.(point < 0 ? [] : [point], press.add ? 'toggle' : 'set'); return; }
    if (this.choosingParts()) { const part = this.partAt(event.clientX, event.clientY); this.events.pickParts?.(part ? [part] : [], press.add ? 'toggle' : 'set'); return; }
    this.events.pick(this.at(event.clientX, event.clientY), press.add);
  };
  /** The piece under a point of the screen, for the menu of a right press. */
  pieceAt(clientX: number, clientY: number): string | null { return this.at(clientX, clientY); }
  // ---- Choosing by areas and by parts of pieces (SC-0185) ---------------------------------------
  private area?: { start: Point; end: Point; points: Point[]; mode: PickMode; moved: boolean };
  private readonly areaMark: SVGSVGElement;
  /** Whether the view is choosing pieces or parts: no tool of a part is taking the presses. */
  private choosing(): boolean { const o = this.options; return !!o && !o.edgePick && !o.facePick && !o.sketch && !o.extrude && !o.edit && !o.pen; }
  private areaPicking(): boolean { return !this.options?.pen && (this.choosing() || !!this.options?.lattice || (!!this.options?.edit && !this.options.edit.pull && !this.options.edit.still)) && !!this.options?.pickArea && this.options.pickArea !== 'click'; }
  private choosingParts(): boolean { return this.choosing() && this.options?.pickWhat === 'part'; }
  /** A point of the screen in pixels of the view. */
  private local(clientX: number, clientY: number): Point {
    const box = this.renderer.domElement.getBoundingClientRect();
    return { x: clientX - box.left, y: clientY - box.top };
  }
  private areaOutline(area: NonNullable<Viewport['area']>): Point[] {
    const kind = this.options?.pickArea;
    return kind && kind !== 'click' ? areaPolygon(kind, area.start, area.end, area.points) : [];
  }
  private growArea(clientX: number, clientY: number): void {
    const area = this.area!, point = this.local(clientX, clientY), last = area.points.at(-1)!;
    area.end = point;
    if (this.options?.pickArea === 'lasso' && Math.hypot(point.x - last.x, point.y - last.y) >= 2) area.points.push(point);
    if (area.points.length > 512) area.points = [area.points[0], ...area.points.slice(1, -1).filter((_, i) => i % 2 === 0), area.points.at(-1)!];
    // A lasso may close where it began: once it has gone further than a press, it is an area.
    area.moved ||= Math.hypot(point.x - area.start.x, point.y - area.start.y) > 4;
    const outline = this.areaOutline(area);
    this.areaMark.style.display = area.moved && outline.length > 1 ? '' : 'none';
    this.areaMark.firstElementChild!.setAttribute('d', outline.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') + ' Z');
  }
  private endArea(): Viewport['area'] {
    const area = this.area;
    this.area = undefined;
    this.areaPass = undefined;
    this.lightSoon();
    this.areaMark.style.display = 'none';
    return area;
  }
  // ---- What would be chosen, lit before it is (SC-0189) ------------------------------------------
  /** Where the pointer rests with no button down, in the page. */
  private rest: { x: number; y: number } | null = null;
  private lightFrame = 0;
  private hoverPieces: string[] = [];
  private hoverPass?: OutlinePass;
  private latticeHover?: THREE.Points;
  private latticeHoverKey = '';
  /** Looks for it once a frame, however many moves of the pointer there were. */
  private lightSoon(): void { this.lightFrame ||= requestAnimationFrame(() => { this.lightFrame = 0; this.light(); }); }
  /**
   * Lights what a press here would choose, or what the area being dragged would. It asks the
   * functions that choose, so that both always agree. Nothing is lit over the handles, which
   * would be dragged instead, nor while a tool draws.
   */
  private light(): void {
    const o = this.options, area = this.area?.moved ? this.area : undefined, region = area && new Region(this.areaOutline(area));
    const rest = this.rest && !this.dragging && !this.handles.axis && !this.sketching && !this.depthDrag ? this.rest : null, live = !!o && !!this.scene && (region ? !region.empty : !!rest);
    const at = rest ?? { x: -1e6, y: -1e6 }, away = !live || !!o?.sketch || !!o?.extrude || !!o?.edit?.pull || !!o?.edit?.still || !!o?.pen;
    this.drawPen(live && !region && o?.pen ? this.penAt(at.x, at.y, this.keys.shift) : null);
    this.hover(o?.edgePick && !away && !region ? at.x : -1e6, at.y);
    const face = o?.facePick && !away && !region && !o.edgePick, own = !away && !o?.edgePick && !o?.facePick;
    this.hoverParts(face ? this.faceUnder(at.x, at.y) : own && this.choosingParts() && !o!.edit && !o!.lattice ? (region ? this.partsIn(region) : [this.partAt(at.x, at.y)].flatMap((part) => part ?? [])) : []);
    const mouse = this.local(at.x, at.y);
    if (this.viewOfEdit().light(own && o!.edit ? o!.edit : null, own && o!.edit ? (region ? this.editView.within(o!.edit, region, o!.areaMode ?? 'intersect') : this.editView.at(o!.edit, mouse.x, mouse.y)) : null)) this.draw();
    const point = own && o!.lattice && !o!.edit && !region ? this.latticeAt(at.x, at.y) : -1;
    this.hoverLattice(own && o!.lattice && !o!.edit ? (region ? this.latticeIn(region) : point < 0 ? [] : [point]) : []);
    const met = own && this.choosing() && !this.choosingParts() && !o!.lattice ? (region ? this.piecesIn(region) : [this.at(at.x, at.y)].flatMap((id) => id ?? [])) : [];
    this.lightPieces(met.length ? this.events.wouldPick?.(met, !!region) ?? met : []);
  }
  private lightPieces(ids: string[]): void {
    if (ids.join() === this.hoverPieces.join()) return;
    const marked = [...ids, ...this.hoverPieces].some((id) => { const node = nodeOf(this.scene!, id); return node?.light || node?.camera; });
    this.hoverPieces = ids;
    this.drawLoose();
    if (marked && this.options) this.mark(this.options);
    this.draw();
  }
  /** The face a tool of parts would take, as one of the parts of the piece it works on. */
  private faceUnder(clientX: number, clientY: number): PartPick[] {
    const id = this.options!.facePick!, object = this.stage.object(id), node = nodeOf(this.scene!, id), topo = this.topologyOf(id);
    const hit = object instanceof THREE.Mesh && node && topo ? this.cast(clientX, clientY, [object]).find((item) => item.object === object && item.face) : undefined;
    return hit ? [{ id, kind: 'face', points: this.partPoint(node!, topo!.faceSeeds, topo!.faceOf[hit.faceIndex!]) }] : [];
  }
  private hoverLattice(points: number[]): void {
    const edit = this.options?.lattice, node = edit && nodeOf(this.scene!, edit.id), key = node && points.length ? edit.id + points.join() + '|' + edit.lattice.points.join() : '';
    if (key === this.latticeHoverKey) return;
    this.latticeHoverKey = key;
    if (this.latticeHover) { this.latticeHover.geometry.dispose(); this.detach(this.latticeHover); this.latticeHover = undefined; }
    if (key) {
      const values = points.flatMap((n) => [0, 1, 2].map((axis) => edit!.lattice.points[n * 3 + axis] - node!.pivot[axis]));
      this.latticeHover = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(values, 3)), this.latticeHoverDots);
      this.latticeHover.raycast = () => undefined;
      this.latticeHover.renderOrder = 9;
      this.attach(edit!.id, this.latticeHover);
    }
    this.draw();
  }
  /** What is seen does not change while an area grows, so its picture is taken once. */
  private areaPass?: ReturnType<Viewport['idPass']>;
  private seenPass(): ReturnType<Viewport['idPass']> {
    if (!this.area) return this.idPass();
    if (this.areaPass === undefined) this.areaPass = this.idPass();
    return this.areaPass;
  }
  /** What an area met, sent as a choice of pieces or of their parts. */
  private chooseIn(area: NonNullable<Viewport['area']>): void {
    const region = new Region(this.areaOutline(area));
    if (region.empty) return;
    if (this.options?.edit) { this.events.editPick?.(this.viewOfEdit().within(this.options.edit, region, this.options.areaMode ?? 'intersect'), area.mode); return; }
    if (this.options?.lattice) { this.events.latticePick?.(this.latticeIn(region), area.mode); return; }
    if (this.choosingParts()) this.events.pickParts?.(this.partsIn(region), area.mode);
    else this.events.pickMany?.(this.piecesIn(region), area.mode);
  }
  /** The pieces that can be chosen: shown, not locked, with a surface. */
  private candidates(): { node: Node3D; object: THREE.Mesh }[] {
    return this.scene!.nodes.flatMap((node) => {
      const object = this.stage.object(node.id);
      return node.shape && !node.locked && object instanceof THREE.Mesh && shown(object) ? [{ node, object }] : [];
    });
  }
  /** Where a point of the world falls on the view, in pixels, or null behind the eye. */
  private screenOf(world: THREE.Vector3): Point | null {
    const view = world.clone().applyMatrix4(this.camera.matrixWorldInverse);
    if (!(this.camera instanceof THREE.OrthographicCamera) && view.z >= 0) return null;
    const p = view.applyMatrix4(this.camera.projectionMatrix);
    return { x: ((p.x + 1) / 2) * this.host.clientWidth, y: ((1 - p.y) / 2) * this.host.clientHeight };
  }
  /** Every corner of the triangles of a piece on the view, with NaN for those behind the eye. */
  private screenCorners(object: THREE.Mesh): Float32Array {
    object.updateWorldMatrix(true, false);
    const position = object.geometry.getAttribute('position'), out = new Float32Array(position.count * 2), at = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      const p = this.screenOf(at.fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld));
      out[i * 2] = p ? p.x : NaN; out[i * 2 + 1] = p ? p.y : NaN;
    }
    return out;
  }
  /** Each triangle of a piece that an area touches, hidden or not. */
  private touching(object: THREE.Mesh, region: Region, visit: (triangle: number) => void): void {
    const corners = this.screenCorners(object), index = object.geometry.index, count = index ? index.count / 3 : object.geometry.getAttribute('position').count / 3;
    const corner = (i: number): Point => ({ x: corners[i * 2], y: corners[i * 2 + 1] });
    for (let t = 0; t < count; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => corner(index ? index.getX(t * 3 + k) : t * 3 + k));
      if ([a, b, c].some((p) => Number.isNaN(p.x))) continue;
      if (region.touchesTriangle(a, b, c)) visit(t);
    }
  }
  private readonly idGeometries = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
  /** The triangles of a piece, each with its number, for the picture of what is seen. */
  private idGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
    let out = this.idGeometries.get(geometry);
    if (out) return out;
    const position = geometry.getAttribute('position'), index = geometry.index, count = index ? index.count : position.count, positions = new Float32Array(count * 3), numbers = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const at = index ? index.getX(i) : i;
      positions[i * 3] = position.getX(at); positions[i * 3 + 1] = position.getY(at); positions[i * 3 + 2] = position.getZ(at);
      numbers[i] = Math.floor(i / 3);
    }
    out = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3)).setAttribute('triangle', new THREE.BufferAttribute(numbers, 1));
    this.idGeometries.set(geometry, out);
    return out;
  }
  /**
   * A picture of what the eye sees, each pixel naming the piece and the triangle in front: the
   * way areas leave out what is hidden. Null where the card cannot draw such a picture.
   */
  private idPass(items = this.candidates().map(({ node, object }) => ({ id: node.id, geometry: object.geometry, place: object.matrixWorld }))): { width: number; height: number; data: Float32Array; pieces: string[] } | null {
    const renderer = this.renderer, width = Math.max(1, Math.round(this.host.clientWidth)), height = Math.max(1, Math.round(this.host.clientHeight));
    if (!renderer.extensions.has('EXT_color_buffer_float')) return null;
    const scene = new THREE.Scene(), pieces: string[] = [], materials: THREE.Material[] = [];
    this.stage.scene.updateMatrixWorld(true);
    for (const { id, geometry, place } of items) {
      const material = new THREE.ShaderMaterial({ uniforms: { piece: { value: pieces.length + 1 } }, vertexShader: ID_VERTEX, fragmentShader: ID_FRAGMENT, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(this.idGeometry(geometry), material);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(place);
      scene.add(mesh);
      materials.push(material);
      pieces.push(id);
    }
    const target = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, format: THREE.RGBAFormat }), data = new Float32Array(width * height * 4);
    const before = renderer.getRenderTarget(), clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha(), auto = renderer.autoClear;
    try {
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.autoClear = true;
      renderer.render(scene, this.camera);
      renderer.readRenderTargetPixels(target, 0, 0, width, height, data);
    } finally {
      renderer.setRenderTarget(before);
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = auto;
      target.dispose();
      for (const material of materials) material.dispose();
    }
    return { width, height, data, pieces };
  }
  /** The piece (from 1, 0 for none) and the triangle seen at a pixel of the view. */
  private seenAt(pass: NonNullable<ReturnType<Viewport['idPass']>>, x: number, y: number): [number, number] {
    if (x < 0 || y < 0 || x >= pass.width || y >= pass.height) return [0, 0];
    const at = ((pass.height - 1 - y) * pass.width + x) * 4;
    return [Math.round(pass.data[at]), Math.round(pass.data[at + 1])];
  }
  /** Whether a piece shows a face of its own next to a point of the view: a corner or an edge there is not hidden. */
  private seenNear(pass: NonNullable<ReturnType<Viewport['idPass']>>, p: Point, piece: number, faces: Set<number>, topo: Topology): boolean {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const [seen, triangle] = this.seenAt(pass, Math.round(p.x - 0.5) + dx, Math.round(p.y - 0.5) + dy);
      if (seen === piece && (!faces.size || faces.has(topo.faceOf[triangle]))) return true;
    }
    return false;
  }
  /** Whether every corner of the triangles of a piece lies inside an area, none of them behind the eye. */
  private inside(object: THREE.Mesh, region: Region): boolean {
    const corners = this.screenCorners(object);
    for (let i = 0; i < corners.length; i += 2) if (Number.isNaN(corners[i]) || !region.contains({ x: corners[i], y: corners[i + 1] })) return false;
    return corners.length > 0;
  }
  /**
   * The pieces an area met: by touch, those seen inside it (or every one it touches where the
   * card cannot tell what is seen); inside, those wholly inside it, hidden or not. Lights and
   * cameras count by their marks.
   */
  private piecesIn(region: Region): string[] {
    const met = new Set<string>(), inside = this.options?.areaMode === 'inside', pass = inside ? null : this.seenPass();
    if (pass) {
      for (const span of region.spans(pass.width, pass.height)) for (let x = span.from; x <= span.to; x++) { const [piece] = this.seenAt(pass, x, span.y); if (piece) met.add(pass.pieces[piece - 1]); }
    } else for (const { node, object } of this.candidates()) {
      if (inside) { if (this.inside(object, region)) met.add(node.id); continue; }
      let hit = false; this.touching(object, region, () => { hit = true; }); if (hit) met.add(node.id);
    }
    const out = new Set<string>(), lines = new Set<string>();
    for (const { id, p, q } of this.looseOnScreen()) { if (!inside) { if (region.touchesSegment(p, q)) met.add(id); } else { lines.add(id); if (!region.contains(p) || !region.contains(q)) out.add(id); } }
    // What has only lines lies inside when they all do; the rest is told by its surface.
    for (const id of lines) if (!out.has(id) && !(this.stage.object(id) as THREE.Mesh).geometry.getAttribute('position').count) met.add(id);
    if (this.options?.helpers) for (const node of this.scene!.nodes) {
      const object = this.stage.object(node.id);
      if (!(node.light || node.camera) || node.locked || !object || !shown(object)) continue;
      const p = this.screenOf(object.getWorldPosition(new THREE.Vector3()));
      if (p && region.contains(p)) met.add(node.id);
    }
    return this.scene!.nodes.filter((node) => met.has(node.id)).map((node) => node.id);
  }
  /** The faces, edges and corners of a piece, worked out once for each shape it takes. */
  private topologyOf(id: string): Topology | null {
    const object = this.stage.object(id), node = nodeOf(this.scene!, id);
    if (!(object instanceof THREE.Mesh) || !node?.shape) return null;
    const segments = this.edgeSegments(id) ?? new Float32Array(0), cached = object.userData['topology'] as { geometry: unknown; segments: unknown; pivot: string; value: Topology } | undefined, pivot = node.pivot.join();
    if (cached && cached.geometry === object.geometry && cached.segments === segments && cached.pivot === pivot) return cached.value;
    const position = object.geometry.getAttribute('position'), positions = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) { positions[i * 3] = position.getX(i); positions[i * 3 + 1] = position.getY(i); positions[i * 3 + 2] = position.getZ(i); }
    // The lines are in the coordinates of the shape; the geometry stands about the insertion point.
    const shifted = Float32Array.from(segments, (value, i) => value - node.pivot[i % 3]);
    const value = topology(positions, object.geometry.index?.array ?? null, shifted);
    object.userData['topology'] = { geometry: object.geometry, segments, pivot, value };
    return value;
  }
  /** The point that names a part, in the coordinates of the shape. */
  private partPoint(node: Node3D, list: ArrayLike<number>, at: number): number[] {
    return [list[at * 3] + node.pivot[0], list[at * 3 + 1] + node.pivot[1], list[at * 3 + 2] + node.pivot[2]];
  }
  /** The faces, edges or corners an area met on every piece: touched and seen, or wholly inside it, hidden or not. */
  private partsIn(region: Region): PartPick[] {
    const kind = this.options?.partKind ?? 'face', inside = this.options?.areaMode === 'inside', pass = inside ? null : this.seenPass(), out: PartPick[] = [];
    for (const { node, object } of this.candidates()) {
      const topo = this.topologyOf(node.id), piece = pass ? pass.pieces.indexOf(node.id) + 1 : 0;
      if (!topo || (pass && !piece)) continue;
      object.updateWorldMatrix(true, false);
      const points: number[] = [], world = (list: ArrayLike<number>, at: number) => new THREE.Vector3(list[at * 3], list[at * 3 + 1], list[at * 3 + 2]).applyMatrix4(object.matrixWorld);
      if (kind === 'face') {
        const labels = new Set<number>();
        if (pass) { for (const span of region.spans(pass.width, pass.height)) for (let x = span.from; x <= span.to; x++) { const [seen, triangle] = this.seenAt(pass, x, span.y); if (seen === piece) labels.add(topo.faceOf[triangle]); } }
        else if (inside) {
          const corners = this.screenCorners(object), index = object.geometry.index, out = new Set<number>();
          for (let t = 0; t < topo.faceOf.length; t++) for (let k = 0; k < 3; k++) {
            const at = index ? index.getX(t * 3 + k) : t * 3 + k, x = corners[at * 2], y = corners[at * 2 + 1];
            if (Number.isNaN(x) || !region.contains({ x, y })) out.add(topo.faceOf[t]);
          }
          for (let label = 0; label < topo.faces; label++) if (!out.has(label)) labels.add(label);
        } else this.touching(object, region, (triangle) => labels.add(topo.faceOf[triangle]));
        for (const label of [...labels].sort((a, b) => a - b)) points.push(...this.partPoint(node, topo.faceSeeds, label));
      } else if (kind === 'vertex') {
        for (let i = 0; i < topo.corners.length / 3; i++) {
          const p = this.screenOf(world(topo.corners, i));
          if (p && region.contains(p) && (!pass || this.seenNear(pass, p, piece, topo.cornerFaces[i], topo))) points.push(...this.partPoint(node, topo.corners, i));
        }
      } else {
        const segments = this.edgeSegments(node.id), place = this.shapeMatrix(node.id);
        if (!segments || !place) continue;
        const ends = (segment: number) => [0, 3].map((k) => this.screenOf(new THREE.Vector3(segments[segment * 6 + k], segments[segment * 6 + k + 1], segments[segment * 6 + k + 2]).applyMatrix4(place)));
        topo.chains.forEach((chain, label) => {
          const met = inside ? chain.every((segment) => ends(segment).every((p) => p && region.contains(p))) : chain.some((segment) => {
            const [a, b] = ends(segment);
            if (!a || !b || !region.touchesSegment(a, b)) return false;
            if (!pass) return true;
            const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            return [a, middle, b].some((p) => region.contains(p) && this.seenNear(pass, p, piece, topo.chainFaces[label], topo));
          });
          if (met) points.push(...this.partPoint(node, topo.chainSeeds, label));
        });
      }
      if (points.length) out.push({ id: node.id, kind, points });
    }
    return out;
  }
  /** The first piece under a point of the screen that can be chosen, and the triangle met. */
  private pieceHit(clientX: number, clientY: number): { node: Node3D; object: THREE.Mesh; triangle: number } | null {
    for (const hit of this.cast(clientX, clientY, [this.stage.root])) {
      const id = hit.object.userData['piece'] as string | undefined, node = id ? nodeOf(this.scene!, id) : undefined;
      if (node?.shape && !node.locked && hit.object instanceof THREE.Mesh && shown(hit.object) && hit.faceIndex !== undefined && hit.faceIndex !== null) return { node, object: hit.object, triangle: hit.faceIndex };
    }
    return null;
  }
  /** The face, edge or corner under a point of the screen. */
  private partAt(clientX: number, clientY: number): PartPick | null {
    const kind = this.options?.partKind ?? 'face', hit = this.pieceHit(clientX, clientY);
    if (kind === 'edge') {
      for (const id of [...(hit ? [hit.node.id] : []), ...this.chosen]) {
        const near = this.edgeNear(clientX, clientY, id), node = nodeOf(this.scene!, id), topo = near && this.topologyOf(id);
        if (near && node && topo && topo.chainOf[near.segment] >= 0) return { id, kind, points: this.partPoint(node, topo.chainSeeds, topo.chainOf[near.segment]) };
      }
      return null;
    }
    const topo = hit && this.topologyOf(hit.node.id);
    if (!hit || !topo) return null;
    if (kind === 'face') return { id: hit.node.id, kind, points: this.partPoint(hit.node, topo.faceSeeds, topo.faceOf[hit.triangle]) };
    // A corner within a few pixels of the pointer, and not behind a face.
    const mouse = this.local(clientX, clientY), size = hit.object.geometry.boundingSphere?.radius ?? 1;
    let best = -1, gap = 12;
    hit.object.updateWorldMatrix(true, false);
    for (let i = 0; i < topo.corners.length / 3; i++) {
      const world = new THREE.Vector3(topo.corners[i * 3], topo.corners[i * 3 + 1], topo.corners[i * 3 + 2]).applyMatrix4(hit.object.matrixWorld), p = this.screenOf(world);
      const d = p ? Math.hypot(p.x - mouse.x, p.y - mouse.y) : Infinity;
      if (d > gap) continue;
      const eye = this.camera instanceof THREE.OrthographicCamera ? world.clone().add(this.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(-1000)) : this.camera.position.clone();
      const towards = world.clone().sub(eye), distance = towards.length();
      this.ray.set(eye, towards.normalize());
      const blocked = this.ray.intersectObject(hit.object, false)[0];
      if (blocked && blocked.distance < distance - size * 1e-3) continue;
      gap = d; best = i;
    }
    return best < 0 ? null : { id: hit.node.id, kind, points: this.partPoint(hit.node, topo.corners, best) };
  }
  private readonly partInk = new LineMaterial({ color: 0x5b92ff, linewidth: 4, depthTest: false, transparent: true });
  private readonly partHoverInk = new LineMaterial({ color: HOVER, linewidth: 3, depthTest: false, transparent: true, opacity: 0.8 });
  private readonly partFace = new THREE.MeshBasicMaterial({ color: 0x5b92ff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  private readonly partHoverFace = new THREE.MeshBasicMaterial({ color: HOVER, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  private readonly partDots = new THREE.PointsMaterial({ color: 0x5b92ff, size: 9, sizeAttenuation: false, depthTest: false, transparent: true });
  private readonly partHoverDots = new THREE.PointsMaterial({ color: HOVER, size: 9, sizeAttenuation: false, depthTest: false, transparent: true });
  private partMarks: THREE.Object3D[] = [];
  private partKey = '';
  private partHover: THREE.Object3D[] = [];
  private partHoverKey = '';
  /** The drawing of some parts of one piece over it. */
  private partDrawing(part: PartPick, hover: boolean): THREE.Object3D | null {
    const node = nodeOf(this.scene!, part.id), object = this.stage.object(part.id), topo = this.topologyOf(part.id);
    if (!node || !(object instanceof THREE.Mesh) || !topo) return null;
    const wanted = this.wantedParts(part);
    if (!wanted.size) return null;
    let drawing: THREE.Object3D;
    if (part.kind === 'face') {
      const position = object.geometry.getAttribute('position'), index = object.geometry.index, values: number[] = [];
      for (let t = 0; t < topo.faceOf.length; t++) if (wanted.has(topo.faceOf[t])) for (let k = 0; k < 3; k++) { const at = index ? index.getX(t * 3 + k) : t * 3 + k; values.push(position.getX(at), position.getY(at), position.getZ(at)); }
      drawing = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(values, 3)), hover ? this.partHoverFace : this.partFace);
      // The edges around a chosen face are lit too, so that it reads on any shading.
      const segments = this.edgeSegments(part.id), border: number[] = [];
      if (segments) topo.chains.forEach((chain, label) => { if ([...topo.chainFaces[label]].some((face) => wanted.has(face))) for (const segment of chain) for (let k = 0; k < 6; k++) border.push(segments[segment * 6 + k] - node.pivot[k % 3]); });
      if (border.length) { const lines = new LineSegments2(new LineSegmentsGeometry().setPositions(border), hover ? this.partHoverInk : this.partInk); lines.raycast = () => undefined; lines.renderOrder = hover ? 5 : 6; drawing.add(lines); }
    } else if (part.kind === 'edge') {
      const segments = this.edgeSegments(part.id)!, values: number[] = [];
      for (const label of wanted) for (const segment of topo.chains[label]) for (let k = 0; k < 6; k++) values.push(segments[segment * 6 + k] - node.pivot[k % 3]);
      drawing = new LineSegments2(new LineSegmentsGeometry().setPositions(values), hover ? this.partHoverInk : this.partInk);
    } else {
      const values = [...wanted].flatMap((at) => [topo.corners[at * 3], topo.corners[at * 3 + 1], topo.corners[at * 3 + 2]]);
      drawing = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(values, 3)), hover ? this.partHoverDots : this.partDots);
    }
    drawing.raycast = () => undefined;
    drawing.renderOrder = hover ? 5 : 6;
    return drawing;
  }
  /** Where some parts lie, in the coordinates of the shape: the triangles of faces, the segments of edges and the points of corners. */
  partBodies(parts: readonly PartPick[]): { id: string; kind: PartPick['kind']; values: number[] }[] {
    return parts.flatMap(({ id, kind, points }): { id: string; kind: PartPick['kind']; values: number[] }[] => {
      const node = nodeOf(this.scene!, id), object = this.stage.object(id), topo = this.topologyOf(id), wanted = this.wantedParts({ id, kind, points });
      if (!node || !(object instanceof THREE.Mesh) || !topo || !wanted.size) return [];
      if (kind === 'edge') { const segments = this.edgeSegments(id)!; return [{ id, kind, values: [...wanted].flatMap((label) => topo.chains[label].flatMap((segment) => Array.from(segments.subarray(segment * 6, segment * 6 + 6)))) }]; }
      if (kind === 'vertex') return [{ id, kind, values: [...wanted].flatMap((at) => this.partPoint(node, topo.corners, at)) }];
      const position = object.geometry.getAttribute('position'), index = object.geometry.index, values: number[] = [];
      for (let t = 0; t < topo.faceOf.length; t++) if (wanted.has(topo.faceOf[t])) for (let k = 0; k < 3; k++) { const at = index ? index.getX(t * 3 + k) : t * 3 + k; values.push(position.getX(at) + node.pivot[0], position.getY(at) + node.pivot[1], position.getZ(at) + node.pivot[2]); }
      return [{ id, kind, values }];
    });
  }
  /** The faces, edges or corners of a piece that the points of a pick name. */
  private wantedParts(part: PartPick): Set<number> {
    const node = nodeOf(this.scene!, part.id), object = this.stage.object(part.id), topo = this.topologyOf(part.id), wanted = new Set<number>();
    if (!node || !(object instanceof THREE.Mesh) || !topo) return wanted;
    object.geometry.computeBoundingSphere();
    const reach = Math.max(1e-9, (object.geometry.boundingSphere?.radius ?? 1) * 1e-3), list = part.kind === 'face' ? topo.faceSeeds : part.kind === 'edge' ? topo.chainSeeds : topo.corners;
    for (let i = 0; i + 2 < part.points.length; i += 3) { const at = nearestPoint(list, part.points[i] - node.pivot[0], part.points[i + 1] - node.pivot[1], part.points[i + 2] - node.pivot[2], reach); if (at >= 0) wanted.add(at); }
    return wanted;
  }
  private dropPart(item: THREE.Object3D): void {
    item.traverse((child) => (child as THREE.Mesh).geometry?.dispose());
    this.detach(item);
  }
  /** The chosen parts in the accent colour, drawn again when they or the pieces change. */
  private drawParts(): void {
    const parts = this.choosingParts() ? this.options?.parts ?? [] : [], accent = this.options?.accent ?? '#5b92ff';
    const key = JSON.stringify(parts) + accent + parts.map((part) => { const object = this.stage.object(part.id) as THREE.Mesh | undefined; return object?.geometry?.uuid ?? ''; }).join();
    if (key === this.partKey) return;
    this.partKey = key;
    for (const item of this.partMarks) this.dropPart(item);
    this.partMarks = [];
    for (const ink of [this.partInk, this.partFace, this.partDots]) ink.color.set(accent);
    for (const part of parts) { const drawing = this.partDrawing(part, false); if (drawing) { this.attach(part.id, drawing); this.partMarks.push(drawing); } }
  }
  /** The parts a press or an area would take, lit before they are taken. */
  private hoverParts(parts: PartPick[]): void {
    const key = parts.length ? JSON.stringify(parts) : '';
    if (key === this.partHoverKey) return;
    this.renderer.domElement.style.cursor = key && !this.area ? 'pointer' : '';
    this.partHoverKey = key;
    for (const item of this.partHover) this.dropPart(item);
    this.partHover = [];
    for (const part of parts) { const drawing = this.partDrawing(part, true); if (drawing) { this.attach(part.id, drawing); this.partHover.push(drawing); } }
    this.draw();
  }
  // ---- Edges: drawn for parts, chosen for fillets and chamfers (SC-0175) ----------------------------
  private readonly edgeInk = new THREE.LineBasicMaterial({ color: '#1b2330' });
  /** Chosen edges are thick, which plain lines of WebGL cannot be. */
  private readonly pickedInk = new LineMaterial({ color: 0x5b92ff, linewidth: 4, depthTest: false, transparent: true });
  /** The edges of a piece as segments in the coordinates of its shape: those the kernel drew for a part, or the sharp ones of any other shape. */
  private edgeSegments(id: string): Float32Array | null {
    const object = this.stage.object(id), node = nodeOf(this.scene!, id);
    if (!(object instanceof THREE.Mesh) || !node?.shape) return null;
    const cached = object.userData['segments'] as { key: unknown; values: Float32Array } | undefined, shape = node.shape;
    // A bent part draws its lines bent too, so they change with its geometry.
    const changed = acting(node.modifiers, this.stage.final).length > 0, key = shape.type === 'part' && !node.deform?.on && !changed ? shape.mesh : object.geometry;
    if (cached && cached.key === key) return cached.values;
    let values: Float32Array;
    if (shape.type === 'part' && !changed) {
      const lines = this.scene!.meshes.find((mesh) => mesh.id === shape.mesh)?.lines;
      if (!lines) return null;
      // Faceted curves (a sampled flank, an ellipse from the page) come as many edges between
      // faces that barely turn; a CAD program draws such a curve as one smooth face.
      const drawn = Float32Array.from(unpackFloats(lines));
      values = smoothEdges(node.deform?.on ? deformPoints(node.deform, drawn) : drawn, object.geometry, node.pivot);
    } else {
      const edges = new THREE.EdgesGeometry(object.geometry, 30);
      values = Float32Array.from(edges.getAttribute('position').array as ArrayLike<number>);
      edges.dispose();
      // The geometry stands about the insertion point; the shape does not.
      for (let i = 0; i < values.length; i += 3) for (let axis = 0; axis < 3; axis++) values[i + axis] += node.pivot[axis];
    }
    object.userData['segments'] = { key, values };
    return values;
  }
  /** Lines of the shape placed on a piece, which stands about its insertion point. */
  private lineObject(id: string, values: Float32Array, ink: THREE.LineBasicMaterial, layer: number): THREE.LineSegments {
    const node = nodeOf(this.scene!, id)!, geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(values, 3));
    geometry.translate(-node.pivot[0], -node.pivot[1], -node.pivot[2]);
    const lines = new THREE.LineSegments(geometry, ink);
    lines.layers.set(layer);
    lines.raycast = () => undefined;
    return lines;
  }
  /** The edges a CAD program draws over its parts, kept on their own layer and made again when a part changes. */
  private partEdges(): void {
    for (const node of this.scene!.nodes) {
      if (node.shape?.type !== 'part') continue;
      const object = this.stage.object(node.id), values = this.edgeSegments(node.id);
      if (!(object instanceof THREE.Mesh) || !values) continue;
      const drawn = object.userData['partEdges'] as THREE.LineSegments | undefined;
      if (drawn?.userData['of'] === values) continue;
      if (drawn) { drawn.geometry.dispose(); object.remove(drawn); }
      const lines = this.lineObject(node.id, values, this.edgeInk, 2);
      lines.userData['of'] = values;
      object.add(lines);
      object.userData['partEdges'] = lines;
    }
  }
  /** The chosen edges in the accent colour: each picked point lights the chain of segments it lies on. */
  private pickedEdges(): void {
    const pick = this.options?.edgePick, key = pick ? pick.id + ':' + pick.points.join(',') : '';
    if (this.picked?.userData['key'] === key) return;
    if (this.picked) { this.picked.geometry.dispose(); this.detach(this.picked); this.picked = undefined; }
    const values = pick && this.edgeSegments(pick.id), object = pick && this.stage.object(pick.id), node = pick && nodeOf(this.scene!, pick.id);
    if (!pick || !values || !object || !node) return;
    const chosen: number[] = [];
    for (let at = 0; at + 2 < pick.points.length; at += 3) for (const segment of edgeChain(values, nearestSegment(values, pick.points.slice(at, at + 3) as Vec3))) chosen.push(...values.subarray(segment * 6, segment * 6 + 6));
    if (!chosen.length) { this.picked = undefined; return; }
    for (let i = 0; i < chosen.length; i++) chosen[i] -= node.pivot[i % 3];
    this.picked = new LineSegments2(new LineSegmentsGeometry().setPositions(chosen), this.pickedInk);
    this.picked.raycast = () => undefined;
    this.picked.renderOrder = 6;
    this.picked.userData['key'] = key;
    this.attach(pick.id, this.picked);
  }
  private picked?: LineSegments2;
  /** The world placement of the shape of a piece: its place, with its insertion point set aside. */
  private shapeMatrix(id: string): THREE.Matrix4 | null {
    const object = this.stage.object(id), node = nodeOf(this.scene!, id);
    if (!object || !node) return null;
    object.updateWorldMatrix(true, false);
    return object.matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(-node.pivot[0], -node.pivot[1], -node.pivot[2]));
  }
  /** Where a point of the screen meets the plane of the sketch, in the coordinates of the shape. */
  private onSketch(clientX: number, clientY: number): Vec3 | null {
    const sketch = this.options?.sketch, place = sketch && this.shapeMatrix(sketch.id);
    if (!sketch || !place) return null;
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(...sketch.normal), new THREE.Vector3(...sketch.origin)).applyMatrix4(place);
    this.cast(clientX, clientY, []);
    const hit = this.ray.ray.intersectPlane(plane, new THREE.Vector3());
    return hit ? (hit.applyMatrix4(place.clone().invert()).toArray() as Vec3) : null;
  }
  /** The face of the piece being worked on under a point of the screen: a point of it and its direction. */
  private faceAt(clientX: number, clientY: number): { point: Vec3; normal: Vec3 } | null {
    const id = this.options?.facePick, object = id ? this.stage.object(id) : undefined, place = id ? this.shapeMatrix(id) : null;
    if (!(object instanceof THREE.Mesh) || !place) return null;
    const hit = this.cast(clientX, clientY, [object]).find((item) => item.object === object && item.face);
    if (!hit?.face) return null;
    const point = hit.point.clone().applyMatrix4(place.clone().invert());
    const normal = hit.face.normal.clone().transformDirection(new THREE.Matrix4().extractRotation(object.matrixWorld)).transformDirection(new THREE.Matrix4().extractRotation(place).invert());
    return { point: point.toArray() as Vec3, normal: normal.toArray() as Vec3 };
  }
  /** A view that looks straight at a plane of a piece, as a CAD program does when a sketch opens on it. */
  faceView(id: string, origin: Vec3, normal: Vec3): Pick<View3D, 'position' | 'target'> | null {
    const place = this.shapeMatrix(id);
    if (!place) return null;
    const target = new THREE.Vector3(...origin).applyMatrix4(place), facing = new THREE.Vector3(...normal).transformDirection(place);
    const distance = Math.max(0.5, this.camera.position.distanceTo(this.orbit.target));
    // Straight down or up, the eye leans a hair so that the up of the screen stays defined.
    if (Math.abs(facing.y) > 0.999) facing.z += 1e-4;
    return { position: target.clone().addScaledVector(facing.normalize(), distance).toArray(), target: target.toArray() };
  }
  /** Segments of the edges of a piece that lie on a plane, in the coordinates of its shape, for sketches to snap to. */
  planeEdges(id: string, origin: Vec3, normal: Vec3): number[] {
    const values = this.edgeSegments(id);
    if (!values) return [];
    const n = new THREE.Vector3(...normal).normalize(), o = new THREE.Vector3(...origin), p = new THREE.Vector3(), q = new THREE.Vector3();
    const size = new THREE.Box3().setFromArray(values).getSize(new THREE.Vector3()).length(), near = Math.max(1e-6, size * 1e-4), out: number[] = [];
    for (let at = 0; at + 5 < values.length; at += 6) {
      p.set(values[at], values[at + 1], values[at + 2]);
      q.set(values[at + 3], values[at + 4], values[at + 5]);
      if (Math.abs(p.clone().sub(o).dot(n)) <= near && Math.abs(q.clone().sub(o).dot(n)) <= near) out.push(...values.subarray(at, at + 6));
    }
    return out;
  }
  /** How many units of the shape of a piece a pixel of the screen measures near a point of it. */
  /** Where a picture goes that is dropped on a point of the screen, or pasted in the middle of the view. */
  picturePlace(at?: { clientX: number; clientY: number }): PicturePlace {
    const box = this.host.getBoundingClientRect(), camera = this.camera, target = this.orbit.target;
    camera.updateMatrixWorld();
    this.cast(at?.clientX ?? box.left + box.width / 2, at?.clientY ?? box.top + box.height / 2, []);
    const distance = camera.position.distanceTo(target), tall = camera instanceof THREE.OrthographicCamera ? (camera.top - camera.bottom) / camera.zoom : 2 * distance * Math.tan((camera.fov * Math.PI) / 360);
    return placePicture(this.ray.ray, target, camera.getWorldDirection(new THREE.Vector3()), distance, tall);
  }
  unitsPerPixel(id: string, point: Vec3): number {
    const place = this.shapeMatrix(id), height = Math.max(1, this.host.clientHeight);
    if (!place) return 0.01;
    const world = new THREE.Vector3(...point).applyMatrix4(place), grown = new THREE.Vector3().setFromMatrixScale(place), scale = (Math.abs(grown.x) + Math.abs(grown.y) + Math.abs(grown.z)) / 3 || 1;
    const camera = this.camera, pixel = camera instanceof THREE.OrthographicCamera ? (camera.top - camera.bottom) / camera.zoom / height : (2 * world.distanceTo(camera.position) * Math.tan((camera.fov * Math.PI) / 360)) / height;
    return pixel / scale;
  }
  private snapMark?: THREE.Sprite;
  private sizeMarks?: THREE.Group;
  /** The measures of the shapes of a sketch, written on the plane at a fixed size on the screen. */
  private drawLabels(): void {
    const sketch = this.options?.sketch, labels = sketch?.labels ?? [], node = sketch && nodeOf(this.scene!, sketch.id), key = sketch ? sketch.id + JSON.stringify(labels) : '';
    if (this.sizeMarks?.userData['key'] !== key) {
      if (this.sizeMarks) { clear(this.sizeMarks); this.detach(this.sizeMarks); this.sizeMarks = undefined; }
      if (!sketch || !node || !labels.length) return;
      const group = new THREE.Group();
      for (const label of labels) {
        const mark = textBadge(label.text);
        mark.position.set(label.point[0] - node.pivot[0], label.point[1] - node.pivot[1], label.point[2] - node.pivot[2]);
        mark.userData['at'] = label.point;
        group.add(mark);
      }
      group.userData['key'] = key;
      this.attach(sketch.id, group);
      this.sizeMarks = group;
    }
    for (const mark of this.sizeMarks?.children ?? []) {
      const pixel = this.unitsPerPixel(sketch!.id, mark.userData['at'] as Vec3), aspect = mark.userData['aspect'] as number;
      mark.scale.set(20 * aspect * pixel, 20 * pixel, 1);
    }
  }
  private extrusion?: THREE.Group;
  private depthDrag = false;
  /** The mark of the point a sketch snaps to, its shape saying the kind, as a CAD program shows it. */
  private drawSnap(): void {
    const sketch = this.options?.sketch, snap = sketch?.snap, object = sketch && this.stage.object(sketch.id), node = sketch && nodeOf(this.scene!, sketch.id);
    if (!snap || !object || !node) { this.detach(this.snapMark); return; }
    const kind = snap.kind;
    if (this.snapMark?.userData['kind'] !== kind) { this.detach(this.snapMark); (this.snapMark?.material as THREE.SpriteMaterial | undefined)?.map?.dispose(); this.snapMark?.material.dispose(); this.snapMark = snapBadge(kind); }
    const mark = this.snapMark!;
    mark.position.set(snap.point[0] - node.pivot[0], snap.point[1] - node.pivot[1], snap.point[2] - node.pivot[2]);
    mark.scale.setScalar(18 * this.unitsPerPixel(sketch.id, snap.point));
    if (!mark.parent) this.attach(sketch.id, mark);
    else if (mark.parent.userData['follows'] !== sketch.id) { this.detach(mark); this.attach(sketch.id, mark); }
  }
  /** The see-through preview of an extrusion and its arrow. */
  private drawExtrusion(): void {
    const ex = this.options?.extrude, object = ex && this.stage.object(ex.id), node = ex && nodeOf(this.scene!, ex.id);
    const key = ex ? JSON.stringify([ex.id, ex.from, ex.to, ex.arrow, ex.outlines.length, ex.plane.origin, this.options?.accent]) : '';
    if (this.extrusion?.userData['key'] === key) { if (ex && this.extrusion) this.sizeArrow(ex); return; }
    if (this.extrusion) { clear(this.extrusion); this.detach(this.extrusion); this.extrusion = undefined; }
    if (!ex || !object || !node) return;
    const n = new THREE.Vector3(...ex.plane.normal).normalize(), x = new THREE.Vector3(...ex.plane.xAxis).normalize(), y = n.clone().cross(x);
    const frame = new THREE.Matrix4().makeBasis(x, y, n).setPosition(new THREE.Vector3(...ex.plane.origin).sub(new THREE.Vector3(...node.pivot)));
    const group = new THREE.Group(), accent = this.options?.accent ?? '#5b92ff', length = ex.to - ex.from;
    if (Math.abs(length) > 1e-9) {
      const shapes = ex.outlines.map((outline) => {
        const shape = new THREE.Shape(pairs(outline.points));
        for (const hole of outline.holes) shape.holes.push(new THREE.Path(pairs(hole)));
        return shape;
      });
      const geometry = new THREE.ExtrudeGeometry(shapes, { depth: Math.abs(length), bevelEnabled: false, curveSegments: 1 }).translate(0, 0, Math.min(ex.from, ex.to)).applyMatrix4(frame);
      const solid = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }));
      solid.raycast = () => undefined;
      group.add(solid);
    }
    const base = new THREE.Vector3(...ex.base).sub(new THREE.Vector3(...node.pivot)), tip = base.clone().addScaledVector(n, ex.arrow);
    const shaft = new LineSegments2(new LineSegmentsGeometry().setPositions([...base.toArray(), ...tip.toArray()]), this.sketchInk);
    shaft.raycast = () => undefined;
    const handle = snapBadge('handle');
    handle.position.copy(tip);
    handle.userData['tip'] = true;
    group.add(shaft, handle);
    group.renderOrder = 8;
    group.userData['key'] = key;
    this.attach(ex.id, group);
    this.extrusion = group;
    this.sizeArrow(ex);
  }
  private sizeArrow(ex: NonNullable<ViewportOptions['extrude']>): void {
    const handle = this.extrusion?.children.find((item) => item.userData['tip']);
    if (handle) handle.scale.setScalar(24 * this.unitsPerPixel(ex.id, ex.base));
  }
  /** Whether a point of the screen is on the tip of the arrow of an extrusion. */
  private onArrow(clientX: number, clientY: number): boolean {
    const handle = this.extrusion?.children.find((item) => item.userData['tip']);
    if (!handle) return false;
    const box = this.renderer.domElement.getBoundingClientRect(), q = handle.getWorldPosition(new THREE.Vector3()).project(this.camera);
    return Math.hypot(box.left + ((q.x + 1) / 2) * box.width - clientX, box.top + ((1 - q.y) / 2) * box.height - clientY) <= 14;
  }
  /** How far along the normal of the extrusion the pointer is: the nearest point of its line to the ray of the pointer. */
  private alongNormal(clientX: number, clientY: number): number | null {
    const ex = this.options?.extrude, place = ex && this.shapeMatrix(ex.id);
    if (!ex || !place) return null;
    const origin = new THREE.Vector3(...ex.base).applyMatrix4(place), direction = new THREE.Vector3(...ex.plane.normal).transformDirection(place);
    this.cast(clientX, clientY, []);
    const r = this.ray.ray, w = origin.clone().sub(r.origin), b = direction.dot(r.direction), d = direction.dot(w), e = r.direction.dot(w), den = 1 - b * b;
    if (den < 1e-9) return null;
    const t = (b * e - d) / den;
    const grown = new THREE.Vector3().setFromMatrixScale(place), scale = (Math.abs(grown.x) + Math.abs(grown.y) + Math.abs(grown.z)) / 3 || 1;
    return t / scale;
  }
  private sketchLines?: LineSegments2;
  private readonly sketchInk = new LineMaterial({ color: 0x5b92ff, linewidth: 2, depthTest: false, transparent: true });
  /** The shapes of the sketch drawn on its plane, over the piece. */
  private drawSketch(): void {
    const sketch = this.options?.sketch, key = sketch ? sketch.id + ':' + sketch.lines.length + ':' + sketch.lines.slice(-6).join(',') : '';
    if (this.sketchLines?.userData['key'] === key) return;
    if (this.sketchLines) { this.sketchLines.geometry.dispose(); this.detach(this.sketchLines); this.sketchLines = undefined; }
    const object = sketch && this.stage.object(sketch.id), node = sketch && nodeOf(this.scene!, sketch.id);
    if (!sketch || !object || !node || sketch.lines.length < 6) return;
    const values = sketch.lines.map((value, i) => value - node.pivot[i % 3]);
    this.sketchLines = new LineSegments2(new LineSegmentsGeometry().setPositions(values), this.sketchInk);
    this.sketchLines.raycast = () => undefined;
    this.sketchLines.renderOrder = 7;
    this.sketchLines.userData['key'] = key;
    this.attach(sketch.id, this.sketchLines);
  }
  /** Whether two points of a piece lie on the same edge, so that a second press on it takes it back. */
  sameEdge(id: string, a: Vec3, b: Vec3): boolean {
    const values = this.edgeSegments(id);
    return !!values && edgeChain(values, nearestSegment(values, a)).includes(nearestSegment(values, b));
  }
  /**
   * The visible edge of the piece being worked on nearest to a point of the screen, as a CAD
   * program finds it: measured in pixels on the screen, within a few of them, and never an edge
   * that a face of the piece hides. Returns its segment and the point of it under the pointer.
   */
  private edgeNear(clientX: number, clientY: number, id = this.options?.edgePick?.id): { segment: number; point: Vec3 } | null {
    const object = id ? this.stage.object(id) : undefined, values = id ? this.edgeSegments(id) : null, place = id ? this.shapeMatrix(id) : null;
    if (!id || !(object instanceof THREE.Mesh) || !values || !place) return null;
    const box = this.renderer.domElement.getBoundingClientRect(), reach = 8;
    const screen = (v: THREE.Vector3) => { const q = v.clone().project(this.camera); return new THREE.Vector2(box.left + ((q.x + 1) / 2) * box.width, box.top + ((1 - q.y) / 2) * box.height); };
    const mouse = new THREE.Vector2(clientX, clientY), a = new THREE.Vector3(), b = new THREE.Vector3();
    const found: { segment: number; gap: number; t: number }[] = [];
    for (let segment = 0; segment * 6 + 5 < values.length; segment++) {
      const at = segment * 6;
      a.set(values[at], values[at + 1], values[at + 2]).applyMatrix4(place);
      b.set(values[at + 3], values[at + 4], values[at + 5]).applyMatrix4(place);
      const p = screen(a), q = screen(b), along = q.clone().sub(p), length = along.lengthSq();
      const t = length > 0 ? Math.max(0, Math.min(1, mouse.clone().sub(p).dot(along) / length)) : 0;
      const gap = p.clone().add(along.multiplyScalar(t)).distanceTo(mouse);
      if (gap <= reach) found.push({ segment, gap, t });
    }
    found.sort((x, y) => x.gap - y.gap);
    const back = place.clone().invert(), size = values.length ? new THREE.Box3().setFromArray(values).getSize(new THREE.Vector3()).length() : 1;
    for (const { segment, t } of found) {
      const at = segment * 6;
      a.set(values[at], values[at + 1], values[at + 2]).applyMatrix4(place);
      b.set(values[at + 3], values[at + 4], values[at + 5]).applyMatrix4(place);
      const point = a.clone().lerp(b, t), eye = this.camera instanceof THREE.OrthographicCamera ? point.clone().add(this.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(-1000)) : this.camera.position.clone();
      // An edge behind a face is hidden: the face is met first on the way from the eye.
      const towards = point.clone().sub(eye), distance = towards.length();
      this.ray.set(eye, towards.normalize());
      const hit = this.ray.intersectObject(object, false)[0];
      if (hit && hit.distance < distance - size * 1e-3) continue;
      return { segment, point: point.applyMatrix4(back).toArray() as Vec3 };
    }
    return null;
  }
  /** The point of an edge of the piece being worked on under the screen, in the coordinates of its shape. */
  private edgeAt(clientX: number, clientY: number): Vec3 | null { return this.edgeNear(clientX, clientY)?.point ?? null; }
  /** The edge under the pointer, lit before it is pressed. */
  private hovered?: LineSegments2;
  // ---- Free-form deformation (SC-0186) ---------------------------------------------------------
  private latticeStart?: number[];
  private latticeMark?: THREE.Group;
  private latticeKey = '';
  private readonly latticeInk = new THREE.LineBasicMaterial({ color: 0xe8a33d, transparent: true, opacity: 0.75, depthTest: false });
  private readonly latticeDots = new THREE.PointsMaterial({ color: 0xe8a33d, size: 7, sizeAttenuation: false, depthTest: false });
  /** The box and the marks of lights are amber already, so what is lit of them turns blue. */
  private readonly latticeHoverDots = new THREE.PointsMaterial({ color: 0x8fb4ff, size: 11, sizeAttenuation: false, depthTest: false, transparent: true });
  private readonly latticeChosenDots = new THREE.PointsMaterial({ color: 0x5b92ff, size: 11, sizeAttenuation: false, depthTest: false });
  // ---- Edit mode (SC-0188) ---------------------------------------------------------------------
  private readonly editView = new EditView({
    camera: () => this.camera, screenOf: (world) => this.screenOf(world), place: (id) => this.shapeMatrix(id), pivot: (id) => nodeOf(this.scene!, id)?.pivot ?? null,
    attach: (id, item) => this.attach(id, item), detach: (item) => this.detach(item),
    picture: (geometry, place) => {
      const pass = this.idPass([{ id: 'edit', geometry, place }]);
      return pass && { width: pass.width, height: pass.height, triangleAt: (x, y) => { const [piece, triangle] = this.seenAt(pass, x, y); return piece ? triangle : -1; } };
    },
  });
  private viewOfEdit(): EditView { this.editView.size = { width: this.host.clientWidth, height: this.host.clientHeight }; return this.editView; }
  /** The handles stand at the middle of what is chosen in the mesh, along the axes of the world or of the piece. */
  private graspEdit(options: ViewportOptions): void {
    const edit = options.edit!, place = this.shapeMatrix(edit.id), middle = edit.pull || edit.still ? null : this.editView.middle(edit);
    if (!place || !middle) { this.handles.detach(); return; }
    const turn = new THREE.Quaternion();
    place.decompose(new THREE.Vector3(), turn, new THREE.Vector3());
    this.hold.position.copy(middle);
    this.hold.quaternion.copy(options.local || options.gizmo === 'size' ? turn : new THREE.Quaternion());
    this.hold.scale.set(1, 1, 1);
    this.hold.updateMatrixWorld();
    if (this.handles.object !== this.hold) this.handles.attach(this.hold);
  }
  /** A drag of the handles: the pieces, what is chosen in a mesh, or the chosen points of a box. */
  private dragged(done: boolean): void {
    if (this.options?.edit) {
      const at = this.shapeMatrix(this.options.edit.id);
      if (at) this.events.editMove?.(at.clone().invert().multiply(new THREE.Matrix4().fromArray(this.moved())).multiply(at).toArray(), done);
      return;
    }
    const edit = this.options?.lattice;
    if (!edit) { this.events.drag(this.moved(), done, this.keys.alt); return; }
    const place = this.shapeMatrix(edit.id);
    if (!place || !this.latticeStart) return;
    // The move of the handles in the world, as a move in the coordinates of the shape.
    const local = place.clone().invert().multiply(new THREE.Matrix4().fromArray(this.moved())).multiply(place);
    this.events.latticeMove?.(movePoints(edit.lattice, edit.chosen, local.elements, this.latticeStart).points, done);
  }
  /** A point of the box in the world. */
  private latticePoint(place: THREE.Matrix4, points: readonly number[], i: number): THREE.Vector3 { return new THREE.Vector3(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]).applyMatrix4(place); }
  /** The handles stand at the middle of the chosen points, along the axes of the world or of the piece. */
  private graspLattice(options: ViewportOptions): void {
    const edit = options.lattice!, place = this.shapeMatrix(edit.id);
    if (!place || !edit.chosen.length) { this.handles.detach(); return; }
    const middle = new THREE.Vector3();
    for (const i of edit.chosen) middle.add(this.latticePoint(place, edit.lattice.points, i));
    this.hold.position.copy(middle.divideScalar(edit.chosen.length));
    const turn = new THREE.Quaternion();
    place.decompose(new THREE.Vector3(), turn, new THREE.Vector3());
    this.hold.quaternion.copy(options.local || options.gizmo === 'size' ? turn : new THREE.Quaternion());
    this.hold.scale.set(1, 1, 1);
    this.hold.updateMatrixWorld();
    if (this.handles.object !== this.hold) this.handles.attach(this.hold);
  }
  /** The point of the box nearest a point of the screen, within 10 pixels, or -1. */
  private latticeAt(clientX: number, clientY: number): number {
    const edit = this.options?.lattice, place = edit && this.shapeMatrix(edit.id);
    if (!edit || !place) return -1;
    const mouse = this.local(clientX, clientY);
    let best = -1, gap = 10;
    for (let i = 0; i < edit.lattice.points.length / 3; i++) {
      const p = this.screenOf(this.latticePoint(place, edit.lattice.points, i)), d = p ? Math.hypot(p.x - mouse.x, p.y - mouse.y) : Infinity;
      if (d <= gap) { gap = d; best = i; }
    }
    return best;
  }
  /** The points of the box inside an area; they are drawn over everything, so none is hidden. */
  private latticeIn(region: Region): number[] {
    const edit = this.options?.lattice, place = edit && this.shapeMatrix(edit.id), out: number[] = [];
    if (!edit || !place) return out;
    for (let i = 0; i < edit.lattice.points.length / 3; i++) { const p = this.screenOf(this.latticePoint(place, edit.lattice.points, i)); if (p && region.contains(p)) out.push(i); }
    return out;
  }
  /** The box: lines between neighbouring points, its points, and the chosen ones in the accent colour. */
  private drawLattice(): void {
    const edit = this.options?.lattice, node = edit && nodeOf(this.scene!, edit.id);
    const key = edit && node ? edit.id + edit.lattice.points.join() + '|' + edit.chosen.join() + node.pivot.join() + (this.options?.accent ?? '') : '';
    if (key === this.latticeKey) return;
    this.latticeKey = key;
    if (this.latticeMark) { this.latticeMark.traverse((item) => (item as THREE.Mesh).geometry?.dispose()); this.detach(this.latticeMark); this.latticeMark = undefined; }
    if (!edit || !node) return;
    const { points, count: [nx, ny, nz] } = edit.lattice, at = (i: number, j: number, k: number) => (k * ny + j) * nx + i, lines: number[] = [];
    const corner = (n: number) => [points[n * 3] - node.pivot[0], points[n * 3 + 1] - node.pivot[1], points[n * 3 + 2] - node.pivot[2]];
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (i + 1 < nx) lines.push(...corner(at(i, j, k)), ...corner(at(i + 1, j, k)));
      if (j + 1 < ny) lines.push(...corner(at(i, j, k)), ...corner(at(i, j + 1, k)));
      if (k + 1 < nz) lines.push(...corner(at(i, j, k)), ...corner(at(i, j, k + 1)));
    }
    const all = Array.from({ length: points.length / 3 }, (_, n) => n), chosen = new Set(edit.chosen);
    const group = new THREE.Group(), dots = (list: number[], ink: THREE.PointsMaterial) => new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(list.flatMap(corner), 3)), ink);
    this.latticeChosenDots.color.set(this.options?.accent ?? '#5b92ff');
    group.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)), this.latticeInk), dots(all.filter((n) => !chosen.has(n)), this.latticeDots), dots(edit.chosen.slice(), this.latticeChosenDots));
    group.traverse((item) => { item.raycast = () => undefined; item.renderOrder = 8; });
    this.attach(edit.id, group);
    this.latticeMark = group;
  }
  private readonly hoverInk = new LineMaterial({ color: HOVER, linewidth: 4, depthTest: false, transparent: true, opacity: 0.8 });
  private hover(clientX: number, clientY: number): void {
    const id = this.options?.edgePick?.id, near = id ? this.edgeNear(clientX, clientY) : null, key = near ? `${id}:${near.segment}` : '';
    if ((this.hovered?.userData['key'] ?? '') === key) return;
    this.renderer.domElement.style.cursor = near ? 'pointer' : '';
    if (this.hovered) { this.hovered.geometry.dispose(); this.detach(this.hovered); this.hovered = undefined; }
    const values = id ? this.edgeSegments(id) : null, object = id ? this.stage.object(id) : undefined, node = id ? nodeOf(this.scene!, id) : undefined;
    if (near && values && object && node) {
      const chain = edgeChain(values, near.segment).flatMap((segment) => Array.from(values.subarray(segment * 6, segment * 6 + 6)).map((value, i) => value - node.pivot[i % 3]));
      this.hovered = new LineSegments2(new LineSegmentsGeometry().setPositions(chain), this.hoverInk);
      this.hovered.raycast = () => undefined;
      this.hovered.renderOrder = 5;
      this.hovered.userData['key'] = key;
      this.attach(id!, this.hovered);
    }
    this.draw();
  }
  // ---- Lines in space (SC-0191) -------------------------------------------------------------------
  /**
   * Where a press falls. A point or an edge of the mesh being edited comes first. The first point may
   * lie on a piece, and the line goes on along the plane of that face; otherwise it is drawn on a level
   * through the last point (the ground at first), or on the plane a view from a side looks at.
   */
  penAt(clientX: number, clientY: number, shift = false, facing = false): PenTarget | null {
    const o = this.options, edit = o?.edit ?? null, place = edit && this.shapeMatrix(edit.id);
    if (!o || !this.scene) return null;
    const back = place?.clone().invert(), local = (p: THREE.Vector3) => (back ? p.clone().applyMatrix4(back) : p).toArray() as Vec3;
    const ahead = this.camera.getWorldDirection(new THREE.Vector3()), flat = this.camera instanceof THREE.OrthographicCamera;
    const target = (world: THREE.Vector3, normal: THREE.Vector3, extra: Partial<PenTarget> = {}): PenTarget => {
      const eye = flat ? ahead.clone().negate() : this.camera.position.clone().sub(world);
      return { world: world.toArray() as Vec3, at: local(world), normal: normal.toArray() as Vec3, eye: (back ? eye.transformDirection(back) : eye.normalize()).toArray() as Vec3, ...extra };
    };
    const from = o.pen?.from ? new THREE.Vector3(...o.pen.from).applyMatrix4(place ?? new THREE.Matrix4()) : null, origin = from ?? new THREE.Vector3();
    const axis = ahead.toArray().map(Math.abs), most = axis.indexOf(Math.max(...axis)), straight = new THREE.Vector3().setComponent(most, -Math.sign(ahead.getComponent(most)));
    // Seen from its edge a level cannot be pressed: the plane that faces the view takes its place.
    let normal = facing ? ahead.clone().negate() : (flat && axis[most] > 0.999) || axis[1] < 0.17 ? straight : new THREE.Vector3(0, 1, 0);
    if (!facing && o.pen?.normal && from) { const kept = new THREE.Vector3(...o.pen.normal); if (Math.abs(kept.dot(ahead)) > 0.17) normal = kept; }
    this.cast(clientX, clientY, []);
    const ray = this.ray.ray.clone();
    if (edit && place) {
      const mouse = this.local(clientX, clientY), view = this.viewOfEdit(), point = view.at({ ...edit, kind: 'vertex' }, mouse.x, mouse.y).points[0], world = (i: number) => new THREE.Vector3(...edit.mesh.points[i]).applyMatrix4(place);
      if (point !== undefined) return target(world(point), normal, { point });
      const key = view.at({ ...edit, kind: 'edge' }, mouse.x, mouse.y).edges[0];
      if (key) { const edge = key.split(',').map(Number) as [number, number], on = new THREE.Vector3(); ray.distanceSqToSegment(world(edge[0]), world(edge[1]), undefined, on); return target(on, normal, { edge }); }
    }
    let world: THREE.Vector3 | null = null, base = origin;
    const onSurface = !facing && !!o.pen?.onSurface;
    if ((!from || onSurface) && !facing) {
      // The mesh being drawn lies on the surface too, and is not what the points are put on.
      const others = this.candidates().filter(({ node }) => !onSurface || node.id !== edit?.id), hit = this.cast(clientX, clientY, others.map(({ object }) => object)).find((item) => item.face && item.object.userData['piece']);
      if (hit) { world = hit.point.clone(); base = world.clone(); normal = hit.face!.normal.clone().transformDirection(hit.object.matrixWorld); if (normal.dot(ray.direction) > 0) normal.negate(); }
    }
    if (onSurface) return world && target(world, normal);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, base);
    world ??= ray.intersectPlane(plane, new THREE.Vector3());
    // Near the horizon a pixel is worth a street.
    if (!world || (!flat && world.distanceTo(ray.origin) > 1e3 * Math.max(1, this.camera.position.distanceTo(this.orbit.target)))) return null;
    if (shift && from) {
      // As on the page, Shift keeps the line to steps of 45 degrees on its plane.
      const across = new THREE.Vector3(Math.abs(normal.x) > 0.9 ? 0 : 1, 0, Math.abs(normal.x) > 0.9 ? 1 : 0).projectOnPlane(normal).normalize(), up = normal.clone().cross(across), way = world.clone().sub(from);
      const turn = (Math.round(Math.atan2(way.dot(up), way.dot(across)) / (Math.PI / 4)) * Math.PI) / 4, along = across.multiplyScalar(Math.cos(turn)).add(up.multiplyScalar(Math.sin(turn)));
      world = from.clone().addScaledVector(along, way.dot(along));
    } else if (o.snap.move) { const step = o.snap.move; world.set(...(world.toArray().map((value) => Math.round(value / step) * step) as Vec3)); world.sub(normal.clone().multiplyScalar(plane.distanceToPoint(world))); }
    return target(world, normal);
  }
  private penMark?: THREE.Group;
  private penKey = '';
  /** The line a press would draw, from the last point to the pointer, and a dot where it would end: larger on a point it would meet. */
  private drawPen(target: PenTarget | null): void {
    const o = this.options, from = o?.pen?.from ?? null, key = target ? JSON.stringify([target, from]) : '';
    if (key === this.penKey) return;
    this.penKey = key;
    if (this.penMark) { scrap(this.penMark); this.penMark.removeFromParent(); this.penMark = undefined; }
    if (target) {
      const group = new THREE.Group(), place = o!.edit && this.shapeMatrix(o!.edit.id), start = from && new THREE.Vector3(...from).applyMatrix4(place ?? new THREE.Matrix4()).toArray(), met = target.point !== undefined || !!target.edge;
      const add = (item: THREE.Object3D) => { item.raycast = () => undefined; item.frustumCulled = false; item.renderOrder = 11; group.add(item); };
      if (start) add(new LineSegments2(new LineSegmentsGeometry().setPositions([...start, ...target.world]), this.hoverInk));
      add(new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(target.world, 3)), met ? this.penMeets : this.penDots));
      this.overlays.add(group);
      this.penMark = group;
    }
    this.draw();
  }
  private readonly penDots = new THREE.PointsMaterial({ color: HOVER, size: 8, sizeAttenuation: false, depthTest: false, transparent: true });
  private readonly penMeets = new THREE.PointsMaterial({ color: HOVER, size: 14, sizeAttenuation: false, depthTest: false, transparent: true });
  /** The lines and the lone points of each mesh, which have no surface to be seen by. In Edit mode the mesh draws its own. */
  private readonly loose = new Map<string, { key: string; mesh: string; item: THREE.Object3D; ends: Float32Array }>();
  private readonly looseInks = { plain: new LineMaterial({ color: 0xaebfdd, linewidth: 2 }), chosen: new LineMaterial({ color: 0x5b92ff, linewidth: 3 }), hover: new LineMaterial({ color: HOVER, linewidth: 3 }) };
  private readonly looseDots = { plain: new THREE.PointsMaterial({ color: 0xaebfdd, size: 7, sizeAttenuation: false }), chosen: new THREE.PointsMaterial({ color: 0x5b92ff, size: 9, sizeAttenuation: false }), hover: new THREE.PointsMaterial({ color: HOVER, size: 9, sizeAttenuation: false }) };
  private drawLoose(): void {
    const scene = this.scene!, o = this.options!, left = new Set(this.loose.keys()), meshes = new Map(scene.meshes.map((mesh) => [mesh.id, mesh]));
    const dark = new THREE.Color(o.background).getHSL({ h: 0, s: 0, l: 0 }).l < 0.5;
    for (const inks of [this.looseInks, this.looseDots]) { inks.plain.color.set(dark ? '#aebfdd' : '#2b3850'); inks.chosen.color.set(o.accent); }
    for (const node of scene.nodes) {
      const stored = node.shape?.type === 'mesh' ? meshes.get(node.shape.mesh)?.polygons : undefined, object = this.stage.object(node.id);
      if (!stored || !object || !shown(object) || o.edit?.id === node.id || node.deform?.on) continue;
      const known = this.loose.get(node.id), mesh = (node.shape as { mesh: string }).mesh;
      let ends = known?.mesh === mesh ? known.ends : null;
      if (!ends) {
        const lines = unpackIndices(stored.edges), points = unpackFloats(stored.points), used = new Set([...unpackIndices(stored.corners), ...lines]);
        // A lone point is kept as a line of no length.
        const pairs = [...lines, ...(used.size * 3 === points.length ? [] : Array.from({ length: points.length / 3 }, (_, i) => i).filter((i) => !used.has(i)).flatMap((i) => [i, i]))];
        ends = Float32Array.from(pairs.flatMap((i) => [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]));
      }
      if (!ends.length) continue;
      left.delete(node.id);
      const look = this.chosen.includes(node.id) ? 'chosen' : this.hoverPieces.includes(node.id) ? 'hover' : 'plain', key = [mesh, look, node.pivot].join();
      if (known?.key === key) continue;
      if (known) { scrap(known.item); this.detach(known.item); }
      const group = new THREE.Group(), long: number[] = [], dots: number[] = [];
      for (let i = 0; i < ends.length; i += 6) { const pair = Array.from(ends.subarray(i, i + 6), (value, k) => value - node.pivot[k % 3]); if (pair[0] === pair[3] && pair[1] === pair[4] && pair[2] === pair[5]) dots.push(...pair.slice(0, 3)); else long.push(...pair); }
      if (long.length) group.add(new LineSegments2(new LineSegmentsGeometry().setPositions(long), this.looseInks[look]));
      if (dots.length) group.add(new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(dots, 3)), this.looseDots[look]));
      for (const item of group.children) { item.raycast = () => undefined; item.frustumCulled = false; }
      this.attach(node.id, group);
      this.loose.set(node.id, { key, mesh, item: group, ends });
    }
    for (const id of left) { const { item } = this.loose.get(id)!; scrap(item); this.detach(item); this.loose.delete(id); }
  }
  /** The ends of each loose line of the pieces that can be chosen, on the screen and in the world. */
  private *looseOnScreen(): Generator<{ id: string; p: Point; q: Point; a: THREE.Vector3; b: THREE.Vector3 }> {
    for (const [id, { ends }] of this.loose) {
      const place = nodeOf(this.scene!, id)?.locked ? null : this.shapeMatrix(id);
      if (place) for (let i = 0; i < ends.length; i += 6) {
        const a = new THREE.Vector3().fromArray(ends, i).applyMatrix4(place), b = new THREE.Vector3().fromArray(ends, i + 3).applyMatrix4(place), p = this.screenOf(a), q = this.screenOf(b);
        if (p && q) yield { id, p, q, a, b };
      }
    }
  }
  /** The piece whose line passes within 7 pixels of the pointer, and how far from the eye. */
  private looseAt(clientX: number, clientY: number): { id: string; far: number } | null {
    const mouse = this.local(clientX, clientY);
    let gap = 7, found: { id: string; far: number } | null = null;
    for (const { id, p, q, a, b } of this.looseOnScreen()) {
      const dx = q.x - p.x, dy = q.y - p.y, size = dx * dx + dy * dy, t = size > 0 ? Math.max(0, Math.min(1, ((mouse.x - p.x) * dx + (mouse.y - p.y) * dy) / size)) : 0, away = Math.hypot(p.x + dx * t - mouse.x, p.y + dy * t - mouse.y);
      if (away <= gap) { gap = away; found = { id, far: a.clone().lerp(b, t).distanceTo(this.camera.position) }; }
    }
    return found;
  }
  /** The piece under a point of the screen; a light or a camera is taken by its mark. */
  at(clientX: number, clientY: number): string | null {
    const line = this.loose.size ? this.looseAt(clientX, clientY) : null;
    if (line) {
      const front = this.cast(clientX, clientY, this.candidates().map(({ object }) => object)).find((item) => item.object.userData['piece']);
      if (!front || front.point.distanceTo(this.camera.position) > line.far * 0.995) return line.id;
    }
    const hits = this.cast(clientX, clientY, [this.aids, this.stage.root]);
    for (const { object } of hits) {
      const id = (object.userData['marks'] ?? object.userData['piece']) as string | undefined;
      const node = id ? nodeOf(this.scene!, id) : undefined;
      if (node && !node.locked && shown(object)) return node.id;
    }
    return null;
  }
  cast(clientX: number, clientY: number, objects: THREE.Object3D[]): THREE.Intersection[] {
    const box = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((clientX - box.left) / box.width) * 2 - 1, 1 - ((clientY - box.top) / box.height) * 2), this.camera);
    this.ray.params.Line.threshold = this.camera.position.distanceTo(this.orbit.target) / 150;
    return this.ray.intersectObjects(objects, true);
  }
  /** Where a point of the screen meets the ground, for placing new pieces. */
  ground(clientX: number, clientY: number): Vec3 | null {
    this.cast(clientX, clientY, []);
    const point = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
    return point ? point.toArray() : null;
  }

  private working: string | null = null;
  show(scene: Scene3D, chosen: readonly string[], options: ViewportOptions): void {
    const old = this.scene, oldOptions = this.options;
    this.scene = scene;
    this.options = options;
    if (!options.edit?.pull) this.pullFrom = undefined;
    this.chosen = [...chosen];
    const working = options.edit && !options.edit.still ? options.edit.id : options.lattice?.id ?? null;
    // Told once, when the work begins: without its modifiers the piece would look light.
    if (working !== this.working) { this.working = working; const body = working && this.stage.object(working); this.stage.bare = body instanceof THREE.Mesh && (body.geometry.index?.count ?? 0) > 60_000 && nodeOf(scene, working!)?.modifiers ? working : null; }
    this.stage.final = options.shading === 'rendered';
    this.stage.update(scene);
    const eye = scene.view.camera;
    if (!old || old.view !== scene.view || (eye && nodeOf(old, eye)?.camera !== nodeOf(scene, eye)?.camera)) this.look(scene.view);
    else if (eye && old.nodes !== scene.nodes) this.rideCamera(eye);
    // Areas take the left button; the middle one turns the view then, and the right one moves it, as in Blender.
    this.orbit.mouseButtons = this.areaPicking() ? { LEFT: null as unknown as THREE.MOUSE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN } : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    this.handles.setMode(options.gizmo === 'turn' ? 'rotate' : options.gizmo === 'size' ? 'scale' : 'translate');
    this.handles.setSpace(options.local || options.gizmo === 'size' ? 'local' : 'world');
    this.handles.setTranslationSnap(options.snap.move || null);
    this.handles.setRotationSnap(options.snap.turn ? (options.snap.turn * Math.PI) / 180 : null);
    this.handles.setScaleSnap(options.snap.size || null);
    if (!this.dragging) this.grasp(options);
    if (old?.nodes !== scene.nodes || oldOptions?.helpers !== options.helpers || oldOptions?.accent !== options.accent || this.marks.userData['for'] !== this.chosen.join()) this.mark(options);
    this.drawLoose();
    if (!!oldOptions?.pen !== !!options.pen) this.renderer.domElement.style.cursor = options.pen ? 'crosshair' : '';
    if (!options.pen) this.drawPen(null);
    this.ruled(options);
    // What lies under a pointer that has not moved may be another thing now.
    if (this.rest) this.lightSoon();
    this.draw();
  }
  private grasp(options: ViewportOptions): void {
    // The pen presses where the handles would be, on the last point.
    if (options.pen) { this.handles.detach(); return; }
    if (options.edit) { this.graspEdit(options); return; }
    if (options.lattice) { this.graspLattice(options); return; }
    const free = this.roots().filter((node) => !node.locked && node.visible);
    if (options.gizmo === 'select' || !free.length) { this.handles.detach(); return; }
    const last = new THREE.Matrix4().fromArray(worldMatrix(this.scene!, free.at(-1)!.id)), middle = new THREE.Vector3(), turn = new THREE.Quaternion();
    for (const node of free) middle.add(new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().fromArray(worldMatrix(this.scene!, node.id))));
    last.decompose(new THREE.Vector3(), turn, new THREE.Vector3());
    this.hold.position.copy(middle.divideScalar(free.length));
    this.hold.quaternion.copy(options.local || options.gizmo === 'size' ? turn : new THREE.Quaternion());
    this.hold.scale.set(1, 1, 1);
    this.hold.updateMatrixWorld();
    // At the eye of this view the handles cannot be seen, and a press anywhere would take them.
    if (this.scene!.view.camera && this.hold.position.distanceTo(this.camera.position) < 1e-4) { this.handles.detach(); return; }
    if (this.handles.object !== this.hold) this.handles.attach(this.hold);
  }
  /** What is chosen without the pieces that already move with another chosen one. */
  private roots(): Node3D[] {
    const scene = this.scene!;
    return this.chosen.flatMap((id) => nodeOf(scene, id) ?? []).filter((node) => !this.chosen.some((other) => other !== node.id && withDescendants(scene, [other]).has(node.id)));
  }
  /** Outlines of what is chosen, and marks for lights and cameras. */
  private mark(options: ViewportOptions): void {
    clear(this.marks);
    clear(this.aids);
    this.marks.userData['for'] = this.chosen.join();
    for (const id of this.chosen) {
      const object = this.stage.object(id);
      if (!object || !(object instanceof THREE.Mesh)) continue;
    }
    this.outlined(options);
    if (!options.helpers) return;
    for (const node of this.scene!.nodes) if ((node.light || node.camera) && node.visible) {
      const object = this.stage.object(node.id)!, color = this.chosen.includes(node.id) ? options.accent : this.hoverPieces.includes(node.id) ? '#8fb4ff' : '#d7a642';
      const helper = object instanceof THREE.Camera ? cameraMark(color) : object instanceof THREE.SpotLight ? spotMark(object, color)
        : object.children[0] instanceof THREE.RectAreaLight ? areaMark(object.children[0], color) : bulb(color, object instanceof THREE.DirectionalLight);
      helper.traverse((item) => { item.userData['marks'] = node.id; });
      helper.userData['follows'] = node.id;
      helper.matrixAutoUpdate = false;
      this.aids.add(helper);
    }
  }
  private follow(): void {
    this.stage.scene.updateMatrixWorld();
    for (const group of [this.marks, this.aids, this.overlays]) for (const item of group.children) {
      const object = this.stage.object(item.userData['follows'] as string);
      if (!object) continue;
      if (group !== this.aids) item.matrix.copy(object.matrixWorld);
      else item.matrix.compose(new THREE.Vector3().setFromMatrixPosition(object.matrixWorld), object.getWorldQuaternion(new THREE.Quaternion()), new THREE.Vector3(1, 1, 1));
      item.matrixWorldNeedsUpdate = true;
    }
  }
  private ruled(options: ViewportOptions): void {
    const look = options.grid + options.gridColor;
    if (look === this.gridLook) return;
    this.gridLook = look;
    if (this.grid) { clear(this.grid); this.grid.removeFromParent(); this.grid = undefined; }
    if (!options.grid) return;
    this.grid = new THREE.Group();
    for (const [size, parts, opacity] of [[20, 200, 0.12], [20, 20, 0.4]] as const) {
      const grid = new THREE.GridHelper(size, parts, options.gridColor, options.gridColor);
      Object.assign(grid.material, { transparent: true, opacity, depthWrite: false });
      this.grid.add(grid);
    }
    const axis = (to: Vec3, color: string) => new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...to).multiplyScalar(-10), new THREE.Vector3(...to).multiplyScalar(10)]), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.7 }));
    this.grid.add(axis([1, 0, 0], '#e0475b'), axis([0, 0, 1], '#3f7de0'));
    this.stage.scene.add(this.grid);
  }

  look(view: View3D): void {
    this.camera = cameraOf(view, this.stage, this.aspect());
    this.orbit.object = this.camera;
    this.handles.camera = this.camera;
    if (view.camera) {
      // The controls would level the view: a camera turned on its side is seen as it is.
      this.aimAhead();
      this.orbit.enabled = false;
    } else {
      this.orbit.target.set(...view.target);
      this.orbit.enabled = true;
      this.orbit.update();
    }
    this.draw();
  }
  /** Follows the camera of the scene this view looks through, moved by itself or by what it hangs from. */
  private rideCamera(id: string): void {
    const through = this.stage.object(id);
    if (!through) return;
    through.updateWorldMatrix(true, false);
    through.matrixWorld.decompose(this.camera.position, this.camera.quaternion, new THREE.Vector3());
    this.camera.updateMatrixWorld();
    this.aimAhead();
  }
  private aimAhead(): void {
    this.orbit.target.copy(this.camera.position).addScaledVector(new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion), 3);
  }
  /** A view that takes in some pieces, or all of them, from the side it looks from now or another. */
  framing(ids: readonly string[], from?: Vec3): Pick<View3D, 'position' | 'target'> | null {
    this.stage.scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const id of ids.length ? ids : this.scene!.nodes.filter((node) => node.shape && node.visible).map((node) => node.id)) {
      const object = this.stage.object(id);
      // A light or a camera has no surface: where it stands is what has to be seen.
      if (object) box.expandByObject(object).expandByPoint(object.getWorldPosition(new THREE.Vector3()));
      const ends = this.loose.get(id)?.ends, place = ends && this.shapeMatrix(id);
      if (ends && place) for (let i = 0; i < ends.length; i += 3) box.expandByPoint(new THREE.Vector3().fromArray(ends, i).applyMatrix4(place));
    }
    if (box.isEmpty()) return null;
    const ball = box.getBoundingSphere(new THREE.Sphere()), direction = from ? new THREE.Vector3(...from) : this.camera.position.clone().sub(this.orbit.target);
    const narrow = Math.min(1, this.aspect()), distance = Math.max(0.05, ball.radius) / Math.sin(Math.atan(Math.tan((this.scene!.view.fov * Math.PI) / 360) * narrow)) * 1.15;
    return { position: ball.center.clone().addScaledVector(direction.normalize(), distance).toArray(), target: ball.center.toArray() };
  }
  /** The box of a piece by itself, about its insertion point. */
  bounds(id: string): { min: Vec3; max: Vec3 } | null {
    const object = this.stage.object(id);
    if (!(object instanceof THREE.Mesh)) return null;
    object.geometry.computeBoundingBox();
    const box = object.geometry.boundingBox as THREE.Box3;
    return { min: box.min.toArray(), max: box.max.toArray() };
  }
  private aspect(): number { return Math.max(0.1, this.host.clientWidth / Math.max(1, this.host.clientHeight)); }
  private resize(): void {
    this.renderer.setSize(this.host.clientWidth, this.host.clientHeight);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(this.host.clientWidth, this.host.clientHeight);
    // The same move of the hand turns every view as much, however small the view: the controls
    // measure it against their own height, and a quarter of the screen would turn twice as fast.
    this.orbit.rotateSpeed = Math.min(1.5, Math.max(0.2, this.host.clientHeight / 720));
    this.orbit.panSpeed = 1;
    shaped(this.camera, this.aspect());
    this.draw();
  }
  /** Draws once at the next frame, however many things asked for it. */
  draw(): void {
    this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.paint(); });
  }
  /**
   * The outline pass reads depth the way its camera does, so a view that changes between
   * perspective and none makes a new one. What is chosen is outlined with what hangs from it.
   */
  private outlined(options = this.options): void {
    if (!options) return;
    const flat = this.camera instanceof THREE.OrthographicCamera;
    if (!this.outlinePass || this.outlineFlat !== flat) {
      for (const pass of [this.outlinePass, this.hoverPass]) if (pass) { this.composer.removePass(pass); pass.dispose(); }
      this.hoverPass = undefined;
      this.outlinePass = new OutlinePass(new THREE.Vector2(Math.max(1, this.host.clientWidth), Math.max(1, this.host.clientHeight)), this.stage.scene, this.camera);
      this.outlineFlat = flat;
      Object.assign(this.outlinePass, { edgeStrength: 3, edgeThickness: 1, edgeGlow: 0 });
      // After the tone of the screen, so the outline keeps the very accent colour.
      this.composer.addPass(this.outlinePass);
    }
    this.outlinePass.renderCamera = this.camera;
    this.outlinePass.visibleEdgeColor.set(options.accent);
    this.outlinePass.hiddenEdgeColor.set(options.accent).multiplyScalar(0.35);
    // While edges are chosen the outline would hide them.
    const bodies = (ids: readonly string[]) => ids.flatMap((id) => this.stage.object(id) ?? []).filter((object) => !(object instanceof THREE.Light || object instanceof THREE.Camera));
    this.outlinePass.selectedObjects = options.edgePick || options.edit || this.choosingParts() ? [] : bodies(this.chosen);
    // The same outline in the colour of what a press would choose. It costs a pass, so it is there only while something is lit.
    const lit = bodies(this.hoverPieces);
    if (lit.length && !this.hoverPass) {
      this.hoverPass = new OutlinePass(new THREE.Vector2(Math.max(1, this.host.clientWidth), Math.max(1, this.host.clientHeight)), this.stage.scene, this.camera);
      Object.assign(this.hoverPass, { edgeStrength: 3, edgeThickness: 1, edgeGlow: 0 });
      this.hoverPass.visibleEdgeColor.set(HOVER);
      this.hoverPass.hiddenEdgeColor.set(HOVER).multiplyScalar(0.35);
      this.composer.addPass(this.hoverPass);
    }
    if (this.hoverPass) { this.hoverPass.enabled = lit.length > 0; this.hoverPass.renderCamera = this.camera; this.hoverPass.selectedObjects = lit; }
  }
  private effectsKey = '';
  private effectPassList: Pass[] = [];
  /** The passes of the rendered look, made again when what they show or the camera changes. */
  private syncEffects(): void {
    const full = this.options?.shading === 'rendered', effects = full ? this.scene?.world.effects : undefined;
    const w = Math.max(1, Math.round(this.host.clientWidth * this.renderer.getPixelRatio())), h = Math.max(1, Math.round(this.host.clientHeight * this.renderer.getPixelRatio()));
    const key = effects ? JSON.stringify(effects) + this.camera.uuid + w + 'x' + h : '';
    if (key === this.effectsKey) return;
    this.effectsKey = key;
    for (const pass of this.effectPassList) { this.composer.removePass(pass); pass.dispose(); }
    this.effectPassList = effects ? effectPasses(this.stage.scene, this.camera, w, h, effects) : [];
    this.effectPassList.forEach((pass, at) => this.composer.insertPass(pass, 1 + at));
  }
  private paint(): void {
    if (!this.scene || !this.options || !this.host.clientWidth) return;
    // The ground of shadows belongs to the rendered look alone.
    this.stage.catcher.visible = this.options.shading === 'rendered';
    this.syncEffects();
    this.outlined();
    this.composer.render();
  }
  private paintScene(): void {
    const { scene, options } = this;
    if (!scene || !options) return;
    const world = this.stage.scene, full = options.shading === 'rendered';
    this.follow();
    this.sizeBadges();
    this.pickedInk.resolution.set(this.host.clientWidth, this.host.clientHeight);
    this.partInk.resolution.set(this.host.clientWidth, this.host.clientHeight);
    this.partHoverInk.resolution.set(this.host.clientWidth, this.host.clientHeight);
    this.hoverInk.resolution.set(this.host.clientWidth, this.host.clientHeight);
    if (!this.options?.edgePick && this.hovered) { this.hovered.geometry.dispose(); this.detach(this.hovered); this.hovered = undefined; this.renderer.domElement.style.cursor = ''; }
    if (!options.edit) this.editView.light(null, null);
    for (const ink of Object.values(this.looseInks)) ink.resolution.set(this.host.clientWidth, this.host.clientHeight);
    this.sketchInk.resolution.set(this.host.clientWidth, this.host.clientHeight);
    this.drawSketch();
    this.drawSnap();
    this.drawLabels();
    this.drawExtrusion();
    this.partEdges();
    this.pickedEdges();
    this.drawParts();
    this.drawLattice();
    this.editView.draw(options.edit ?? null, { accent: options.accent, dark: new THREE.Color(options.background).getHSL({ h: 0, s: 0, l: 0 }).l < 0.5, width: this.host.clientWidth, height: this.host.clientHeight });
    const edges = options.shading === 'solid' || options.shading === 'material';
    const plain = options.shading === 'wire' && options.plainWires, outlines = options.shading === 'outline';
    if (plain) this.outline();
    if (outlines) this.drawOutlines(options);
    world.overrideMaterial = options.shading === 'solid' ? this.flat : options.shading === 'wire' && !plain ? this.wires : outlines ? this.blank : null;
    this.stage.surround(this.renderer, options.shading === 'material' ? 'studio' : scene.world.environment, scene.world.picture);
    world.environmentIntensity = full ? scene.world.intensity : 1;
    // The colour behind the view is painted by the page, under a transparent picture, so that
    // the tone of the screen applied at the end does not darken it.
    // The effects of the rendered look do not keep a see-through ground, so with them on the
    // colour behind is drawn in the scene; otherwise the page paints it under the picture.
    world.background = full && scene.world.background ? new THREE.Color(scene.world.background) : full && this.effectPassList.length ? new THREE.Color(options.background) : null;
    this.renderer.domElement.style.background = options.background;
    this.renderer.toneMappingExposure = this.stage.exposure.value = full ? scene.world.exposure : 1;
    // Lines and plain faces keep their very colours: tone belongs to the views that show light.
    this.renderer.toneMapping = full || options.shading === 'material' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = full;
    const lit: THREE.Object3D[] = [];
    // The lights of the scene only count when it is seen as it will be rendered.
    if (!full) this.stage.root.traverse((item) => { if (item instanceof THREE.Light && item.visible) { lit.push(item); item.intensity *= 1e-9; } });
    if (options.shading === 'solid' || options.shading === 'wire' || outlines) {
      // What helps keeps its own colours over an override.
      const helpers = [this.aids, this.marks, this.overlays, this.grid, this.handles.getHelper()].filter((item): item is THREE.Group => !!item?.visible);
      for (const item of helpers) item.visible = false;
      this.renderer.autoClear = true;
      // Plain wires are the edges of each piece, kept on a layer of their own.
      if (plain) this.camera.layers.set(1);
      this.renderer.render(world, this.camera);
      this.camera.layers.set(0);
      for (const item of helpers) item.visible = true;
      world.overrideMaterial = null;
      world.background = null;
      if (outlines) {
        // The edges and silhouettes, tested against the hidden faces drawn just before.
        this.renderer.autoClear = false;
        this.camera.layers.set(3);
        this.renderer.render(world, this.camera);
        this.camera.layers.set(0);
      }
      if (edges) {
        // The edges of parts go over the faces, without the plain material of the solid view.
        this.renderer.autoClear = false;
        this.camera.layers.set(2);
        this.renderer.render(world, this.camera);
        this.camera.layers.set(0);
      }
      this.stage.root.visible = false;
      this.renderer.autoClear = false;
      this.renderer.render(world, this.camera);
      this.renderer.autoClear = true;
      this.stage.root.visible = true;
    } else {
      if (edges) this.camera.layers.enable(2);
      void this.stage.compile(this.renderer, this.camera);
      this.renderer.render(world, this.camera);
      this.camera.layers.disable(2);
    }
    for (const item of lit) (item as THREE.Light).intensity *= 1e9;
  }
  dispose(): void {
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.lightFrame);
    this.hoverPass?.dispose();
    this.watch.disconnect();
    this.unwatch();
    this.outlinePass?.dispose();
    this.composer.dispose();
    this.orbit.dispose();
    this.handles.detach();
    this.handles.dispose();
    for (const group of [this.aids, this.marks, this.grid]) if (group) clear(group);
    this.flat.dispose();
    this.wires.dispose();
    this.edgeInk.dispose();
    this.blank.dispose();
    this.outlineInk.dispose();
    this.sketchInk.dispose();
    this.hoverInk.dispose();
    this.pickedInk.dispose();
    for (const ink of [this.partInk, this.partHoverInk, this.partFace, this.partHoverFace, this.partDots, this.partHoverDots, this.latticeInk, this.latticeDots, this.latticeHoverDots, this.latticeChosenDots]) ink.dispose();
    for (const ink of [this.penDots, this.penMeets, ...Object.values(this.looseInks), ...Object.values(this.looseDots)]) ink.dispose();
    this.editView.dispose();
    this.areaMark.remove();
    this.edgeLines.dispose();
    this.stage.root.traverse((item) => { const lines = item.userData['edges'] as THREE.LineSegments | undefined; lines?.geometry.dispose(); });
    this.stage.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

const SVG = 'http://www.w3.org/2000/svg';
/** The picture of what is seen: each pixel holds the number of its piece and of its triangle. */
const ID_VERTEX = 'attribute float triangle; varying float vTriangle; void main() { vTriangle = triangle; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const ID_FRAGMENT = 'uniform float piece; varying float vTriangle; void main() { gl_FragColor = vec4(piece, vTriangle, 0.0, 1.0); }';
function shown(object: THREE.Object3D | null): boolean {
  for (let item = object; item; item = item.parent) if (!item.visible) return false;
  return true;
}
/** Lets go of what a drawing is made of; its inks are shared and stay. */
function scrap(group: THREE.Object3D): void { group.traverse((item) => (item as THREE.Mesh).geometry?.dispose()); }
function clear(group: THREE.Group): void {
  group.traverse((item) => {
    const drawn = item as THREE.Mesh;
    if (drawn === (group as unknown) || !drawn.geometry) return;
    if (!(drawn instanceof THREE.Sprite)) drawn.geometry.dispose();
    for (const material of [drawn.material].flat()) { (material as THREE.SpriteMaterial).map?.dispose(); material.dispose(); }
  });
  group.clear();
}
const lines = (points: number[], color: string) => new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), new THREE.LineBasicMaterial({ color }));
/**
 * A light as a round badge that always faces the eye and keeps its size on the screen: a ring
 * round a soft dot, drawn once on a small canvas. It shows through pieces, as a light is no solid.
 */
function badge(color: string): THREE.Sprite {
  const canvas = document.createElement('canvas'), size = 64, context = canvas.getContext('2d')!, middle = size / 2;
  canvas.width = canvas.height = size;
  context.fillStyle = '#1b1f28aa';
  context.beginPath(); context.arc(middle, middle, 29, 0, Math.PI * 2); context.fill();
  context.strokeStyle = color; context.lineWidth = 4;
  context.beginPath(); context.arc(middle, middle, 26, 0, Math.PI * 2); context.stroke();
  const glow = context.createRadialGradient(middle, middle, 0, middle, middle, 15);
  glow.addColorStop(0, '#ffffff'); glow.addColorStop(0.45, color); glow.addColorStop(1, color + '00');
  context.fillStyle = glow;
  context.beginPath(); context.arc(middle, middle, 15, 0, Math.PI * 2); context.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  // Its size on the screen, in pixels: each view sets it before drawing, for its own camera.
  sprite.userData['pixels'] = 26;
  sprite.renderOrder = 10;
  return sprite;
}
function bulb(color: string, sun: boolean): THREE.Object3D {
  const mark = new THREE.Group();
  mark.add(badge(color));
  if (sun) mark.add(lines([0, 0, 0, 0, 0, -0.6, 0.05, 0, -0.5, 0, 0, -0.6, -0.05, 0, -0.5, 0, 0, -0.6], color));
  return mark;
}
function spotMark(light: THREE.SpotLight, color: string): THREE.Object3D {
  const points: number[] = [], reach = 0.5, wide = Math.tan(light.angle) * reach, at = (i: number) => [Math.cos((i / 24) * Math.PI * 2) * wide, Math.sin((i / 24) * Math.PI * 2) * wide, -reach];
  for (let i = 0; i < 24; i++) points.push(...at(i), ...at(i + 1), ...(i % 6 ? [] : [0, 0, 0, ...at(i)]));
  const mark = new THREE.Group();
  mark.add(lines(points, color), bulb(color, false));
  return mark;
}
function areaMark(light: THREE.RectAreaLight, color: string): THREE.Object3D {
  const mark = new THREE.Group(), helper = new RectAreaLightHelper(light, color);
  helper.dispose();
  const w = light.width / 2, h = light.height / 2;
  mark.add(lines([-w, -h, 0, w, -h, 0, w, -h, 0, w, h, 0, w, h, 0, -w, h, 0, -w, h, 0, -w, -h, 0, 0, 0, 0, 0, 0, -0.3], color), bulb(color, false));
  return mark;
}
function cameraMark(color: string): THREE.Object3D {
  const w = 0.16, h = 0.1, d = -0.3, corners = [[-w, -h, d], [w, -h, d], [w, h, d], [-w, h, d]], points: number[] = [];
  corners.forEach((corner, i) => points.push(0, 0, 0, ...corner, ...corner, ...corners[(i + 1) % 4]));
  points.push(-w * 0.5, h, d, 0, h * 1.7, d, 0, h * 1.7, d, w * 0.5, h, d);
  const mark = new THREE.Group(), body = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.12), new THREE.MeshBasicMaterial({ color, wireframe: true }));
  body.position.z = 0.06;
  mark.add(lines(points, color), body);
  return mark;
}
/**
 * Draws the view as it always has, but into the picture of the composer: the passes after it
 * add the outline of what is chosen and the colours of the screen.
 */
class DrawPass extends Pass {
  constructor(private readonly draw: () => void) { super(); this.needsSwap = false; }
  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(read);
    renderer.clear();
    this.draw();
  }
}

/** The segment of a list of x, y, z pairs nearest to a point. */
export function nearestSegment(values: ArrayLike<number>, point: Vec3): number {
  let best = 0, distance = Infinity;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3(...point), line = new THREE.Line3(), closest = new THREE.Vector3();
  for (let segment = 0; segment * 6 + 5 < values.length; segment++) {
    const at = segment * 6;
    line.set(a.set(values[at], values[at + 1], values[at + 2]), b.set(values[at + 3], values[at + 4], values[at + 5]));
    const gap = line.closestPointToPoint(p, true, closest).distanceTo(p);
    if (gap < distance) { distance = gap; best = segment; }
  }
  return best;
}
/**
 * The segments of the edge a segment belongs to: drawn edges come as chains of short segments,
 * and the chain runs on through each end that meets exactly one other segment.
 */
export function edgeChain(values: ArrayLike<number>, start: number): number[] {
  const count = Math.floor(values.length / 6), key = (at: number) => `${Math.round(values[at] * 1e6)},${Math.round(values[at + 1] * 1e6)},${Math.round(values[at + 2] * 1e6)}`;
  const ends = new Map<string, number[]>();
  for (let segment = 0; segment < count; segment++) for (const at of [segment * 6, segment * 6 + 3]) { const name = key(at); ends.set(name, [...(ends.get(name) ?? []), segment]); }
  const chain = new Set([start]), queue = [start];
  while (queue.length) {
    const segment = queue.pop()!;
    for (const at of [segment * 6, segment * 6 + 3]) {
      const meeting = ends.get(key(at)) ?? [];
      if (meeting.length !== 2) continue;
      for (const other of meeting) if (!chain.has(other)) { chain.add(other); queue.push(other); }
    }
  }
  return [...chain];
}

const pairs = (values: readonly number[]) => Array.from({ length: values.length / 2 }, (_, i) => new THREE.Vector2(values[2 * i], values[2 * i + 1]));
const SNAP_GLYPHS: Record<string, (c: CanvasRenderingContext2D) => void> = {
  vertex: (c) => c.strokeRect(20, 20, 24, 24),
  midpoint: (c) => { c.beginPath(); c.moveTo(32, 16); c.lineTo(48, 46); c.lineTo(16, 46); c.closePath(); c.stroke(); },
  intersection: (c) => { c.beginPath(); c.moveTo(18, 18); c.lineTo(46, 46); c.moveTo(46, 18); c.lineTo(18, 46); c.stroke(); },
  centre: (c) => { c.beginPath(); c.arc(32, 32, 13, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.arc(32, 32, 3.5, 0, Math.PI * 2); c.fill(); },
  tangent: (c) => { c.beginPath(); c.arc(32, 36, 11, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.moveTo(12, 25); c.lineTo(52, 25); c.stroke(); },
  handle: (c) => { c.beginPath(); c.arc(32, 32, 14, 0, Math.PI * 2); c.fill(); c.strokeStyle = '#ffffff'; c.stroke(); },
};
/** A mark that faces the eye and keeps its size on the screen: the kind of a snap, or the handle of an arrow. */
function snapBadge(kind: string): THREE.Sprite {
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d')!;
  canvas.width = canvas.height = 64;
  context.lineWidth = 5;
  context.strokeStyle = '#1b1f28';
  context.fillStyle = '#ffb020';
  context.lineJoin = 'round';
  // A dark rim under a bright line reads on light faces and on the dark ground alike.
  (SNAP_GLYPHS[kind] ?? SNAP_GLYPHS['vertex'])(context);
  context.lineWidth = 3;
  context.strokeStyle = '#ffb020';
  if (kind !== 'handle') (SNAP_GLYPHS[kind] ?? SNAP_GLYPHS['vertex'])(context);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.raycast = () => undefined;
  sprite.renderOrder = 9;
  sprite.userData['kind'] = kind;
  return sprite;
}
/** A measure written on a dark tag that faces the eye; its width to height is kept for sizing. */
function textBadge(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d')!, height = 40;
  context.font = '600 24px system-ui, sans-serif';
  const width = Math.ceil(context.measureText(text).width) + 20;
  canvas.width = width;
  canvas.height = height;
  context.fillStyle = 'rgba(27, 31, 40, 0.88)';
  context.beginPath();
  context.roundRect(0, 0, width, height, 8);
  context.fill();
  context.font = '600 24px system-ui, sans-serif';
  context.fillStyle = '#ffffff';
  context.textBaseline = 'middle';
  context.fillText(text, 10, height / 2 + 1);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.raycast = () => undefined;
  sprite.renderOrder = 9;
  sprite.userData['aspect'] = width / height;
  return sprite;
}

/**
 * Edge segments without those between two faces that meet at less than a few degrees: the
 * seams of a curve built from flat facets. Segments whose faces are not found are kept.
 */
export function smoothEdges(values: Float32Array, geometry: THREE.BufferGeometry, pivot: readonly number[], least = 8): Float32Array {
  const position = geometry.getAttribute('position'), index = geometry.index, count = index ? index.count : position.count;
  const key = (x: number, y: number, z: number) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
  const normals = new Map<string, THREE.Vector3[]>(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  // The geometry stands about the insertion point; the lines are in the coordinates of the shape.
  const corner = (i: number, into: THREE.Vector3) => into.set(position.getX(i) + pivot[0], position.getY(i) + pivot[1], position.getZ(i) + pivot[2]);
  for (let f = 0; f + 2 < count; f += 3) {
    const ids = [0, 1, 2].map((k) => (index ? index.getX(f + k) : f + k));
    corner(ids[0], a); corner(ids[1], b); corner(ids[2], c);
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    if (n.lengthSq() < 1e-30) continue;
    n.normalize();
    const names = [key(a.x, a.y, a.z), key(b.x, b.y, b.z), key(c.x, c.y, c.z)];
    for (const [p, q] of [[0, 1], [1, 2], [2, 0]]) { const name = names[p] < names[q] ? names[p] + '|' + names[q] : names[q] + '|' + names[p]; normals.set(name, [...(normals.get(name) ?? []), n]); }
  }
  const limit = Math.cos((least * Math.PI) / 180), kept: number[] = [];
  for (let at = 0; at + 5 < values.length; at += 6) {
    const p = key(values[at], values[at + 1], values[at + 2]), q = key(values[at + 3], values[at + 4], values[at + 5]);
    const faces = normals.get(p < q ? p + '|' + q : q + '|' + p);
    if (faces && faces.length === 2 && faces[0].dot(faces[1]) > limit) continue;
    for (let k = 0; k < 6; k++) kept.push(values[at + k]);
  }
  return Float32Array.from(kept);
}
