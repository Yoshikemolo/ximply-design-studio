import * as THREE from 'three';
import { effectPasses, faceGraph, matcap } from './looks';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { graphLinks, plainColor } from '../../domain/src/material-graph';
import { dressSurface } from './surface-shader';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { Camera3D, MapSlot, Material3D, Mesh3D, Node3D, Scene3D, Texture3D, View3D } from '../../domain/src/scene3d';
import { acting } from '../../domain/src/modifiers3d';
import { freeGeometry, takeGeometry } from './shared-geometry';

/**
 * Keeps a Three.js scene in step with a stored one (ADR-0043). Stored scenes are never changed
 * in place, so whatever is the same object as before is left alone, and a drag rebuilds nothing
 * but the place of a piece.
 */
const MAP_FIELDS: Record<MapSlot, keyof THREE.MeshPhysicalMaterial> = {
  color: 'map', normal: 'normalMap', roughness: 'roughnessMap', metalness: 'metalnessMap', occlusion: 'aoMap', emissive: 'emissiveMap', displacement: 'displacementMap', opacity: 'alphaMap',
};
interface Piece { object: THREE.Object3D; node: Node3D; mesh?: Mesh3D; modifiers: string }

export class Stage {
  readonly scene = new THREE.Scene();
  /** The pieces, without what the workspace draws to help. */
  readonly root = new THREE.Group();
  /** The exposure of the view that draws it, which materials without lights undo. */
  readonly exposure = { value: 1 };
  private readonly pieces = new Map<string, Piece>();
  private readonly materials = new Map<string, { stored: Material3D; material: THREE.MeshPhysicalMaterial; sheet: boolean }>();
  private readonly pictures = new Map<string, { stored: Texture3D; image: HTMLImageElement; ready: Promise<void> }>();
  private readonly plain = new THREE.MeshPhysicalMaterial({ color: '#b9c2d0', roughness: 0.55, vertexColors: false });
  private stored: Scene3D | null = null;
  private environments = new Map<string, THREE.Texture>();

  constructor(private readonly onReady: () => void = () => {}) { this.scene.add(this.root); }

  object(id: string): THREE.Object3D | undefined { return this.pieces.get(id)?.object; }
  material(id: string): THREE.MeshPhysicalMaterial | undefined { return this.materials.get(id)?.material; }
  /**
   * Shaders of patterns take a moment to compile, and drawing with one that is not ready stops the
   * page. A view that sets this shows such materials in their middle tone until they are.
   */
  patient = false;
  private readonly compiled = new Set<string>();
  private readonly compiling = new Set<string>();
  private readonly tones = new Map<string, THREE.MeshPhysicalMaterial>();
  private waits(material: THREE.Material): boolean { return !!material.userData['nodes'] && !this.compiled.has(material.customProgramCacheKey()); }
  /** Compiles what is new without stopping the page. To be called with the renderer and the lights as they will draw. */
  async compile(renderer: THREE.WebGLRenderer, camera: THREE.Camera): Promise<void> {
    const work: Promise<unknown>[] = [];
    for (const { object, node } of this.pieces.values()) {
      const made = node.material ? this.materials.get(node.material) : undefined, code = made?.material.customProgramCacheKey() ?? '';
      if (!made || !(object instanceof THREE.Mesh) || !this.waits(made.material) || this.compiling.has(code)) continue;
      this.compiling.add(code);
      work.push(renderer.compileAsync(new THREE.Mesh(object.geometry, made.material), camera, this.scene).catch(() => undefined).then(() => {
        this.compiling.delete(code);
        this.compiled.add(code);
        if (!this.patient) return;
        for (const piece of this.pieces.values()) this.dress(piece.object, piece.node);
        this.onReady();
      }));
    }
    await Promise.all(work);
  }
  /** What stands in for a material that is not ready. */
  private tone(id: string): THREE.MeshPhysicalMaterial {
    const { stored } = this.materials.get(id)!, tone = this.tones.get(id) ?? new THREE.MeshPhysicalMaterial();
    tone.color.set((stored.graph && plainColor(stored.graph)) || stored.color);
    tone.metalness = stored.metalness; tone.roughness = stored.roughness;
    this.tones.set(id, tone);
    return tone;
  }
  /** Every picture in use has been read, or cannot be. */
  async ready(): Promise<void> { await Promise.all([...this.pictures.values()].map((picture) => picture.ready)); }

