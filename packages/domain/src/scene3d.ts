import { type MaterialGraph, validGraph } from "./material-graph";
import { Lattice3D, validLattice } from "./ffd3d";
import { Modifier3D, validModifiers } from "./modifiers3d";
import { Polygons3D, validPolygons } from "./polymesh-store3d";
import { Feature3D, MAX_FEATURES, MAX_PART_DEPTH, MAX_PART_FEATURES, Part3D, partMeshes } from "./part3d";
import { Matrix4, decompose4, invert4, localMatrix, multiply4, packedLength, unpackFloats, unpackIndices } from "./space3d";

/**
 * The scene of a 3D object (ADR-0043): pieces in a tree, with their insertion points, shapes,
 * materials, textures, lights and cameras. It is plain data without Three.js. A layer of the
 * document holds one, together with its last render, which is what the page shows.
 *
 * Units are metres, Y is up and the front looks along +Z, as in glTF, so that what is exported
 * opens upright and at its size in Blender and other programs.
 */
export type Vec3 = [number, number, number];
/** A unit quaternion: x, y, z, w. */
export type Quat = [number, number, number, number];

/** A closed outline as x, y pairs, Y up, with the holes inside it. */
export interface Outline3D { points: number[]; holes: number[][] }
export type Shape3D =
  | { type: "box"; size: Vec3; segments: Vec3 }
  | { type: "sphere"; radius: number; segments: number; rings: number }
  /** A cube blown up into a ball: quadrilaterals everywhere and no poles. */
  | { type: "quadSphere"; radius: number; segments: number }
  /** Equal triangles from an icosahedron, split detail times. */
  | { type: "icoSphere"; radius: number; detail: number }
  | { type: "cylinder"; top: number; bottom: number; height: number; segments: number; open: boolean }
  | { type: "torus"; radius: number; tube: number; segments: number; sides: number }
  | { type: "capsule"; radius: number; length: number; segments: number }
  | { type: "plane"; width: number; height: number; segments: number }
  | { type: "extrude"; outlines: Outline3D[]; depth: number; bevel: number; bevelSegments: number }
  /** A profile of radius, height pairs turned about the Y axis. */
  | { type: "lathe"; profile: number[]; segments: number; angle: number }
  /** A round section, or a drawn one, carried along a path of x, y, z triples. */
  | { type: "sweep"; path: number[]; radius: number; section: number[]; segments: number; sides: number; closed: boolean }
  | { type: "mesh"; mesh: string }
  /** A parametric part, built feature by feature by the solid kernel (ADR-0044). */
  | Part3D;
export type ShapeType = Shape3D["type"];

export interface Light3D {
  type: "sun" | "point" | "spot" | "area";
  color: string;
  intensity: number;
  /** Reach of a point or spot light; 0 has no end. */
  distance: number;
  /** Half the opening of a spot light, in degrees, and how soft its edge is. */
  angle: number;
  softness: number;
  /** Size of an area light. */
  width: number;
  height: number;
  shadow: boolean;
}
export interface Camera3D { type: "perspective" | "orthographic"; fov: number; size: number; near: number; far: number }

export interface Node3D {
  id: string;
  name: string;
  /** The piece this one is linked to and moves with. */
  parent: string | null;
  /** Where the insertion point of the piece sits, measured from that of its parent. */
  position: Vec3;
  rotation: Quat;
  scale: Vec3;
  /** The insertion point, in the coordinates of the shape: the piece turns about it. */
  pivot: Vec3;
  visible: boolean;
  locked: boolean;
  shape?: Shape3D;
  material?: string;
  smooth?: boolean;
  light?: Light3D;
  camera?: Camera3D;
  /** A free-form deformation over the shape, kept apart from it until it is applied (SC-0186). */
  deform?: Lattice3D;
  /** Subdivision surfaces and simplifications over the shape, in the order they act (SC-0193). */
  modifiers?: Modifier3D[];
}

