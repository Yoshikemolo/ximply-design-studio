import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { Point } from '../../domain/src/document';
import { EditChoice, EditKind, NO_CHOICE, choose, chosenPoints, edgeEnds, listOf } from '../../domain/src/mesh-edit3d';
import { PolyMesh, allEdges, drawn, edgeKey } from '../../domain/src/polymesh3d';
import type { Vec3 } from '../../domain/src/scene3d';
import type { AreaMode, Region } from '../../domain/src/select3d';

/** What a press would choose is amber and what is chosen has the accent colour, as in 3ds Max: the two are told apart at a glance (SC-0189). */
export const HOVER = 0xffa91f;
/** The mesh of a piece being edited: what is chosen in it and what waits for the pointer (SC-0188). */
export interface MeshEdit3D {
  id: string;
  mesh: PolyMesh;
  kind: EditKind;
  choice: EditChoice;
  /** What is behind is drawn and chosen too. */
  xray: boolean;
  /** Something is being pulled: along a direction, freely with the pointer, or by a distance. */
  pull: { how: 'extrude' | 'inset'; along: Vec3 | null } | null;
  /** The mesh is only shown: presses, areas and handles leave it alone. */
  still?: boolean;
}
/** What the picture of numbers tells about a pixel: the triangle in front there. */
export interface SeenPicture { width: number; height: number; triangleAt(x: number, y: number): number }
export interface EditHost {
  camera(): THREE.PerspectiveCamera | THREE.OrthographicCamera;
  screenOf(world: THREE.Vector3): Point | null;
  /** From the coordinates of the shape to the world. */
  place(id: string): THREE.Matrix4 | null;
  pivot(id: string): Vec3 | null;
  attach(id: string, item: THREE.Object3D): void;
  detach(item: THREE.Object3D): void;
  /** What is seen of a geometry alone, or null where the card cannot tell. */
  picture(geometry: THREE.BufferGeometry, place: THREE.Matrix4): SeenPicture | null;
}

/**
 * Lines and points on the surface they belong to would fight with it for the same depth: they are
 * tested as if they were a little nearer to the eye, without moving on the screen.
 */
function nearer<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <logdepthbuf_vertex>', 'vec4 lifted = projectionMatrix * vec4( mvPosition.xyz * 0.998, 1.0 );\ngl_Position.z = lifted.z / lifted.w * gl_Position.w;\n#include <logdepthbuf_vertex>');
  };
  return material;
}