  update(next: Scene3D): void {
    if (next === this.stored) return;
    if (next.textures !== this.stored?.textures || next.materials !== this.stored?.materials || next.nodes !== this.stored?.nodes) this.paint(next);
    const left = new Set(this.pieces.keys());
    for (const node of next.nodes) {
      left.delete(node.id);
      const mesh = node.shape?.type === 'mesh' || node.shape?.type === 'part' ? next.meshes.find((item) => item.id === (node.shape as { mesh: string }).mesh) : undefined;
      const piece = this.pieces.get(node.id);
      if (piece?.node === node && piece.mesh === mesh && piece.object.parent === (node.parent ? this.object(node.parent) : this.root)) { this.dress(piece.object, node); continue; }
      this.place(node, mesh, next, piece);
    }
    for (const id of left) this.drop(id);
    this.scene.background = next.world.background ? new THREE.Color(next.world.background) : null;
    this.scene.environmentIntensity = next.world.intensity;
    this.stored = next;
    this.catchGround(next);
    this.fitSuns();
  }
  private readonly suns = new Set<THREE.DirectionalLight>();
  /** The shadow of a sun is drawn as finely as the size of the scene allows. */
  private fitSuns(): void {
    for (const sun of this.suns) if (!sun.parent) this.suns.delete(sun);
    if (![...this.suns].some((sun) => sun.castShadow)) return;
    this.root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    this.root.traverse((item) => { if (item instanceof THREE.Mesh) box.expandByObject(item); });
    if (box.isEmpty()) return;
    const ball = box.getBoundingSphere(new THREE.Sphere());
    for (const sun of this.suns) {
      const far = sun.getWorldPosition(new THREE.Vector3()).distanceTo(ball.center) + ball.radius * 1.05, half = Math.max(1e-3, Math.min(8, far)), reach = sun.shadow.camera;
      if (Math.abs(reach.right - half) < half * 0.01) continue;
      reach.left = reach.bottom = -half; reach.right = reach.top = half;
      reach.updateProjectionMatrix();
    }
  }
  /** The ground that only shows the shadows of the pieces, and the light that casts them unseen (SC-0179). */
  readonly catcher = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.32, depthWrite: false }));
  private readonly caster = new THREE.DirectionalLight(0xffffff, 0);
  private groundKey = '';
  private catchGround(scene: Scene3D): void {
    const on = !!scene.world.effects?.ground;
    this.root.updateMatrixWorld(true);
    const box = on ? new THREE.Box3().setFromObject(this.root) : null;
    const key = on && box && !box.isEmpty() ? box.min.toArray().concat(box.max.toArray()).map((value) => value.toFixed(4)).join() : '';
    if (key === this.groundKey) return;
    this.groundKey = key;
    if (!key || !box) { this.catcher.removeFromParent(); this.caster.removeFromParent(); this.caster.target.removeFromParent(); return; }
    const size = Math.max(0.1, box.getSize(new THREE.Vector3()).length()), centre = box.getCenter(new THREE.Vector3());
    this.catcher.receiveShadow = true;
    this.catcher.raycast = () => undefined;
    this.catcher.renderOrder = -1;
    this.catcher.position.set(centre.x, box.min.y - size * 1e-4, centre.z);
    this.catcher.scale.setScalar(size * 6);
    // A light of no strength still casts its shadow, which only the ground shows.
    this.caster.castShadow = true;
    this.caster.position.set(centre.x + size * 0.3, box.max.y + size * 2, centre.z + size * 0.45);
    this.caster.target.position.copy(centre);
    const reach = this.caster.shadow.camera;
    reach.left = reach.bottom = -size; reach.right = reach.top = size; reach.near = 0.01; reach.far = size * 5;
    reach.updateProjectionMatrix();
    this.caster.shadow.mapSize.set(2048, 2048);
    this.caster.shadow.radius = 4;
    this.caster.shadow.bias = -0.0004;
    this.scene.add(this.catcher, this.caster, this.caster.target);
  }
  /** Shows the levels of the final picture, as the page, files and the Rendered view do (SC-0193). */
  final = false;
  /** A piece shown without its modifiers while its mesh is edited, when they are too heavy to follow a drag. */
  bare: string | null = null;
  private modifiersOf(node: Node3D): string { return node.id === this.bare ? '' : JSON.stringify(acting(node.modifiers, this.final)); }
  private place(node: Node3D, mesh: Mesh3D | undefined, scene: Scene3D, piece?: Piece): void {
    const before = piece?.node, modifiers = node.modifiers ? this.modifiersOf(node) : '';
    let object = piece?.object;
    const same = before && before.shape === node.shape && before.light === node.light && before.camera === node.camera && before.pivot === node.pivot && before.smooth === node.smooth && before.deform === node.deform && piece!.mesh === mesh && piece!.modifiers === modifiers;
    if (!same) {
      const children = object ? object.children.filter((child) => child.userData['piece']) : [];
      const fresh = this.make(node, scene);
      if (object) { this.free(object); object.removeFromParent(); }
      for (const child of children) fresh.add(child);
      object = fresh;
    }
    object!.name = node.name;
    object!.userData = { piece: node.id };
    object!.position.set(...node.position);
    object!.quaternion.set(...node.rotation);
    object!.scale.set(...node.scale);
    object!.visible = node.visible;
    this.dress(object!, node);
    const parent = (node.parent && this.object(node.parent)) || this.root;
    if (object!.parent !== parent) parent.add(object!);
    this.pieces.set(node.id, { object: object!, node, mesh, modifiers });
  }
  private make(node: Node3D, scene: Scene3D): THREE.Object3D {
    if (node.shape) {
      const mesh = new THREE.Mesh(takeGeometry(node.id === this.bare ? { ...node, modifiers: undefined } : node, scene.meshes, this.final), this.plain);
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    }
    if (node.light) return this.light(node);
    return node.camera ? viewCamera(node.camera) : new THREE.Group();
  }
  private light({ light }: Node3D): THREE.Object3D {
    const l = light!;
    if (l.type === 'area') {
      const area = new THREE.RectAreaLight(l.color, l.intensity, l.width, l.height), turned = new THREE.Group();
      // It shines along -Z like the others; Three.js turns its face the other way round only when asked to look at something.
      turned.add(area);
      return turned;
    }
    const made = l.type === 'point' ? new THREE.PointLight(l.color, l.intensity, l.distance) : l.type === 'spot'
      ? new THREE.SpotLight(l.color, l.intensity, l.distance, (l.angle * Math.PI) / 180, l.softness) : new THREE.DirectionalLight(l.color, l.intensity);
    if (!(made instanceof THREE.PointLight)) {
      // The target hangs from the light, so the light points where its piece is turned.
      made.position.set(0, 0, 0);
      made.target.position.set(0, 0, -1);
      made.add(made.target);
    }
    made.castShadow = l.shadow;
    made.shadow.mapSize.set(2048, 2048);
    made.shadow.bias = -0.0004;
    made.shadow.normalBias = 0.02;
    if (made instanceof THREE.DirectionalLight) {
      const reach = made.shadow.camera;
      reach.left = reach.bottom = -8; reach.right = reach.top = 8; reach.near = -20; reach.far = 40;
      made.shadow.radius = 1 + Math.max(0, l.softness - 0.4) * 12;
      this.suns.add(made);
    }
    return made;
  }
  private dress(object: THREE.Object3D, node: Node3D): void {
    if (!(object instanceof THREE.Mesh)) return;
    const material = node.material ? this.materials.get(node.material)?.material : undefined;
    object.castShadow = !material?.userData["thin"];
    object.material = material && this.patient && this.waits(material) ? this.tone(node.material!) : material ?? this.plain;
  }
  private paint(next: Scene3D): void {
    const pictures = new Set(next.textures.map((texture) => texture.id));
    for (const texture of next.textures) {
      if (this.pictures.get(texture.id)?.stored.source === texture.source) continue;
      const image = new Image();
      const ready = new Promise<void>((resolve) => { image.onload = () => { resolve(); this.refresh(texture.id); this.onReady(); }; image.onerror = () => resolve(); });
      image.src = texture.source;
      this.pictures.set(texture.id, { stored: texture, image, ready });
    }
    for (const id of this.pictures.keys()) if (!pictures.has(id)) { this.pictures.delete(id); this.panoramas.get(id)?.texture.dispose(); this.panoramas.delete(id); }
    const used = new Set(next.materials.map((material) => material.id));
    const bodies = new Set(next.nodes.filter((node) => node.shape && node.shape.type !== 'plane').map((node) => node.material));
    for (const stored of next.materials) {
      const known = this.materials.get(stored.id), sheet = !bodies.has(stored.id);
      if (known?.stored === stored && known.sheet === sheet) continue;
      const material = known?.material ?? new THREE.MeshPhysicalMaterial();
      this.fill(material, stored, sheet);
      this.materials.set(stored.id, { stored, material, sheet });
    }
    for (const [id, { material }] of this.materials) if (!used.has(id)) { this.release(material); material.dispose(); this.materials.delete(id); this.tones.get(id)?.dispose(); this.tones.delete(id); }
  }
  private fill(material: THREE.MeshPhysicalMaterial, stored: Material3D, sheet: boolean): void {
    // On a flat sheet a picture seen once must not show one side at the edge of the other.
    const once = sheet && stored.repeat[0] <= 1 && stored.repeat[1] <= 1 && !stored.offset[0] && !stored.offset[1] && !stored.turn;
    this.release(material);
    material.name = stored.name;
    material.color.set(stored.color);
    material.emissive.set(stored.emissive);
    material.setValues({
      metalness: stored.metalness, roughness: stored.roughness, emissiveIntensity: stored.emissiveIntensity, opacity: stored.opacity, transmission: stored.transmission, ior: stored.ior, clearcoat: stored.clearcoat,
      // A surface that does not bend light gives none back either, not even seen from its edge: fur and cloth.
      specularIntensity: stored.ior === 1 && !stored.transmission ? 0 : 1,
      thickness: stored.transmission > 0 ? stored.thickness ?? 0.3 : 0, transparent: stored.opacity < 1 || !!stored.maps.opacity, side: stored.doubleSided ? THREE.DoubleSide : THREE.FrontSide, displacementScale: stored.displacementScale,
    });
    // What is clear and thin, such as the dome of an eye, leaves no shadow on what it covers.
    const thin = stored.transmission > 0.5 && stored.thickness !== undefined;
    material.userData["thin"] = thin;
    dressSurface(material, stored, this.exposure);
    // Bending what lies behind would blur it from afar: only its reflections are laid over it.
    material.setValues(thin ? { transmission: 0, thickness: 0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } : { depthWrite: true, blending: THREE.NormalBlending });
    if (thin) material.color.set('#000000');
    if (graphLinks(stored.graph, 'opacity')) material.transparent = true;
    material.normalScale.set(stored.normalScale, stored.normalScale);
    for (const [slot, id] of Object.entries(stored.maps) as [MapSlot, string][]) {
      const picture = this.pictures.get(id);
      if (!picture) continue;
      const texture = new THREE.Texture(picture.image);
      texture.colorSpace = slot === 'color' || slot === 'emissive' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.wrapS = texture.wrapT = once ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      texture.repeat.set(...stored.repeat);
      texture.offset.set(...stored.offset);
      texture.rotation = (stored.turn * Math.PI) / 180;
      texture.center.set(0.5, 0.5);
      texture.anisotropy = 8;
      texture.userData = { picture: id };
      texture.needsUpdate = picture.image.complete && picture.image.naturalWidth > 0;
      (material as unknown as Record<string, unknown>)[MAP_FIELDS[slot]] = texture;
    }
    material.needsUpdate = true;
  }
  private maps(material: THREE.MeshPhysicalMaterial): THREE.Texture[] {
    return Object.values(MAP_FIELDS).map((field) => material[field] as THREE.Texture | null).filter((texture): texture is THREE.Texture => !!texture);
  }
  private release(material: THREE.MeshPhysicalMaterial): void {
    for (const texture of this.maps(material)) texture.dispose();
    for (const field of Object.values(MAP_FIELDS)) (material as unknown as Record<string, unknown>)[field] = null;
  }
  private refresh(picture: string): void {
    for (const { material } of this.materials.values()) for (const texture of this.maps(material)) if (texture.userData['picture'] === picture) texture.needsUpdate = true;
  }
  private free(object: THREE.Object3D): void {
    if (object instanceof THREE.Mesh) freeGeometry(object.geometry);
    if (object instanceof THREE.Light) object.dispose();
  }
  private drop(id: string): void {
    const object = this.pieces.get(id)!.object;
    this.free(object);
    object.removeFromParent();
    this.pieces.delete(id);
  }
  /**
   * Light from all around, made once for each renderer and kind. A panorama is made from its
   * picture once it has loaded, and again when the picture changes (SC-0183); until then the
   * scene has no light around.
   */
  surround(renderer: THREE.WebGLRenderer, kind: Scene3D['world']['environment'], panorama?: string): void {
    if (kind === 'none') { this.scene.environment = null; return; }
    if (kind === 'picture') { this.scene.environment = this.panorama(renderer, panorama); return; }
    let texture = this.environments.get(kind);
    if (!texture) {
      const maker = new THREE.PMREMGenerator(renderer), room = kind === 'studio' ? new RoomEnvironment() : softRoom();
      texture = maker.fromScene(room, 0.04).texture;
      room.traverse((item) => { if (item instanceof THREE.Mesh) { item.geometry.dispose(); (item.material as THREE.Material).dispose(); } });
      maker.dispose();
      this.environments.set(kind, texture);
    }
    this.scene.environment = texture;
  }
  private panoramas = new Map<string, { source: string; texture: THREE.Texture }>();
  private panorama(renderer: THREE.WebGLRenderer, id: string | undefined): THREE.Texture | null {
    const picture = id ? this.pictures.get(id) : undefined;
    if (!id || !picture?.image.complete || !picture.image.naturalWidth) return null;
    const known = this.panoramas.get(id);
    if (known?.source === picture.stored.source) return known.texture;
    known?.texture.dispose();
    const flat = new THREE.Texture(picture.image);
    flat.mapping = THREE.EquirectangularReflectionMapping;
    flat.colorSpace = THREE.SRGBColorSpace;
    flat.needsUpdate = true;
    const maker = new THREE.PMREMGenerator(renderer), texture = maker.fromEquirectangular(flat).texture;
    maker.dispose();
    flat.dispose();
    this.panoramas.set(id, { source: picture.stored.source, texture });
    return texture;
  }
  dispose(): void {
    for (const { texture } of this.panoramas.values()) texture.dispose();
    this.panoramas.clear();
    for (const id of [...this.pieces.keys()]) this.drop(id);
    for (const { material } of this.materials.values()) { this.release(material); material.dispose(); }
    for (const texture of this.environments.values()) texture.dispose();
    this.plain.dispose();
    for (const tone of this.tones.values()) tone.dispose();
    this.tones.clear();
    this.materials.clear();
    this.pictures.clear();
  }
}
/** An even sky over a dim floor. */
function softRoom(): THREE.Scene {
  const room = new THREE.Scene(), geometry = new THREE.SphereGeometry(10, 32, 16), at = geometry.getAttribute('position'), colors = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) colors.fill(0.35 + 0.85 * THREE.MathUtils.smoothstep(at.getY(i), -6, 8), i * 3, i * 3 + 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  room.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  return room;
}
export function viewCamera(camera: Camera3D): THREE.PerspectiveCamera | THREE.OrthographicCamera {
  return camera.type === 'perspective' ? new THREE.PerspectiveCamera(camera.fov, 1, camera.near, camera.far)
    : new THREE.OrthographicCamera(-camera.size / 2, camera.size / 2, camera.size / 2, -camera.size / 2, camera.near, camera.far);
}
/** The camera a view looks through, for a picture of this shape. */
export function cameraOf(view: View3D, stage: Stage, aspect: number): THREE.PerspectiveCamera | THREE.OrthographicCamera {
  const through = view.camera ? stage.object(view.camera) : undefined;
  if (through instanceof THREE.PerspectiveCamera || through instanceof THREE.OrthographicCamera) {
    const camera = through.clone();
    through.updateWorldMatrix(true, false);
    through.matrixWorld.decompose(camera.position, camera.quaternion, new THREE.Vector3());
    camera.scale.set(1, 1, 1);
    return shaped(camera, aspect);
  }
  const distance = Math.hypot(...view.position.map((value, axis) => value - view.target[axis]));
  const camera = view.orthographic ? viewCamera({ type: 'orthographic', fov: view.fov, size: 2 * distance * Math.tan((view.fov * Math.PI) / 360), near: -1000, far: 2000 })
    : viewCamera({ type: 'perspective', fov: view.fov, size: 1, near: Math.max(0.001, distance / 1000), far: Math.max(1000, distance * 50) });
  camera.position.set(...view.position);
  camera.lookAt(...view.target);
  return shaped(camera, aspect);
}
export function shaped<T extends THREE.PerspectiveCamera | THREE.OrthographicCamera>(camera: T, aspect: number): T {
  if (camera instanceof THREE.PerspectiveCamera) camera.aspect = aspect;
  else { const half = (camera.top - camera.bottom) / 2; camera.left = -half * aspect; camera.right = half * aspect; }
  camera.updateProjectionMatrix();
  return camera;
}
export function makeRenderer(canvas?: HTMLCanvasElement): THREE.WebGLRenderer {
  // The fast graphics card when there are two, as in many laptops: browsers take the saving one otherwise.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: !canvas, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(0x000000, 0);
  return renderer;
}