export const MAP_SLOTS = ["color", "normal", "roughness", "metalness", "occlusion", "emissive", "displacement", "opacity"] as const;
export type MapSlot = (typeof MAP_SLOTS)[number];
export interface Material3D {
  id: string;
  name: string;
  color: string;
  metalness: number;
  roughness: number;
  emissive: string;
  emissiveIntensity: number;
  opacity: number;
  /** How much light goes through, as in glass, and how much it bends. */
  transmission: number;
  ior: number;
  /** How thick what light goes through is, in metres, when it is not a thick piece of glass. */
  thickness?: number;
  clearcoat: number;
  doubleSided: boolean;
  normalScale: number;
  displacementScale: number;
  maps: Partial<Record<MapSlot, string>>;
  /** How many times the textures repeat across the piece, and their turn in degrees. */
  repeat: [number, number];
  offset: [number, number];
  turn: number;
  /** Its colours are shown as they are, without lights or shadows, as a picture on the page (SC-0194). */
  unlit?: boolean;
  /** Its pattern, made by nodes instead of pictures (ADR-0046). */
  graph?: MaterialGraph;
}
export interface Texture3D { id: string; name: string; source: string }
/** Stored geometry: little-endian numbers in base64, 32 bits each, as glTF keeps them. */
/** Lines are the drawn edges of a part, as pairs of x, y, z ends; polygons, the faces a person edits, which its triangles draw (ADR-0045). */
export interface Mesh3D { id: string; positions: string; indices: string; normals?: string; uvs?: string; colors?: string; lines?: string; polygons?: Polygons3D }
/** How a view draws the scene: edges only, plain solids, materials, or as the page renders it. */
export type Shading3D = "wire" | "outline" | "solid" | "material" | "rendered";
/** A view of the 3D workspace when the screen is divided, with its own way of drawing. */
export interface Pane3D { name: string; view: View3D; shading?: Shading3D }
/**
 * How the 3D workspace divides the screen, and which of its views is the main one: the view of
 * the scene, which the page shows, follows the main one.
 */
export interface Layout3D { split: "single" | "columns" | "rows" | "quad"; panes: Pane3D[]; main: number }

export interface View3D {
  position: Vec3;
  target: Vec3;
  fov: number;
  orthographic: boolean;
  /** The camera of the scene it looks through, or null for a view of its own. */
  camera: string | null;
}
/** Light from all around: a studio, an even sky, a picture of the scene seen all around, or none. */
export const ENVIRONMENTS = ["studio", "soft", "picture", "none"] as const;
/**
 * What the rendered look adds over the lights (SC-0179): contact darkness where surfaces meet,
 * a glow around what is brighter than white, a camera focus that blurs what is nearer or
 * farther, and the shadow of the pieces on the ground below them.
 */
export interface Effects3D {
  /** Strength of the darkness where surfaces meet, 0 for none, 1 for full. */
  occlusion: number;
  /** Strength of the glow, 0 for none. */
  bloom: number;
  /** Distance in metres from the eye that stays sharp, 0 for everything sharp. */
  focus: number;
  /** How much what is out of focus blurs, 0 to 1. */
  blur: number;
  /** The shadow of the pieces on the ground. */
  ground: boolean;
}
export const NO_EFFECTS: Effects3D = { occlusion: 0, bloom: 0, focus: 0, blur: 0, ground: false };
export interface World3D {
  environment: (typeof ENVIRONMENTS)[number];
  intensity: number;
  /** Null leaves what is behind see-through, so the page shows. */
  background: string | null;
  exposure: number;
  effects?: Effects3D;
  /** The texture of a panorama, two units wide for one high, that lights the scene as "picture" (SC-0183). */
  picture?: string;
}
export interface Scene3D {
  version: 1;
  nodes: Node3D[];
  materials: Material3D[];
  textures: Texture3D[];
  meshes: Mesh3D[];
  view: View3D;
  world: World3D;
  layout?: Layout3D;
}
/** The meshes a shape draws from. */
export function shapeMeshes(shape: Shape3D | undefined): string[] {
  return shape?.type === "mesh" ? [shape.mesh] : shape?.type === "part" ? partMeshes(shape) : [];
}

export const MAX_NODES = 2000;
export const MAX_MATERIALS = 500;
export const MAX_TEXTURES = 200;
export const MAX_MESHES = 1000;
/** Corners one stored mesh may have. */
export const MAX_VERTICES = 2_000_000;