/** Draws the points, edges and faces of a mesh in Edit mode, and finds those under the pointer or in an area. */
export class EditView {
  private readonly edgeInk = nearer(new THREE.LineBasicMaterial({ color: '#8fa3c4', transparent: true }));
  private readonly chosenInk = nearer(new LineMaterial({ color: 0x5b92ff, linewidth: 3, transparent: true }));
  private readonly dots = nearer(new THREE.PointsMaterial({ color: '#8fa3c4', size: 6, sizeAttenuation: false, transparent: true }));
  private readonly chosenDots = nearer(new THREE.PointsMaterial({ color: 0x5b92ff, size: 10, sizeAttenuation: false, transparent: true }));
  private readonly faceInk = new THREE.MeshBasicMaterial({ color: 0x5b92ff, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  /** What a press would choose, in another colour than what is chosen (SC-0189). */
  private readonly hoverInk = nearer(new LineMaterial({ color: HOVER, linewidth: 3, transparent: true }));
  private readonly hoverDots = nearer(new THREE.PointsMaterial({ color: HOVER, size: 10, sizeAttenuation: false, transparent: true }));
  private readonly hoverFace = new THREE.MeshBasicMaterial({ color: HOVER, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  private hoverMark?: THREE.Group;
  private hoverOf?: { mesh: PolyMesh; key: string };
  private mark?: THREE.Group;
  private last?: { edit: MeshEdit3D; pivot: string; look: string };
  private readonly ray = new THREE.Raycaster();
  constructor(private readonly host: EditHost) {}

  // ---- Drawing ----------------------------------------------------------------------------------
  draw(edit: MeshEdit3D | null, look: { accent: string; dark: boolean; width: number; height: number }): void {
    this.chosenInk.resolution.set(look.width, look.height);
    this.hoverInk.resolution.set(look.width, look.height);
    const pivot = edit && this.host.pivot(edit.id), last = this.last, key = look.accent + look.dark;
    if (edit && pivot && last && last.edit.mesh === edit.mesh && last.edit.choice === edit.choice && last.edit.id === edit.id && last.edit.kind === edit.kind && last.edit.xray === edit.xray && last.pivot === pivot.join() && last.look === key) return;
    if (!edit && !this.mark) return;
    this.clear();
    if (!edit || !pivot) return;
    this.last = { edit, pivot: pivot.join(), look: key };
    const { mesh, choice, kind } = edit, plain = look.dark ? '#aebfdd' : '#2b3850';
    for (const ink of [this.edgeInk, this.dots]) { ink.color.set(plain); ink.depthTest = !edit.xray; }
    for (const ink of [this.chosenInk, this.chosenDots, this.faceInk]) { ink.color.set(look.accent); ink.depthTest = !edit.xray; }
    const place = (list: readonly number[]) => list.flatMap((i) => mesh.points[i].map((value, axis) => value - pivot[axis]));
    const flat = (values: number[]) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(values, 3));
    const group = new THREE.Group(), add = (item: THREE.Object3D, order: number) => { item.renderOrder = order; item.raycast = () => undefined; item.frustumCulled = false; group.add(item); };
    add(new THREE.LineSegments(flat(place(allEdges(mesh).flat())), this.edgeInk), 5);
    // The sides of chosen faces are lit too, and so are the edges between chosen points.
    const all = new Set(choice.points), lit = kind === 'vertex' ? allEdges(mesh).filter(([a, b]) => all.has(a) && all.has(b)).flat() : choice.edges.length ? choice.edges.flatMap(edgeEnds)
      : [...new Set(choice.faces.flatMap((at) => mesh.faces[at].map((a, i, face) => edgeKey(a, face[(i + 1) % face.length]))))].flatMap(edgeEnds);
    if (lit.length) add(new LineSegments2(new LineSegmentsGeometry().setPositions(place(lit)), this.chosenInk), 6);
    if (choice.faces.length) add(new THREE.Mesh(flat(this.trianglesOf(mesh, choice.faces, pivot)), this.faceInk), 4);
    // Points that stand alone are always seen: nothing else shows them.
    const used = kind === 'vertex' ? null : new Set([...mesh.faces.flat(), ...mesh.edges.flat()]), shown = mesh.points.map((_, i) => i).filter((i) => !all.has(i) && !used?.has(i));
    if (shown.length) add(new THREE.Points(flat(place(shown)), this.dots), 7);
    if (choice.points.length) add(new THREE.Points(flat(place(choice.points)), this.chosenDots), 8);
    this.host.attach(edit.id, group);
    this.mark = group;
  }
  /** Lights what was met, widened to the whole border or element at those levels. Tells whether the picture changed. */
  light(edit: MeshEdit3D | null, met: EditChoice | null): boolean {
    const some = !!met && met.points.length + met.edges.length + met.faces.length > 0, pivot = edit && some ? this.host.pivot(edit.id) : null;
    const key = pivot ? [edit!.id, edit!.kind, edit!.xray, pivot, met!.points, met!.edges, met!.faces].join('|') : '';
    if (key === (this.hoverOf?.key ?? '') && (!key || this.hoverOf!.mesh === edit!.mesh)) return false;
    if (this.hoverMark) { this.hoverMark.traverse((item) => (item as THREE.Mesh).geometry?.dispose()); this.host.detach(this.hoverMark); this.hoverMark = undefined; }
    this.hoverOf = key ? { mesh: edit!.mesh, key } : undefined;
    if (!pivot || !edit) return true;
    const { mesh, kind } = edit, taken = choose(mesh, kind, NO_CHOICE, met!, 'set'), group = new THREE.Group();
    const place = (list: readonly number[]) => list.flatMap((i) => mesh.points[i].map((value, axis) => value - pivot[axis]));
    const add = (item: THREE.Object3D, order: number) => { item.renderOrder = order; item.raycast = () => undefined; item.frustumCulled = false; group.add(item); };
    for (const ink of [this.hoverInk, this.hoverDots, this.hoverFace]) ink.depthTest = !edit.xray;
    const ends = taken.edges.length ? taken.edges.flatMap(edgeEnds) : [...new Set(taken.faces.flatMap((at) => mesh.faces[at].map((a, i, face) => edgeKey(a, face[(i + 1) % face.length]))))].flatMap(edgeEnds);
    if (ends.length) add(new LineSegments2(new LineSegmentsGeometry().setPositions(place(ends)), this.hoverInk), 9);
    if (taken.faces.length) add(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(this.trianglesOf(mesh, taken.faces, pivot), 3)), this.hoverFace), 4);
    if (taken.points.length) add(new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(place(taken.points), 3)), this.hoverDots), 10);
    this.host.attach(edit.id, group);
    this.hoverMark = group;
    return true;
  }
  /** The triangles of some faces, about the insertion point of the piece. */
  private trianglesOf(mesh: PolyMesh, faces: readonly number[], pivot: Vec3): number[] {
    const { geometry, faceOf } = this.solid(mesh), index = geometry.index!, position = geometry.getAttribute('position'), wanted = new Set(faces), values: number[] = [];
    for (let t = 0; t < faceOf.length; t++) if (wanted.has(faceOf[t])) for (let k = 0; k < 3; k++) { const at = index.getX(t * 3 + k); values.push(position.getX(at) - pivot[0], position.getY(at) - pivot[1], position.getZ(at) - pivot[2]); }
    return values;
  }
  private clear(): void {
    this.last = undefined;
    if (!this.mark) return;
    this.mark.traverse((item) => (item as THREE.Mesh).geometry?.dispose());
    this.host.detach(this.mark);
    this.mark = undefined;
  }
  dispose(): void {
    this.clear();
    this.light(null, null);
    this.made?.geometry.dispose();
    for (const ink of [this.edgeInk, this.chosenInk, this.dots, this.chosenDots, this.faceInk, this.hoverInk, this.hoverDots, this.hoverFace]) ink.dispose();
  }

  // ---- Finding ----------------------------------------------------------------------------------
  private made?: { mesh: PolyMesh; geometry: THREE.BufferGeometry; faceOf: Uint32Array };
  /** The triangles of the mesh, each with its face. What the scene draws may still be the shape it came from. */
  private solid(mesh: PolyMesh): { geometry: THREE.BufferGeometry; faceOf: Uint32Array } {
    if (this.made?.mesh === mesh) return this.made;
    this.made?.geometry.dispose();
    const { positions, indices, faceOf } = drawn(mesh);
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3)).setIndex(new THREE.BufferAttribute(indices, 1));
    this.made = { mesh, geometry, faceOf };
    return this.made;
  }
  /** The handles stand in the middle of what is chosen, in the world. */
  middle(edit: MeshEdit3D): THREE.Vector3 | null {
    const place = this.host.place(edit.id), points = chosenPoints(edit.mesh, edit.choice);
    if (!place || !points.length) return null;
    return points.reduce((sum, i) => sum.add(new THREE.Vector3(...edit.mesh.points[i])), new THREE.Vector3()).divideScalar(points.length).applyMatrix4(place);
  }
  private hits(edit: MeshEdit3D, place: THREE.Matrix4): THREE.Intersection[] {
    const mesh = new THREE.Mesh(this.solid(edit.mesh).geometry, this.faceInk);
    mesh.matrixWorld.copy(place);
    return this.ray.intersectObject(mesh, false);
  }
  /** Whether a face of the mesh stands between the eye and a point of the world. */
  private hidden(edit: MeshEdit3D, place: THREE.Matrix4, world: THREE.Vector3): boolean {
    if (edit.xray || !edit.mesh.faces.length) return false;
    const screen = world.clone().project(this.host.camera());
    this.ray.setFromCamera(new THREE.Vector2(screen.x, screen.y), this.host.camera());
    const distance = this.ray.ray.origin.distanceTo(world), first = this.hits(edit, place)[0];
    return !!first && first.distance < distance * 0.998;
  }
  /** What a press meets at the level being edited: the nearest point or edge within a few pixels that is seen, or the face in front. */
  at(edit: MeshEdit3D, x: number, y: number): EditChoice {
    const place = this.host.place(edit.id), list = listOf(edit.kind);
    if (!place) return NO_CHOICE;
    const camera = this.host.camera(), corners = this.corners(edit, place);
    if (list === 'faces') {
      this.ray.setFromCamera(this.toView(x, y), camera);
      const hit = this.hits(edit, place)[0];
      return hit ? { ...NO_CHOICE, faces: [this.solid(edit.mesh).faceOf[hit.faceIndex!]] } : NO_CHOICE;
    }
    const near: { gap: number; world: () => THREE.Vector3; found: EditChoice }[] = [], world = (i: number) => new THREE.Vector3(...edit.mesh.points[i]).applyMatrix4(place);
    if (list === 'points') corners.forEach((p, i) => { const gap = p ? Math.hypot(p.x - x, p.y - y) : Infinity; if (gap <= 12) near.push({ gap, world: () => world(i), found: { ...NO_CHOICE, points: [i] } }); });
    else for (const [a, b] of allEdges(edit.mesh)) {
      const p = corners[a], q = corners[b];
      if (!p || !q) continue;
      const dx = q.x - p.x, dy = q.y - p.y, size = dx * dx + dy * dy, t = size > 0 ? Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / size)) : 0, gap = Math.hypot(p.x + dx * t - x, p.y + dy * t - y);
      if (gap <= 10) near.push({ gap, world: () => world(a).lerp(world(b), t), found: { ...NO_CHOICE, edges: [edgeKey(a, b)] } });
    }
    near.sort((a, b) => a.gap - b.gap);
    return near.find((item) => !this.hidden(edit, place, item.world()))?.found ?? NO_CHOICE;
  }
  private corners(edit: MeshEdit3D, place: THREE.Matrix4): (Point | null)[] {
    const at = new THREE.Vector3();
    return edit.mesh.points.map((p) => this.host.screenOf(at.set(...p).applyMatrix4(place)));
  }
  size = { width: 1, height: 1 };
  private toView(x: number, y: number): THREE.Vector2 { return new THREE.Vector2((x / this.size.width) * 2 - 1, 1 - (y / this.size.height) * 2); }
  /** What an area takes: what it touches and is seen, or what lies wholly inside it, hidden or not. */
  within(edit: MeshEdit3D, region: Region, mode: AreaMode): EditChoice {
    const place = this.host.place(edit.id), list = listOf(edit.kind), inside = mode === 'inside';
    if (!place) return NO_CHOICE;
    const { mesh } = edit, corners = this.corners(edit, place), held = (i: number) => { const p = corners[i]; return !!p && region.contains(p); }, solid = this.solid(mesh);
    const picture = edit.xray || inside || !mesh.faces.length ? null : this.host.picture(solid.geometry, place);
    if (list === 'faces') {
      if (picture) {
        const met = new Set<number>();
        for (const span of region.spans(picture.width, picture.height)) for (let x = span.from; x <= span.to; x++) { const triangle = picture.triangleAt(x, span.y); if (triangle >= 0) met.add(solid.faceOf[triangle]); }
        return { ...NO_CHOICE, faces: [...met].sort((a, b) => a - b) };
      }
      if (inside) return { ...NO_CHOICE, faces: mesh.faces.flatMap((face, at) => (face.every(held) ? [at] : [])) };
      const index = solid.geometry.index!, position = solid.geometry.getAttribute('position'), met = new Set<number>(), at = new THREE.Vector3();
      for (let t = 0; t < solid.faceOf.length; t++) { const [a, b, c] = [0, 1, 2].map((k) => this.host.screenOf(at.fromBufferAttribute(position, index.getX(t * 3 + k)).applyMatrix4(place))); if (a && b && c && region.touchesTriangle(a, b, c)) met.add(solid.faceOf[t]); }
      return { ...NO_CHOICE, faces: [...met] };
    }
    // The faces around each point: one of them must be seen next to it, unless nothing hangs from it.
    const around = picture ? mesh.points.map(() => new Set<number>()) : null;
    if (around) mesh.faces.forEach((face, at) => { for (const p of face) around[p].add(at); });
    const seen = (p: Point, faces: ReadonlySet<number>): boolean => {
      if (!picture || !faces.size) return true;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const triangle = picture.triangleAt(Math.round(p.x - 0.5) + dx, Math.round(p.y - 0.5) + dy); if (triangle >= 0 && faces.has(solid.faceOf[triangle])) return true; }
      return false;
    };
    if (list === 'points') return { ...NO_CHOICE, points: mesh.points.flatMap((_, i) => (held(i) && seen(corners[i]!, around?.[i] ?? new Set()) ? [i] : [])) };
    return { ...NO_CHOICE, edges: allEdges(mesh).flatMap(([a, b]) => {
      const p = corners[a], q = corners[b];
      if (!p || !q || !(inside ? held(a) && held(b) : region.touchesSegment(p, q))) return [];
      if (!picture) return [edgeKey(a, b)];
      const faces = new Set([...around![a]].filter((at) => around![b].has(at)));
      return [0, 0.25, 0.5, 0.75, 1].some((t) => { const at = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }; return region.contains(at) && seen(at, faces); }) ? [edgeKey(a, b)] : [];
    }) };
  }

  // ---- Pulling ----------------------------------------------------------------------------------
  /**
   * How far a move of the pointer pulls, in the coordinates of the shape: along the way the faces
   * look, on the plane of the view, or as a plain distance for an inset.
   */
  reach(edit: MeshEdit3D, from: Point, to: Point, step: number): { by: Vec3; distance: number } | null {
    const place = this.host.place(edit.id), middle = this.middle(edit);
    if (!place || !middle || !edit.pull) return null;
    const camera = this.host.camera(), depth = middle.clone().project(camera).z, back = place.clone().invert();
    const spread = (p: Point) => { const at = this.toView(p.x, p.y); return new THREE.Vector3(at.x, at.y, depth).unproject(camera); }, moved = spread(to).sub(spread(from));
    const scale = Math.cbrt(Math.abs(place.determinant())) || 1, pixel = spread({ x: from.x, y: from.y + 1 }).distanceTo(spread(from)), snap = (value: number) => (step ? Math.round(value / step) * step : value);
    if (edit.pull.how === 'inset') return { by: [0, 0, 0], distance: snap(moved.length() / scale) };
    const { along } = edit.pull;
    if (!along) {
      const start = back.clone(), origin = new THREE.Vector3().applyMatrix4(start), by = moved.applyMatrix4(start).sub(origin);
      return { by: [snap(by.x), snap(by.y), snap(by.z)], distance: by.length() };
    }
    const tip = new THREE.Vector3(...along).applyMatrix4(place).sub(new THREE.Vector3().applyMatrix4(place)), unit = tip.length() || 1, a = this.host.screenOf(middle), b = this.host.screenOf(middle.clone().add(tip.clone().multiplyScalar((pixel * 20) / unit)));
    if (!a || !b) return null;
    // Seen from the front the direction has no length on the screen: up pulls out then.
    const way = { x: (b.x - a.x) / 20, y: (b.y - a.y) / 20 }, size = Math.hypot(way.x, way.y), dx = to.x - from.x, dy = to.y - from.y;
    const pixels = size > 0.15 ? (dx * way.x + dy * way.y) / (size * size) : -dy, distance = snap((pixels * pixel) / unit);
    return { by: along.map((value) => value * distance) as Vec3, distance };
  }
}