/**
 * Which graphics card draws: its name as the browser gives it, and whether it is only the
 * processor imitating one, which is many times slower (hardware acceleration off or blocked).
 */
export function graphicsCard(renderer: THREE.WebGLRenderer): { name: string; software: boolean } {
  const gl = renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).slice(0, 200);
  return { name, software: /swiftshader|llvmpipe|softpipe|basic render|software/i.test(name) };
}

/**
 * The colour and width, in pixels of the picture, of every line of the wireframe and outline
 * looks on the page (SC-0184), taken from the stroke of the 3D object in the Drawing workspace.
 */
export interface PageInk { color: string; width: number }
/** Draws pictures of scenes off screen: what a 3D object looks like on the page. */
export class SceneCamera {
  private renderer?: THREE.WebGLRenderer;
  private stage?: Stage;
  /** A PNG by default; a quick WebP while the picture changes many times a second. */
  async picture(scene: Scene3D, width: number, height: number, quick = false, ink?: PageInk): Promise<string> {
    const renderer = (this.renderer ??= makeRenderer()), stage = (this.stage ??= new Stage());
    stage.final = true;
    stage.update(scene);
    await stage.ready();
    // Patterns compile while the page goes on; another scene may have been drawn meanwhile.
    if (this.light(scene) !== 'other') { await stage.compile(renderer, cameraOf(scene.view, stage, width / height)); stage.update(scene); }
    this.draw(scene, width, height, ink);
    return quick ? renderer.domElement.toDataURL('image/webp', 0.9) : renderer.domElement.toDataURL('image/png');
  }
  private copy?: HTMLCanvasElement;
  card(): { name: string; software: boolean } { return graphicsCard((this.renderer ??= makeRenderer())); }
  /**
   * The scene drawn at once, as a canvas the page paints directly while it turns: no picture is
   * encoded or decoded between frames. Textures still loading appear on a later frame.
   */
  live(scene: Scene3D, width: number, height: number, ink?: PageInk): HTMLCanvasElement {
    const stage = (this.stage ??= new Stage());
    stage.final = true;
    stage.update(scene);
    const source = this.draw(scene, width, height, ink), copy = (this.copy ??= document.createElement('canvas'));
    if (copy.width !== source.width || copy.height !== source.height) { copy.width = source.width; copy.height = source.height; }
    const context = copy.getContext('2d')!;
    context.clearRect(0, 0, copy.width, copy.height);
    // Copied while the frame of WebGL is still there: it is gone once the browser shows it.
    context.drawImage(source, 0, 0);
    return copy;
  }
  private looks?: { flat: THREE.Material; wires: THREE.Material; hidden: THREE.Material; ink: THREE.LineBasicMaterial; wireInk: THREE.LineBasicMaterial };
  /** The light around and the tone of the look, which are part of its shaders. */
  private light(scene: Scene3D): 'full' | 'material' | 'other' {
    const renderer = this.renderer!, look = pageLook(scene), full = look === 'rendered', shown = full || look === 'material';
    this.stage!.surround(renderer, look === 'material' ? 'studio' : scene.world.environment, scene.world.picture);
    renderer.toneMapping = shown ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    return full ? 'full' : shown ? 'material' : 'other';
  }
  /**
   * The scene as the main view draws it (SC-0178): rendered with its lights, as a material
   * preview, as plain solids, as wires, or as outlines (edges and silhouettes, hidden lines left
   * out). The page shows through every look but the rendered one, which keeps its background.
   */
  private draw(scene: Scene3D, width: number, height: number, ink?: PageInk): HTMLCanvasElement {
    const renderer = (this.renderer ??= makeRenderer()), stage = this.stage!, look = pageLook(scene), full = look === 'rendered';
    const looks = (this.looks ??= {
      flat: new THREE.MeshMatcapMaterial({ color: '#c8ced8', matcap: matcap() }),
      wires: new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
      hidden: new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
      ink: new THREE.LineBasicMaterial({ color: '#1b2330' }),
      wireInk: new THREE.LineBasicMaterial({ color: '#4b5a73' }),
    });
    this.light(scene);
    renderer.toneMappingExposure = stage.exposure.value = full ? scene.world.exposure : 1;
    renderer.setPixelRatio(1);
    renderer.setSize(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), false);
    const world = stage.scene, camera = cameraOf(scene.view, stage, width / height), background = world.background;
    if (!full) world.background = null;
    // Only the rendered look is lit by the lights of the scene, as in the views.
    const lit: THREE.Light[] = [];
    if (!full) stage.root.traverse((item) => { if (item instanceof THREE.Light && item.visible) { lit.push(item); item.intensity *= 1e-9; } });
    world.overrideMaterial = look === 'solid' ? looks.flat : look === 'wire' ? looks.wires : look === 'outline' ? looks.hidden : null;
    stage.catcher.visible = full;
    // Effects need a coloured background: on a see-through one only the ground of shadows stays.
    const effects = full && scene.world.background ? scene.world.effects : undefined;
    if (effects && (effects.occlusion > 0 || effects.bloom > 0 || (effects.focus > 0 && effects.blur > 0))) {
      // The rendered look with its effects goes through passes of its own, then to the picture.
      const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height)), composer = new EffectComposer(renderer);
      composer.setPixelRatio(1);
      composer.setSize(w, h);
      const passes = [new RenderPass(world, camera), ...effectPasses(world, camera, w, h, effects), new OutputPass()];
      for (const pass of passes) composer.addPass(pass);
      composer.render();
      for (const pass of passes) pass.dispose();
      composer.dispose();
    } else renderer.render(world, camera);
    world.overrideMaterial = null;
    if (look === 'outline' || look === 'wire') {
      // Edges and silhouettes, tested against the hidden faces drawn first; wires show every
      // edge of the mesh but the diagonals of flat four-sided faces, seen through as in the views.
      // With a stroke of its own, every line takes its colour and width; thin lines otherwise.
      const fat = ink ? new LineMaterial({ color: new THREE.Color(ink.color).getHex(), linewidth: Math.max(0.5, ink.width), resolution: new THREE.Vector2(Math.max(1, Math.round(width)), Math.max(1, Math.round(height))) }) : null;
      const lines: THREE.Object3D[] = [], eye = camera.position, ahead = camera.getWorldDirection(new THREE.Vector3()), flat = camera instanceof THREE.OrthographicCamera;
      stage.root.updateMatrixWorld(true);
      // The pieces are listed first: thick lines are meshes too, and must not get lines of their own.
      const pieces: THREE.Mesh[] = [];
      stage.root.traverse((item) => { if (item instanceof THREE.Mesh && item.visible) pieces.push(item); });
      for (const item of pieces) {
        const back = item.matrixWorld.clone().invert(), edges = new THREE.EdgesGeometry(item.geometry, look === 'wire' ? 0.05 : 30);
        const sharp = Array.from(edges.getAttribute('position').array as ArrayLike<number>), outline = look === 'wire' ? [] : faceGraph(item.geometry).silhouette(flat ? null : eye.clone().applyMatrix4(back), ahead.clone().transformDirection(back));
        edges.dispose();
        const line = fat ? new LineSegments2(new LineSegmentsGeometry().setPositions([...sharp, ...outline]), fat) : new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([...sharp, ...outline], 3)), look === 'wire' ? looks.wireInk : looks.ink);
        line.layers.set(5);
        item.add(line);
        lines.push(line);
      }
      renderer.autoClear = false;
      camera.layers.set(5);
      renderer.render(world, camera);
      camera.layers.set(0);
      renderer.autoClear = true;
      for (const line of lines) { line.removeFromParent(); (line as THREE.LineSegments).geometry.dispose(); }
      fat?.dispose();
    }
    for (const light of lit) light.intensity *= 1e9;
    world.background = background;
    return renderer.domElement;
  }
  dispose(): void {
    if (this.looks) for (const material of Object.values(this.looks)) material.dispose();
    this.stage?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.stage = this.renderer = undefined;
  }
}
/** How the page draws a scene: the shading of its main view, or rendered for scenes made before views had one. */
export function pageLook(scene: Scene3D): 'rendered' | 'material' | 'solid' | 'outline' | 'wire' {
  return scene.layout?.panes[scene.layout.main]?.shading ?? 'rendered';
}