// ---- What new things look like ----------------------------------------------------------------
export function newNode(id: string, name: string, extra: Partial<Node3D> = {}): Node3D {
  return { id, name, parent: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], pivot: [0, 0, 0], visible: true, locked: false, ...extra };
}
export function newMaterial(id: string, name: string, extra: Partial<Material3D> = {}): Material3D {
  return {
    id, name, color: "#b9c2d0", metalness: 0, roughness: 0.55, emissive: "#000000", emissiveIntensity: 1, opacity: 1, transmission: 0, ior: 1.5, clearcoat: 0,
    doubleSided: false, normalScale: 1, displacementScale: 0, maps: {}, repeat: [1, 1], offset: [0, 0], turn: 0, ...extra,
  };
}
export function newLight(type: Light3D["type"], extra: Partial<Light3D> = {}): Light3D {
  return { type, color: "#ffffff", intensity: { sun: 2.5, point: 20, spot: 60, area: 8 }[type], distance: 0, angle: 35, softness: 0.4, width: 1, height: 1, shadow: type !== "area", ...extra };
}
export const newCamera = (extra: Partial<Camera3D> = {}): Camera3D => ({ type: "perspective", fov: 40, size: 4, near: 0.01, far: 1000, ...extra });

/** The shapes the workspace offers, about a metre across and centred on their insertion point. */
export type PrimitiveType = Exclude<ShapeType, "extrude" | "lathe" | "sweep" | "mesh" | "part">;
export const PRIMITIVES: Readonly<Record<PrimitiveType, Shape3D>> = {
  box: { type: "box", size: [1, 1, 1], segments: [1, 1, 1] },
  sphere: { type: "sphere", radius: 0.5, segments: 48, rings: 24 },
  quadSphere: { type: "quadSphere", radius: 0.5, segments: 16 },
  icoSphere: { type: "icoSphere", radius: 0.5, detail: 3 },
  cylinder: { type: "cylinder", top: 0.5, bottom: 0.5, height: 1, segments: 48, open: false },
  torus: { type: "torus", radius: 0.4, tube: 0.15, segments: 64, sides: 24 },
  capsule: { type: "capsule", radius: 0.3, length: 0.6, segments: 32 },
  plane: { type: "plane", width: 1, height: 1, segments: 1 },
};
/** The kinds of ball, which a sphere can become while it keeps its radius. */
export const SPHERE_KINDS = ["sphere", "icoSphere", "quadSphere"] as const;
export type SphereKind = (typeof SPHERE_KINDS)[number];
export function asSphere(shape: Shape3D, kind: SphereKind): Shape3D {
  const radius = "radius" in shape && (SPHERE_KINDS as readonly string[]).includes(shape.type) ? shape.radius : 0.5;
  return { ...(structuredClone(PRIMITIVES[kind]) as Extract<Shape3D, { radius: number }>), radius } as Shape3D;
}
export function emptyScene(): Scene3D {
  return {
    version: 1, nodes: [], materials: [], textures: [], meshes: [],
    view: { position: [2.6, 1.9, 3.4], target: [0, 0, 0], fov: 35, orthographic: false, camera: null },
    world: { environment: "studio", intensity: 1, background: null, exposure: 1 },
  };
}

