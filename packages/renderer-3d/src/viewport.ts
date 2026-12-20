import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RectAreaLightHelper } from 'three/addons/helpers/RectAreaLightHelper.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutlinePass } from 'three/addons/postprocessing/OutlinePass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { Node3D, Scene3D, Vec3, View3D, nodeOf, withDescendants, worldMatrix } from '../../domain/src/scene3d';
import type { Matrix4 } from '../../domain/src/space3d';
import { Stage, cameraOf, makeRenderer, shaped } from './stage';

export type Shading = 'rendered' | 'material' | 'solid' | 'wire';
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
  background: string;
  gridColor: string;
  accent: string;
}
export interface ViewportEvents {
  /** A press on a piece, or on nothing. */
  pick(id: string | null, add: boolean): void;
  /** A drag of the handles: how far what is chosen has gone since it began. */
  drag(delta: Matrix4, done: boolean): void;
  view(view: Pick<View3D, 'position' | 'target'>): void;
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
  private grid?: THREE.Group;
  private gridLook = '';
  private readonly flat = new THREE.MeshMatcapMaterial({ color: '#c8ced8', matcap: matcap() });
  private readonly wires = new THREE.MeshBasicMaterial({ color: '#8fa3c4', wireframe: true });
  private readonly edgeLines = new THREE.LineBasicMaterial({ color: '#8fa3c4' });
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
    this.orbit.addEventListener('end', () => this.events.view(this.where()));
    this.handles = new TransformControls(this.camera, canvas);
    this.handles.addEventListener('change', () => this.draw());
    this.handles.addEventListener('mouseDown', () => { this.dragging = true; this.orbit.enabled = false; this.hold.updateMatrixWorld(); this.start.copy(this.hold.matrixWorld).invert(); });
    this.handles.addEventListener('objectChange', () => { if (this.dragging) this.events.drag(this.moved(), false); });
    this.handles.addEventListener('mouseUp', () => { this.dragging = false; this.orbit.enabled = true; this.events.drag(this.moved(), true); });
    this.stage.scene.add(this.hold, this.aids, this.marks, this.handles.getHelper());
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointerup', this.up);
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
  private moved(): Matrix4 {
    this.hold.updateMatrixWorld();
    return this.hold.matrixWorld.clone().multiply(this.start).toArray();
  }
  private readonly down = (event: PointerEvent) => {
    if (event.button === 0 && event.isPrimary) this.press = { x: event.clientX, y: event.clientY, add: event.shiftKey || event.ctrlKey || event.metaKey };
  };
  /** A press that did not move chooses; one that moved turned the view or dragged the handles. */
  private readonly up = (event: PointerEvent) => {
    const press = this.press;
    this.press = undefined;
    if (!press || this.dragging || this.handles.axis || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;
    this.events.pick(this.at(event.clientX, event.clientY), press.add);
  };
  /** The piece under a point of the screen; a light or a camera is taken by its mark. */
  at(clientX: number, clientY: number): string | null {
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

  show(scene: Scene3D, chosen: readonly string[], options: ViewportOptions): void {
    const old = this.scene, oldOptions = this.options;
    this.scene = scene;
    this.options = options;
    this.chosen = [...chosen];
    this.stage.update(scene);
    if (!old || old.view !== scene.view) this.look(scene.view);
    this.handles.setMode(options.gizmo === 'turn' ? 'rotate' : options.gizmo === 'size' ? 'scale' : 'translate');
    this.handles.setSpace(options.local || options.gizmo === 'size' ? 'local' : 'world');
    this.handles.setTranslationSnap(options.snap.move || null);
    this.handles.setRotationSnap(options.snap.turn ? (options.snap.turn * Math.PI) / 180 : null);
    this.handles.setScaleSnap(options.snap.size || null);
    if (!this.dragging) this.grasp(options);
    if (old?.nodes !== scene.nodes || oldOptions?.helpers !== options.helpers || oldOptions?.accent !== options.accent || this.marks.userData['for'] !== this.chosen.join()) this.mark(options);
    this.ruled(options);
    this.draw();
  }
  private grasp(options: ViewportOptions): void {
    const free = this.roots().filter((node) => !node.locked && node.visible);
    if (options.gizmo === 'select' || !free.length) { this.handles.detach(); return; }
    const last = new THREE.Matrix4().fromArray(worldMatrix(this.scene!, free.at(-1)!.id)), middle = new THREE.Vector3(), turn = new THREE.Quaternion();
    for (const node of free) middle.add(new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().fromArray(worldMatrix(this.scene!, node.id))));
    last.decompose(new THREE.Vector3(), turn, new THREE.Vector3());
    this.hold.position.copy(middle.divideScalar(free.length));
    this.hold.quaternion.copy(options.local || options.gizmo === 'size' ? turn : new THREE.Quaternion());
    this.hold.scale.set(1, 1, 1);
    this.hold.updateMatrixWorld();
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
      const object = this.stage.object(node.id)!, color = this.chosen.includes(node.id) ? options.accent : '#d7a642';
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
    for (const group of [this.marks, this.aids]) for (const item of group.children) {
      const object = this.stage.object(item.userData['follows'] as string);
      if (!object) continue;
      if (group === this.marks) item.matrix.copy(object.matrixWorld);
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
      const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      this.orbit.target.copy(this.camera.position).addScaledVector(ahead, 3);
      this.orbit.enabled = false;
    } else {
      this.orbit.target.set(...view.target);
      this.orbit.enabled = true;
    }
    this.orbit.update();
    this.draw();
  }
  /** A view that takes in some pieces, or all of them, from the side it looks from now or another. */
  framing(ids: readonly string[], from?: Vec3): Pick<View3D, 'position' | 'target'> | null {
    this.stage.scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const id of ids.length ? ids : this.scene!.nodes.filter((node) => node.shape && node.visible).map((node) => node.id)) {
      const object = this.stage.object(id);
      // A light or a camera has no surface: where it stands is what has to be seen.
      if (object) box.expandByObject(object).expandByPoint(object.getWorldPosition(new THREE.Vector3()));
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
      if (this.outlinePass) { this.composer.removePass(this.outlinePass); this.outlinePass.dispose(); }
      this.outlinePass = new OutlinePass(new THREE.Vector2(Math.max(1, this.host.clientWidth), Math.max(1, this.host.clientHeight)), this.stage.scene, this.camera);
      this.outlineFlat = flat;
      Object.assign(this.outlinePass, { edgeStrength: 3, edgeThickness: 1, edgeGlow: 0 });
      // After the tone of the screen, so the outline keeps the very accent colour.
      this.composer.addPass(this.outlinePass);
    }
    this.outlinePass.renderCamera = this.camera;
    this.outlinePass.visibleEdgeColor.set(options.accent);
    this.outlinePass.hiddenEdgeColor.set(options.accent).multiplyScalar(0.35);
    this.outlinePass.selectedObjects = this.chosen.flatMap((id) => this.stage.object(id) ?? []).filter((object) => !(object instanceof THREE.Light || object instanceof THREE.Camera));
  }
  private paint(): void {
    if (!this.scene || !this.options || !this.host.clientWidth) return;
    this.outlined();
    this.composer.render();
  }
  private paintScene(): void {
    const { scene, options } = this;
    if (!scene || !options) return;
    const world = this.stage.scene, full = options.shading === 'rendered';
    this.follow();
    this.sizeBadges();
    const plain = options.shading === 'wire' && options.plainWires;
    if (plain) this.outline();
    world.overrideMaterial = options.shading === 'solid' ? this.flat : options.shading === 'wire' && !plain ? this.wires : null;
    this.stage.surround(this.renderer, options.shading === 'material' ? 'studio' : scene.world.environment);
    world.environmentIntensity = full ? scene.world.intensity : 1;
    // The colour behind the view is painted by the page, under a transparent picture, so that
    // the tone of the screen applied at the end does not darken it.
    world.background = full && scene.world.background ? new THREE.Color(scene.world.background) : null;
    this.renderer.domElement.style.background = options.background;
    this.renderer.toneMappingExposure = full ? scene.world.exposure : 1;
    this.renderer.shadowMap.enabled = full;
    const lit: THREE.Object3D[] = [];
    // The lights of the scene only count when it is seen as it will be rendered.
    if (!full) this.stage.root.traverse((item) => { if (item instanceof THREE.Light && item.visible) { lit.push(item); item.intensity *= 1e-9; } });
    if (options.shading === 'solid' || options.shading === 'wire') {
      // What helps keeps its own colours over an override.
      const helpers = [this.aids, this.marks, this.grid, this.handles.getHelper()].filter((item): item is THREE.Group => !!item?.visible);
      for (const item of helpers) item.visible = false;
      this.renderer.autoClear = true;
      // Plain wires are the edges of each piece, kept on a layer of their own.
      if (plain) this.camera.layers.set(1);
      this.renderer.render(world, this.camera);
      this.camera.layers.set(0);
      for (const item of helpers) item.visible = true;
      world.overrideMaterial = null;
      world.background = null;
      this.stage.root.visible = false;
      this.renderer.autoClear = false;
      this.renderer.render(world, this.camera);
      this.renderer.autoClear = true;
      this.stage.root.visible = true;
    } else this.renderer.render(world, this.camera);
    for (const item of lit) (item as THREE.Light).intensity *= 1e9;
  }
  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.watch.disconnect();
    this.outlinePass?.dispose();
    this.composer.dispose();
    this.orbit.dispose();
    this.handles.detach();
    this.handles.dispose();
    for (const group of [this.aids, this.marks, this.grid]) if (group) clear(group);
    this.flat.dispose();
    this.wires.dispose();
    this.edgeLines.dispose();
    this.stage.root.traverse((item) => { const lines = item.userData['edges'] as THREE.LineSegments | undefined; lines?.geometry.dispose(); });
    this.stage.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

function shown(object: THREE.Object3D | null): boolean {
  for (let item = object; item; item = item.parent) if (!item.visible) return false;
  return true;
}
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
/** A grey ball lit from above on the left, which shades solid pieces without any light. */
function matcap(): THREE.Texture {
  const size = 128, data = new Uint8Array(size * size * 4), light = new THREE.Vector3(-0.45, 0.65, 0.62).normalize(), normal = new THREE.Vector3();
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x / (size - 1)) * 2 - 1, v = (y / (size - 1)) * 2 - 1, r = Math.min(1, u * u + v * v);
    normal.set(u, v, Math.sqrt(1 - r));
    const lit = 70 + 150 * Math.max(0, normal.dot(light)) + 30 * Math.max(0, normal.z) + 25 * (1 - normal.z) ** 3;
    data.set([lit, lit, Math.min(255, lit * 1.04), 255], (y * size + x) * 4);
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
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