// ---- The tree ---------------------------------------------------------------------------------
export const nodeOf = (scene: Scene3D, id: string | null | undefined): Node3D | undefined => (id ? scene.nodes.find((node) => node.id === id) : undefined);
export function worldMatrix(scene: Scene3D, id: string | null): Matrix4 {
  const node = nodeOf(scene, id);
  if (!node) return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return node.parent ? multiply4(worldMatrix(scene, node.parent), localMatrix(node)) : localMatrix(node);
}
/** Some pieces with all that hangs from them. */
export function withDescendants(scene: Scene3D, ids: Iterable<string>): Set<string> {
  const taken = new Set(ids);
  // Parents come before their pieces, so one pass finds them all.
  for (const node of scene.nodes) if (node.parent && taken.has(node.parent)) taken.add(node.id);
  return taken;
}
/** Parents before their pieces, keeping the order among siblings. */
export function sortNodes(nodes: readonly Node3D[]): Node3D[] {
  const children = new Map<string | null, Node3D[]>(), known = new Set(nodes.map((node) => node.id));
  for (const node of nodes) {
    const parent = node.parent && known.has(node.parent) ? node.parent : null;
    const siblings = children.get(parent) ?? [];
    siblings.push(parent === node.parent ? node : { ...node, parent });
    children.set(parent, siblings);
  }
  const out: Node3D[] = [];
  const visit = (id: string | null) => { for (const node of children.get(id) ?? []) { out.push(node); visit(node.id); } };
  visit(null);
  return out;
}
export const patchNode = (scene: Scene3D, id: string, patch: Partial<Node3D>): Scene3D => ({ ...scene, nodes: scene.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)) });
/** Links pieces to another one, or to nothing, leaving each where it is. Null when a piece would hang from itself. */
export function linkNodes(scene: Scene3D, ids: readonly string[], parent: string | null): Scene3D | null {
  const moving = new Set(ids);
  if (parent && withDescendants(scene, ids).has(parent)) return null;
  const inverse = invert4(worldMatrix(scene, parent));
  if (!inverse) return null;
  return { ...scene, nodes: sortNodes(scene.nodes.map((node) => moving.has(node.id) && node.parent !== parent
    ? { ...node, parent, ...decompose4(multiply4(inverse, worldMatrix(scene, node.id))) } : node)) };
}
/** Moves, turns or stretches pieces by a change measured in the world; those that hang from another one of them go with it. */
export function transformNodes(scene: Scene3D, ids: readonly string[], delta: Matrix4): Scene3D {
  const moving = new Set(ids.filter((id) => !nodeOf(scene, id)?.locked && !ids.some((other) => other !== id && withDescendants(scene, [other]).has(id))));
  return { ...scene, nodes: scene.nodes.map((node) => {
    const inverse = moving.has(node.id) ? invert4(worldMatrix(scene, node.parent)) : null;
    return inverse ? { ...node, ...decompose4(multiply4(inverse, multiply4(delta, worldMatrix(scene, node.id)))) } : node;
  }) };
}
/** The corner view: the name its pane takes and the side it looks from. */
export const CORNER_VIEW: { name: string; from: Vec3 } = { name: "Perspective", from: [0.76, 0.56, 1] };
/** Where a pane has to stand to take in some pieces from the corner, or null when it cannot tell. */
export type CornerFraming = (pane: number, ids: readonly string[]) => Pick<View3D, "position" | "target"> | null;
/** The views that looked through a camera that is no longer there become corner views, the one of the page included. */
function leaveCameras(scene: Scene3D, framing?: CornerFraming): Scene3D {
  const cameras = new Set(scene.nodes.filter((node) => node.camera).map((node) => node.id)), lost = (view: View3D) => !!view.camera && !cameras.has(view.camera);
  const layout: Layout3D = scene.layout ?? { split: "single", panes: [{ name: CORNER_VIEW.name, view: scene.view }], main: 0 };
  if (![scene.view, ...layout.panes.map((pane) => pane.view)].some(lost)) return scene;
  const shapes = scene.nodes.filter((node) => node.shape && node.visible).map((node) => node.id);
  const corner = (view: View3D, pane: number): View3D => {
    // Without a frame of the pieces it turns to the corner about what it looked at before the camera.
    const reach = (Math.hypot(...view.position.map((value, axis) => value - view.target[axis])) || 4) / Math.hypot(...CORNER_VIEW.from);
    const place = (shapes.length ? framing?.(pane, shapes) : null) ?? { position: view.target.map((value, axis) => value + CORNER_VIEW.from[axis] * reach) as Vec3, target: view.target };
    return { ...view, ...place, orthographic: false, camera: null };
  };
  const view = lost(scene.view) ? corner(scene.view, layout.main) : scene.view;
  const panes = layout.panes.map((pane, index) => {
    // The main pane shows the view of the scene, whatever its own says.
    if (index === layout.main && view !== scene.view) return { ...pane, name: CORNER_VIEW.name, view };
    if (!lost(pane.view)) return pane;
    return { ...pane, name: index === layout.main ? pane.name : CORNER_VIEW.name, view: corner(pane.view, index) };
  });
  return { ...scene, view, layout: { ...layout, panes } };
}
/** Takes pieces away with everything that hangs from them, and what nothing uses any more. */
export function removeNodes(scene: Scene3D, ids: Iterable<string>, framing?: CornerFraming): Scene3D {
  const gone = withDescendants(scene, ids);
  return pruneScene(leaveCameras({ ...scene, nodes: scene.nodes.filter((node) => !gone.has(node.id)) }, framing));
}
/** Copies pieces with what hangs from them; the copies share materials and stored meshes. */
export function copyNodes(scene: Scene3D, ids: readonly string[], makeId: () => string): { scene: Scene3D; ids: string[] } {
  const taken = withDescendants(scene, ids), renamed = new Map([...taken].map((id) => [id, makeId()]));
  const copies = scene.nodes.filter((node) => taken.has(node.id))
    .map((node) => ({ ...structuredClone(node), id: renamed.get(node.id)!, parent: node.parent && renamed.has(node.parent) ? renamed.get(node.parent)! : node.parent }));
  return { scene: { ...scene, nodes: sortNodes([...scene.nodes, ...copies]) }, ids: ids.map((id) => renamed.get(id)!) };
}
/** Moves the insertion point of a piece, in its own coordinates, leaving the piece and what hangs from it where they are. */
export function moveInsertion(scene: Scene3D, id: string, pivot: Vec3): Scene3D {
  const node = nodeOf(scene, id);
  if (!node) return scene;
  const shift = pivot.map((value, axis) => value - node.pivot[axis]), m = localMatrix(node);
  const position = [0, 1, 2].map((row) => m[12 + row] + m[row] * shift[0] + m[4 + row] * shift[1] + m[8 + row] * shift[2]) as Vec3;
  return { ...scene, nodes: scene.nodes.map((item) => item.id === id ? { ...item, pivot, position }
    : item.parent === id ? { ...item, position: item.position.map((value, axis) => value - shift[axis]) as Vec3 } : item) };
}
/** Drops the meshes and the textures that nothing uses. Materials stay: they are the palette of the scene. */
export function pruneScene(scene: Scene3D): Scene3D {
  const meshes = new Set(scene.nodes.flatMap((node) => shapeMeshes(node.shape)));
  const textures = new Set([...scene.materials.flatMap((material) => Object.values(material.maps)), ...(scene.world.picture ? [scene.world.picture] : [])]);
  return { ...scene, meshes: scene.meshes.filter((mesh) => meshes.has(mesh.id)), textures: scene.textures.filter((texture) => textures.has(texture.id)) };
}
/** A name nobody in the list has: Box, Box 2, Box 3. */
export function freeName(taken: readonly { name: string }[], name: string): string {
  const names = new Set(taken.map((item) => item.name)), base = name.replace(/ \d+$/, "");
  if (!names.has(name)) return name;
  let index = 2;
  while (names.has(`${base} ${index}`)) index++;
  return `${base} ${index}`;
}

// ---- Checking what is stored ------------------------------------------------------------------
type Field = (value: unknown) => boolean;
const number = (min: number, max: number): Field => (value) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const whole = (min: number, max: number): Field => (value) => Number.isInteger(value) && number(min, max)(value);
const text = (max: number, min = 0): Field => (value) => typeof value === "string" && value.length >= min && value.length <= max;
const flag: Field = (value) => typeof value === "boolean";
const oneOf = (...values: readonly unknown[]): Field => (value) => values.includes(value);
const color: Field = (value) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const list = (item: Field, min: number, max: number): Field => (value) => Array.isArray(value) && value.length >= min && value.length <= max && value.every(item);
const tuple = (item: Field, length: number): Field => list(item, length, length);
const maybe = (field: Field): Field => (value) => value === undefined || field(value);
const orNull = (field: Field): Field => (value) => value === null || field(value);
const identity = text(100, 1), coordinate = number(-1e6, 1e6), size = number(1e-6, 1e6);
/** Exactly these fields, each one valid. */
const record = (fields: Record<string, Field>): Field => (value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const given = value as Record<string, unknown>;
  return Object.keys(given).every((key) => Object.hasOwn(fields, key) && given[key] !== undefined) && Object.entries(fields).every(([key, field]) => field(given[key]));
};
const groupsOf = (length: number, min: number, max: number): Field => (value) => list(coordinate, min * length, max * length)(value) && (value as number[]).length % length === 0;
const SHAPES: Record<ShapeType, Field> = {
  box: record({ type: oneOf("box"), size: tuple(size, 3), segments: tuple(whole(1, 200), 3) }),
  sphere: record({ type: oneOf("sphere"), radius: size, segments: whole(3, 512), rings: whole(2, 256) }),
  quadSphere: record({ type: oneOf("quadSphere"), radius: size, segments: whole(1, 200) }),
  icoSphere: record({ type: oneOf("icoSphere"), radius: size, detail: whole(0, 6) }),
  cylinder: record({ type: oneOf("cylinder"), top: number(0, 1e6), bottom: number(0, 1e6), height: size, segments: whole(3, 512), open: flag }),
  torus: record({ type: oneOf("torus"), radius: size, tube: size, segments: whole(3, 512), sides: whole(3, 256) }),
  capsule: record({ type: oneOf("capsule"), radius: size, length: number(0, 1e6), segments: whole(3, 256) }),
  plane: record({ type: oneOf("plane"), width: size, height: size, segments: whole(1, 500) }),
  extrude: record({ type: oneOf("extrude"), outlines: list(record({ points: groupsOf(2, 3, 20000), holes: list(groupsOf(2, 3, 20000), 0, 500) }), 1, 500), depth: size, bevel: number(0, 1e6), bevelSegments: whole(0, 32) }),
  lathe: record({ type: oneOf("lathe"), profile: groupsOf(2, 2, 5000), segments: whole(3, 512), angle: number(1, 360) }),
  sweep: record({ type: oneOf("sweep"), path: groupsOf(3, 2, 5000), radius: size, section: groupsOf(2, 0, 2000), segments: whole(1, 5000), sides: whole(3, 256), closed: flag }),
  mesh: record({ type: oneOf("mesh"), mesh: identity }),
  part: () => false,
};
const vector = tuple(coordinate, 3), direction = (value: unknown) => vector(value) && Math.abs(Math.hypot(...(value as number[])) - 1) <= 1e-3;
const plane = (value: unknown) => record({ origin: vector, normal: direction, xAxis: direction })(value) && Math.abs((value as { normal: number[]; xAxis: number[] }).normal.reduce((sum, item, index) => sum + item * (value as { xAxis: number[] }).xAxis[index], 0)) <= 1e-3;
const profile = list(record({ points: groupsOf(2, 3, 20000), holes: list(groupsOf(2, 3, 20000), 0, 500) }), 1, 500);
const operation = oneOf("new", "add", "remove", "intersect");
const edges: Field = (value) => record({ kind: oneOf("all") })(value) || record({ kind: oneOf("feature"), feature: identity })(value) || record({ kind: oneOf("picked"), points: groupsOf(3, 1, 2000) })(value);
const BODIES: Record<string, Field> = {
  box: record({ type: oneOf("box"), size: tuple(size, 3) }), sphere: record({ type: oneOf("sphere"), radius: size }), cylinder: record({ type: oneOf("cylinder"), radius: size, height: size }),
  cone: record({ type: oneOf("cone"), bottom: number(0, 1e6), top: number(0, 1e6), height: size }), torus: record({ type: oneOf("torus"), radius: size, tube: size }), mesh: record({ type: oneOf("mesh"), mesh: identity }),
};
/** The body of a feature; a part inside it is checked by featureCount, which knows how deep it is. */
const body: Field = (value) => {
  const type = (value as { type?: unknown } | null)?.type;
  return type === "part" ? record({ type: oneOf("part"), features: Array.isArray })(value) : typeof type === "string" && Object.hasOwn(BODIES, type) && BODIES[type](value);
};
const base = { id: identity, name: text(150, 1), suppressed: flag };
const FEATURES: Record<string, Field> = {
  extrude: record({ ...base, type: oneOf("extrude"), plane, profile, depth: number(0, 1e6), back: number(0, 1e6), symmetric: flag, draft: number(-89, 89), operation }),
  revolve: record({ ...base, type: oneOf("revolve"), plane, profile, axis: oneOf("x", "y"), angle: number(0.01, 360), operation }),
  fillet: record({ ...base, type: oneOf("fillet"), edges, radius: size }),
  chamfer: record({ ...base, type: oneOf("chamfer"), edges, distance: size }),
  shell: record({ ...base, type: oneOf("shell"), faces: record({ points: groupsOf(3, 0, 2000) }), thickness: number(-1e6, 1e6) }),
  body: record({ ...base, type: oneOf("body"), shape: body, matrix: tuple(coordinate, 16), operation }),
  mirror: record({ ...base, type: oneOf("mirror"), plane }),
  pattern: record({ ...base, type: oneOf("pattern"), mode: oneOf("linear", "circular"), direction, point: vector, count: whole(2, 500), step: number(-1e6, 1e6) }),
  /** One picked point on the rim the thread starts from. */
  loft: record({ ...base, type: oneOf("loft"), sections: list(record({ plane, points: groupsOf(2, 3, 20000) }), 2, 50), ruled: flag, operation }),
  thread: record({ ...base, type: oneOf("thread"), edges: record({ kind: oneOf("picked"), points: groupsOf(3, 1, 1) }), pitch: size, length: size, depth: maybe(size), external: flag, turn: oneOf("right", "left") }),
};
const feature: Field = (value) => { const type = (value as { type?: unknown } | null)?.type; return typeof type === "string" && Object.hasOwn(FEATURES, type) && FEATURES[type](value); };
/** How many features a valid list holds, those of the parts inside it included, or -1 when it is not valid or too deep. */
function featureCount(value: unknown, depth: number): number {
  if (depth > MAX_PART_DEPTH || !list(feature, depth > 1 ? 1 : 0, MAX_FEATURES)(value)) return -1;
  const seen = new Set<string>();
  let count = 0;
  for (const item of value as Feature3D[]) {
    if (seen.has(item.id)) return -1;
    if ((item.type === "fillet" || item.type === "chamfer") && item.edges.kind === "feature" && !seen.has(item.edges.feature)) return -1;
    seen.add(item.id);
    const inner = item.type === "body" && item.shape.type === "part" ? featureCount(item.shape.features, depth + 1) : 0;
    count += 1 + inner;
    if (inner < 0 || count > MAX_PART_FEATURES) return -1;
  }
  return count;
}
/** Features of a part: each valid, with distinct names, and an edge query naming an earlier one. The solid kernel checks what it is asked with it. */
export function validFeatures(value: unknown): value is Feature3D[] {
  return featureCount(value, 1) >= 0;
}
/** A part: valid features and a rollback inside the list. */
SHAPES.part = (value) => record({ type: oneOf("part"), features: validFeatures, rollback: whole(0, MAX_FEATURES), mesh: identity })(value) && (value as Part3D).rollback <= (value as Part3D).features.length;
const shape: Field = (value) => {
  const type = typeof value === "object" && value !== null ? (value as { type?: unknown }).type : undefined;
  return typeof type === "string" && Object.hasOwn(SHAPES, type) && SHAPES[type as ShapeType](value);
};
const light = record({ type: oneOf("sun", "point", "spot", "area"), color, intensity: number(0, 100000), distance: number(0, 1e6), angle: number(1, 89), softness: number(0, 1), width: size, height: size, shadow: flag });
const camera = record({ type: oneOf("perspective", "orthographic"), fov: number(1, 170), size, near: number(1e-4, 1e6), far: number(1e-3, 1e7) });
/** A rotation is a quaternion of length one, give or take what a file of other programs rounds. */
const unitLength = (q: readonly number[]) => Math.abs(Math.hypot(...q) - 1) <= 1e-3;
const node = record({
  id: identity, name: text(150), parent: orNull(identity), position: tuple(coordinate, 3), rotation: (value) => tuple(number(-1.0001, 1.0001), 4)(value) && unitLength(value as number[]), scale: tuple(coordinate, 3), pivot: tuple(coordinate, 3),
  visible: flag, locked: flag, shape: maybe(shape), material: maybe(identity), smooth: maybe(flag), light: maybe(light), camera: maybe(camera), deform: maybe(validLattice), modifiers: maybe(validModifiers),
});
const maps = record(Object.fromEntries(MAP_SLOTS.map((slot) => [slot, maybe(identity)])));
const material = record({
  id: identity, name: text(150), color, metalness: number(0, 1), roughness: number(0, 1), emissive: color, emissiveIntensity: number(0, 1000), opacity: number(0, 1), transmission: number(0, 1), ior: number(1, 2.5), clearcoat: number(0, 1),
  doubleSided: flag, normalScale: number(0, 10), displacementScale: number(-1000, 1000), maps, repeat: tuple(number(0.001, 1000), 2), offset: tuple(number(-1000, 1000), 2), turn: number(-360, 360), thickness: maybe(number(0, 100)), unlit: maybe(flag), graph: maybe(validGraph),
});
const texture = record({ id: identity, name: text(150), source: (value) => typeof value === "string" && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value) });
const packed: Field = (value) => typeof value === "string" && packedLength(value) >= 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(value);
const mesh = record({ id: identity, positions: packed, indices: packed, normals: maybe(packed), uvs: maybe(packed), colors: maybe(packed), lines: maybe(packed), polygons: maybe(record({ points: packed, sizes: packed, corners: packed, edges: packed })) });
const view = record({ position: tuple(coordinate, 3), target: tuple(coordinate, 3), fov: number(1, 170), orthographic: flag, camera: orNull(identity) });
const effects = record({ occlusion: number(0, 1), bloom: number(0, 3), focus: number(0, 1e6), blur: number(0, 1), ground: flag });
const world = record({ environment: oneOf(...ENVIRONMENTS), intensity: number(0, 20), background: orNull(color), exposure: number(0.01, 20), effects: maybe(effects), picture: maybe(identity) });
const PANES: Record<Layout3D["split"], number> = { single: 1, columns: 2, rows: 2, quad: 4 };
const layout: Field = (value) => record({ split: oneOf(...Object.keys(PANES)), panes: list(record({ name: text(60, 1), view, shading: maybe(oneOf("wire", "outline", "solid", "material", "rendered")) }), 1, 4), main: whole(0, 3) })(value)
  && (value as Layout3D).panes.length === PANES[(value as Layout3D).split] && (value as Layout3D).main < (value as Layout3D).panes.length;
const sceneFields = record({
  version: oneOf(1), nodes: list(node, 0, MAX_NODES), materials: list(material, 0, MAX_MATERIALS), textures: list(texture, 0, MAX_TEXTURES), meshes: list(mesh, 0, MAX_MESHES), view, world, layout: maybe(layout),
});
/** Whether stored geometry holds together: whole corners, the same count in every list, and faces that name corners it has. */
export function validMesh(data: Mesh3D): boolean {
  const corners = packedLength(data.positions) / 3, faces = packedLength(data.indices) / 3;
  if (!Number.isInteger(corners) || !Number.isInteger(faces) || corners > MAX_VERTICES) return false;
  // Only a mesh of loose points or edges has nothing to draw as a surface.
  if ((corners < 3 || faces < 1) && !(data.polygons && !corners && !faces && !packedLength(data.polygons.sizes))) return false;
  if (data.polygons && !validPolygons(data.polygons, MAX_VERTICES)) return false;
  for (const [values, width] of [[data.normals, 3], [data.uvs, 2], [data.colors, 3]] as const) if (values !== undefined && packedLength(values) !== corners * width) return false;
  if (data.lines !== undefined && (packedLength(data.lines) % 6 !== 0 || packedLength(data.lines) / 2 > MAX_VERTICES)) return false;
  for (const index of unpackIndices(data.indices)) if (index >= corners) return false;
  for (const values of [data.positions, data.normals, data.uvs, data.colors, data.lines]) if (values !== undefined) for (const value of unpackFloats(values)) if (!Number.isFinite(value)) return false;
  return true;
}
/** A strict check of a stored scene: known fields, parents before their pieces, and no name that leads nowhere. */
export function validScene(value: unknown): value is Scene3D {
  if (!sceneFields(value)) return false;
  const scene = value as Scene3D, seen = new Set<string>();
  const names = (items: readonly { id: string }[]) => new Set(items.map((item) => item.id));
  if (![scene.nodes, scene.materials, scene.textures, scene.meshes].every((items) => names(items).size === items.length)) return false;
  const materials = names(scene.materials), textures = names(scene.textures), meshes = names(scene.meshes);
  for (const item of scene.nodes) {
    if ((item.parent && !seen.has(item.parent)) || (item.material && !materials.has(item.material)) || shapeMeshes(item.shape).some((id) => !meshes.has(id))) return false;
    if ([item.shape, item.light, item.camera].filter(Boolean).length > 1 || (item.modifiers && !item.shape)) return false;
    seen.add(item.id);
  }
  if (scene.materials.some((item) => Object.values(item.maps).some((map) => !textures.has(map)))) return false;
  // A panorama around the scene names one of its textures, and "picture" needs one.
  if ((scene.world.picture !== undefined && !textures.has(scene.world.picture)) || (scene.world.environment === "picture" && scene.world.picture === undefined)) return false;
  const cameras = new Set(scene.nodes.filter((item) => item.camera).map((item) => item.id));
  if ([scene.view, ...(scene.layout?.panes.map((pane) => pane.view) ?? [])].some((view) => view.camera && !cameras.has(view.camera))) return false;
  return scene.meshes.every(validMesh);
}

/**
 * The colour and width, in pixels of a picture drawn scale times the size of the object, of the
 * lines of a 3D object on the page (SC-0184). Only the wireframe and outline looks of its main
 * view draw lines, and they take the stroke of the object in the Drawing workspace: its colour,
 * or the usual ink when it has none, and its width, or one pixel when it is zero. An object
 * without a stroke keeps the usual thin lines.
 */
export function pageInk(object: { stroke: string; strokeWidth: number; scene3d?: Scene3D }, scale: number): { color: string; width: number } | undefined {
  const scene = object.scene3d, look = scene?.layout?.panes[scene.layout.main]?.shading;
  if ((look !== "wire" && look !== "outline") || (object.stroke === "none" && !(object.strokeWidth > 0))) return undefined;
  return { color: object.stroke !== "none" ? object.stroke : look === "wire" ? "#4b5a73" : "#1b2330", width: object.strokeWidth > 0 ? object.strokeWidth * scale : 1 };
}
