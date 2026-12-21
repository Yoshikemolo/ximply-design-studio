import { emptyScene, freeName, Material3D, Mesh3D, newMaterial, newNode, Node3D, Outline3D, Scene3D, Shape3D, sortNodes, Texture3D, validScene, Vec3 } from "./scene3d";
import { packNumbers, quatFromDegrees } from "./space3d";
import type { Box } from "./rasterize";

/**
 * Generate 3D object from selection (SC-0174): the format a model answers in, as the versioned
 * skill services/api/src/skills/scene3d-from-drawing.v2.md describes it, and how an answer
 * becomes pieces of a scene. The service checks the same rules (services/api/src/scene_generation.py);
 * the editor checks them again, since an answer is untrusted data: it is read as JSON only,
 * nothing in it is run or fetched, and words inside it are only names.
 */
export const GENERATION_FORMAT = "xds-scene3d-generation";
export const GENERATION_SKILL = 1;
export const GENERATION_LIMITS = {
  pieces: 200, materials: 64, textures: 16, depth: 16, outlines: 16, holes: 16, outlinePoints: 500, pathPoints: 500,
  meshCorners: 5000, meshTriangles: 10000, totalPoints: 50000, name: 80, reach: 1000, least: 0.0001,
} as const;

export type GeneratedShape =
  | { type: "box"; size: Vec3 }
  | { type: "sphere"; radius: number }
  | { type: "cylinder"; top: number; bottom: number; height: number }
  | { type: "torus"; radius: number; tube: number }
  | { type: "capsule"; radius: number; length: number }
  | { type: "plane"; width: number; height: number }
  | { type: "extrude"; outlines: Outline3D[]; depth: number; bevel: number }
  | { type: "lathe"; profile: number[]; angle: number }
  | { type: "sweep"; path: number[]; radius: number; closed: boolean }
  | { type: "mesh"; positions: number[]; indices: number[] };
export interface GeneratedMaterial {
  id: string; name: string; color: string; metalness: number; roughness: number; opacity: number; emissive: string; emissiveIntensity: number;
  transmission: number; doubleSided: boolean; texture?: string;
}
/** A region of the picture sent, in thousandths of its width and height from its top left corner. */
export interface GeneratedTexture { id: string; name: string; crop: [number, number, number, number] }
export interface GeneratedPiece {
  id: string; name: string; parent: string | null; position: Vec3; rotation: Vec3; scale: Vec3; pivot: Vec3; material?: string; smooth?: boolean; shape?: GeneratedShape;
}
export interface Generation { format: typeof GENERATION_FORMAT; version: 1; name: string; materials: GeneratedMaterial[]; textures: GeneratedTexture[]; pieces: GeneratedPiece[] }

/** What the editor sends, and what the service answers. */
export interface Generation3dRequest { provider?: string; dataPolicy?: string; prompt: string; selectionPng: string }
export interface Generation3dResult { kind: "scene3d"; skill: number; generation: unknown; provider?: string; model?: string }

/** Why an answer cannot be used, with where the problem is. */
export class GenerationError extends Error {}

// ---- Reading ----------------------------------------------------------------------------------
type Fields = Record<string, unknown>;
const L = GENERATION_LIMITS;
const fail = (where: string, what: string): never => { throw new GenerationError(`${what} (${where})`); };
function object(value: unknown, where: string, required: readonly string[], optional: readonly string[]): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(where, "An object is expected");
  const fields = value as Fields;
  for (const key of Object.keys(fields)) if (!required.includes(key) && !optional.includes(key)) fail(`${where}.${key}`, "This field is not part of the format");
  for (const key of required) if (!Object.hasOwn(fields, key)) fail(`${where}.${key}`, "This field is missing");
  return fields;
}
function real(value: unknown, where: string, least: number = -L.reach, most: number = L.reach): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < least || value > most) fail(where, `A number from ${least} to ${most} is expected`);
  return value as number;
}
function count(value: unknown, where: string, most: number): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > most) fail(where, "A whole number is expected");
  return value as number;
}
function flag(value: unknown, where: string): boolean {
  if (typeof value !== "boolean") fail(where, "true or false is expected");
  return value as boolean;
}
const IDENT = /^[A-Za-z0-9_-]{1,40}$/, COLOR = /^#[0-9a-f]{6}$/i;
/** Text on one line: whitespace and control characters become one space between words, as the service does. */
export function plainText(value: string): string {
  const words: string[] = [];
  let word = "";
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (code < 0x20 || code === 0x7f || code === 0x85 || /\s/u.test(char)) { if (word) words.push(word); word = ""; } else word += char;
  }
  if (word) words.push(word);
  return words.join(" ");
}
function ident(value: unknown, where: string): string {
  if (typeof value !== "string" || !IDENT.test(value)) fail(where, "An id of letters, digits, - or _ is expected");
  return value as string;
}
function name(value: unknown, where: string): string {
  const text = typeof value === "string" ? plainText(value) : "";
  if (!text || text.length > L.name) fail(where, `A name of 1 to ${L.name} characters is expected`);
  return text;
}
function color(value: unknown, where: string): string {
  if (typeof value !== "string" || !COLOR.test(value)) fail(where, "A colour as #rrggbb is expected");
  return value as string;
}
function list(value: unknown, where: string, least: number, most: number): unknown[] {
  if (!Array.isArray(value) || value.length < least || value.length > most) fail(where, `A list of ${least} to ${most} items is expected`);
  return value as unknown[];
}
/**
 * Points come as one flat list of numbers; a list of whole points, such as [[x, y], [x, y]], is
 * read as the same flat list, since models often answer that way. Mixed lists are refused.
 */
function flat(value: unknown, where: string, width: number): unknown {
  if (!Array.isArray(value) || !value.length || !value.every(Array.isArray)) return value;
  value.forEach((item: unknown[], index) => { if (item.length !== width) fail(`${where}.${index}`, `A point has ${width} numbers`); });
  return (value as unknown[][]).flat();
}
function points(value: unknown, where: string, width: number, least: number, most: number): number[] {
  const values = list(flat(value, where, width), where, least * width, most * width);
  if (values.length % width) fail(where, "The numbers do not form whole points");
  return values.map((item, index) => real(item, `${where}.${index}`));
}
const vec3 = (value: unknown, where: string, least: number = -L.reach, most: number = L.reach): Vec3 => list(value, where, 3, 3).map((item, index) => real(item, `${where}.${index}`, least, most)) as Vec3;
const size = (value: unknown, where: string) => real(value, where, L.least, L.reach);
const extent = (value: unknown, where: string) => real(value, where, 0, L.reach);
const unit = (value: unknown, where: string) => real(value, where, 0, 1);
const or = <T>(fields: Fields, key: string, read: (value: unknown, where: string) => T, fallback: T, where: string): T => (Object.hasOwn(fields, key) ? read(fields[key], `${where}.${key}`) : fallback);

function shapeOf(value: unknown, where: string): GeneratedShape {
  const type = (value as Fields | null)?.["type"];
  const shape = (required: readonly string[], optional: readonly string[] = []) => object(value, where, ["type", ...required], optional);
  switch (type) {
    case "box": { const s = shape(["size"]); return { type, size: vec3(s.size, `${where}.size`, L.least, L.reach) }; }
    case "sphere": { const s = shape(["radius"]); return { type, radius: size(s.radius, `${where}.radius`) }; }
    case "cylinder": {
      const s = shape(["top", "bottom", "height"]), top = extent(s.top, `${where}.top`), bottom = extent(s.bottom, `${where}.bottom`);
      if (top < L.least && bottom < L.least) fail(where, "A cylinder needs a radius");
      return { type, top, bottom, height: size(s.height, `${where}.height`) };
    }
    case "torus": { const s = shape(["radius", "tube"]); return { type, radius: size(s.radius, `${where}.radius`), tube: size(s.tube, `${where}.tube`) }; }
    case "capsule": { const s = shape(["radius", "length"]); return { type, radius: size(s.radius, `${where}.radius`), length: extent(s.length, `${where}.length`) }; }
    case "plane": { const s = shape(["width", "height"]); return { type, width: size(s.width, `${where}.width`), height: size(s.height, `${where}.height`) }; }
    case "extrude": {
      const s = shape(["outlines", "depth"], ["bevel"]);
      const outlines = list(s.outlines, `${where}.outlines`, 1, L.outlines).map((item, index) => {
        const at = `${where}.outlines.${index}`, outline = object(item, at, ["points"], ["holes"]);
        return { points: points(outline.points, `${at}.points`, 2, 3, L.outlinePoints),
          holes: or(outline, "holes", (holes, place) => list(holes, place, 0, L.holes).map((hole, number) => points(hole, `${place}.${number}`, 2, 3, L.outlinePoints)), [], at) };
      });
      return { type, outlines, depth: size(s.depth, `${where}.depth`), bevel: or(s, "bevel", extent, 0, where) };
    }
    case "lathe": {
      const s = shape(["profile"], ["angle"]), profile = points(s.profile, `${where}.profile`, 2, 2, L.outlinePoints);
      if (profile.some((value, index) => index % 2 === 0 && value < 0)) fail(`${where}.profile`, "A lathe radius cannot be negative");
      return { type, profile, angle: or(s, "angle", (value, at) => real(value, at, 1, 360), 360, where) };
    }
    case "sweep": {
      const s = shape(["path", "radius"], ["closed"]);
      return { type, path: points(s.path, `${where}.path`, 3, 2, L.pathPoints), radius: size(s.radius, `${where}.radius`), closed: or(s, "closed", flag, false, where) };
    }
    case "mesh": {
      const s = shape(["positions", "indices"]), positions = points(s.positions, `${where}.positions`, 3, 3, L.meshCorners), corners = positions.length / 3;
      const indices = list(flat(s.indices, `${where}.indices`, 3), `${where}.indices`, 3, 3 * L.meshTriangles).map((item, index) => count(item, `${where}.indices.${index}`, corners - 1));
      if (indices.length % 3) fail(`${where}.indices`, "A mesh must have whole triangles");
      return { type, positions, indices };
    }
    default: return fail(`${where}.type`, "This shape is not part of the format");
  }
}
/** How many points a shape carries, which bounds the work of building it. */
function shapePoints(shape: GeneratedShape | undefined): number {
  switch (shape?.type) {
    case "extrude": return shape.outlines.reduce((sum, outline) => sum + outline.points.length / 2 + outline.holes.reduce((holes, hole) => holes + hole.length / 2, 0), 0);
    case "lathe": return shape.profile.length / 2;
    case "sweep": return shape.path.length / 3;
    case "mesh": return shape.positions.length / 3 + shape.indices.length / 3;
    default: return 0;
  }
}
function unique(items: readonly { id: string }[], where: string): Set<string> {
  const ids = new Set(items.map((item) => item.id));
  if (ids.size !== items.length) fail(where, "Two items have the same id");
  return ids;
}

/** Reads an answer strictly: known fields, bounded numbers, plain names, and links that lead somewhere without going round. */
export function parseGeneration(value: unknown): Generation {
  const top = object(value, "root", ["format", "version", "name", "pieces"], ["materials", "textures"]);
  if (top.format !== GENERATION_FORMAT) fail("root.format", "This is not a generation of XDS");
  if (top.version !== GENERATION_SKILL) fail("root.version", "This version of the format is not known");
  const textures = or(top, "textures", (items, where) => list(items, where, 0, L.textures), [], "root").map((item, index): GeneratedTexture => {
    const where = `textures.${index}`, texture = object(item, where, ["id", "name", "crop"], []);
    const [x, y, width, height] = list(texture.crop, `${where}.crop`, 4, 4).map((part, at) => real(part, `${where}.crop.${at}`, 0, 1000));
    if (width < 1 || height < 1 || x + width > 1000 || y + height > 1000) fail(`${where}.crop`, "A crop box must lie inside the picture");
    return { id: ident(texture.id, `${where}.id`), name: name(texture.name, `${where}.name`), crop: [x, y, width, height] };
  });
  const materials = or(top, "materials", (items, where) => list(items, where, 0, L.materials), [], "root").map((item, index): GeneratedMaterial => {
    const where = `materials.${index}`, m = object(item, where, ["id", "name", "color"], ["metalness", "roughness", "opacity", "emissive", "emissiveIntensity", "transmission", "doubleSided", "texture"]);
    return {
      id: ident(m.id, `${where}.id`), name: name(m.name, `${where}.name`), color: color(m.color, `${where}.color`), metalness: or(m, "metalness", unit, 0, where), roughness: or(m, "roughness", unit, 0.5, where),
      opacity: or(m, "opacity", unit, 1, where), emissive: or(m, "emissive", color, "#000000", where), emissiveIntensity: or(m, "emissiveIntensity", (v, at) => real(v, at, 0, 10), 1, where),
      transmission: or(m, "transmission", unit, 0, where), doubleSided: or(m, "doubleSided", flag, false, where), ...(Object.hasOwn(m, "texture") ? { texture: ident(m.texture, `${where}.texture`) } : {}),
    };
  });
  const pieces = list(top.pieces, "pieces", 1, L.pieces).map((item, index): GeneratedPiece => {
    const where = `pieces.${index}`, p = object(item, where, ["id", "name"], ["parent", "position", "rotation", "scale", "pivot", "material", "smooth", "shape"]);
    const parent = Object.hasOwn(p, "parent") && p.parent !== null ? ident(p.parent, `${where}.parent`) : null;
    return {
      id: ident(p.id, `${where}.id`), name: name(p.name, `${where}.name`), parent, position: or(p, "position", vec3, [0, 0, 0], where),
      rotation: or(p, "rotation", (v, at) => vec3(v, at, -360, 360), [0, 0, 0], where), scale: or(p, "scale", (v, at) => vec3(v, at, L.least, L.reach), [1, 1, 1], where),
      pivot: or(p, "pivot", vec3, [0, 0, 0], where), ...(Object.hasOwn(p, "material") ? { material: ident(p.material, `${where}.material`) } : {}),
      ...(Object.hasOwn(p, "smooth") ? { smooth: flag(p.smooth, `${where}.smooth`) } : {}), ...(Object.hasOwn(p, "shape") ? { shape: shapeOf(p.shape, `${where}.shape`) } : {}),
    };
  });
  const textureIds = unique(textures, "textures"), materialIds = unique(materials, "materials"), pieceIds = unique(pieces, "pieces");
  materials.forEach((item, index) => { if (item.texture !== undefined && !textureIds.has(item.texture)) fail(`materials.${index}.texture`, "This texture does not exist"); });
  const parents = new Map(pieces.map((piece) => [piece.id, piece.parent]));
  pieces.forEach((piece, index) => {
    if (piece.material !== undefined && !materialIds.has(piece.material)) fail(`pieces.${index}.material`, "This material does not exist");
    if (piece.parent !== null && !pieceIds.has(piece.parent)) fail(`pieces.${index}.parent`, "This piece does not exist");
  });
  pieces.forEach((piece, index) => {
    let depth = 0;
    for (let at = piece.parent; at !== null; at = parents.get(at) ?? null) {
      depth++;
      if (at === piece.id || depth > L.depth) fail(`pieces.${index}.parent`, "The links go round in a circle or are too deep");
    }
  });
  if (pieces.reduce((sum, piece) => sum + shapePoints(piece.shape), 0) > L.totalPoints) fail("pieces", "The shapes have too many points together");
  return { format: GENERATION_FORMAT, version: 1, name: name(top.name, "root.name"), materials, textures, pieces };
}

// ---- Building ---------------------------------------------------------------------------------
/** The pixel boxes of the textures, in a picture of the given size: the editor cuts them from what it sent. */
export function textureCrops(generation: Generation, width: number, height: number): { id: string; box: Box }[] {
  return generation.textures.map(({ id, crop: [x, y, w, h] }) => {
    const left = Math.min(width - 1, Math.floor((x / 1000) * width)), top = Math.min(height - 1, Math.floor((y / 1000) * height));
    const right = Math.max(left + 1, Math.min(width, Math.ceil(((x + w) / 1000) * width))), bottom = Math.max(top + 1, Math.min(height, Math.ceil(((y + h) / 1000) * height)));
    return { id, box: { x: left, y: top, width: right - left, height: bottom - top } };
  });
}

const TEXTURE_SOURCE = /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i;
function sceneShape(shape: GeneratedShape, mesh: () => string): Shape3D {
  switch (shape.type) {
    case "box": return { type: "box", size: shape.size, segments: [1, 1, 1] };
    case "sphere": return { type: "sphere", radius: shape.radius, segments: 48, rings: 24 };
    case "cylinder": return { type: "cylinder", top: shape.top, bottom: shape.bottom, height: shape.height, segments: 48, open: false };
    case "torus": return { type: "torus", radius: shape.radius, tube: shape.tube, segments: 64, sides: 24 };
    case "capsule": return { type: "capsule", radius: shape.radius, length: shape.length, segments: 32 };
    case "plane": return { type: "plane", width: shape.width, height: shape.height, segments: 1 };
    case "extrude": return { type: "extrude", outlines: shape.outlines, depth: shape.depth, bevel: shape.bevel, bevelSegments: shape.bevel > 0 ? 3 : 0 };
    case "lathe": return { type: "lathe", profile: shape.profile, segments: 64, angle: shape.angle };
    case "sweep": return { type: "sweep", path: shape.path, radius: shape.radius, section: [], segments: Math.min(1000, (shape.path.length / 3) * 8), sides: 16, closed: shape.closed };
    case "mesh": return { type: "mesh", mesh: mesh() };
  }
}

/**
 * Adds a generation to a scene as one new group named after the selection, with fresh ids and
 * free names, ready to be one step of History. A texture is used only when its picture, cut by the
 * editor from the pixels it sent, is given; otherwise its material keeps its plain colour.
 */
export function mergeGeneration(scene: Scene3D, generation: Generation, options: { name: string; makeId: () => string; textures?: Readonly<Record<string, string>> }): { scene: Scene3D; root: string } {
  const { makeId } = options, cut = options.textures ?? {};
  const textures: Texture3D[] = [], textureIds = new Map<string, string>();
  for (const texture of generation.textures) {
    const source = cut[texture.id];
    if (!source || !TEXTURE_SOURCE.test(source)) continue;
    const id = makeId();
    textureIds.set(texture.id, id);
    textures.push({ id, name: freeName([...scene.textures, ...textures], texture.name), source });
  }
  const materials: Material3D[] = [], materialIds = new Map<string, string>();
  for (const item of generation.materials) {
    const id = makeId(), map = item.texture !== undefined ? textureIds.get(item.texture) : undefined;
    materialIds.set(item.id, id);
    materials.push(newMaterial(id, freeName([...scene.materials, ...materials], item.name), {
      color: item.color.toLowerCase(), metalness: item.metalness, roughness: item.roughness, opacity: item.opacity, emissive: item.emissive.toLowerCase(),
      emissiveIntensity: item.emissiveIntensity, transmission: item.transmission, doubleSided: item.doubleSided, maps: map ? { color: map } : {},
    }));
  }
  const used = new Set(materials.flatMap((material) => Object.values(material.maps)));
  const pieceIds = new Map(generation.pieces.map((piece) => [piece.id, makeId()]));
  const root = newNode(makeId(), freeName(scene.nodes, plainText(options.name).slice(0, 150) || generation.name));
  const nodes: Node3D[] = [root], meshes: Mesh3D[] = [];
  for (const piece of generation.pieces) {
    const shape = piece.shape && sceneShape(piece.shape, () => {
      const mesh = piece.shape as Extract<GeneratedShape, { type: "mesh" }>, id = makeId();
      meshes.push({ id, positions: packNumbers(mesh.positions), indices: packNumbers(mesh.indices, "index") });
      return id;
    });
    nodes.push(newNode(pieceIds.get(piece.id)!, freeName([...scene.nodes, ...nodes], piece.name), {
      parent: piece.parent === null ? root.id : pieceIds.get(piece.parent)!, position: piece.position, rotation: quatFromDegrees(piece.rotation), scale: piece.scale, pivot: piece.pivot,
      ...(shape ? { shape } : {}), ...(piece.material !== undefined ? { material: materialIds.get(piece.material)! } : {}), ...(piece.smooth !== undefined ? { smooth: piece.smooth } : {}),
    }));
  }
  const next: Scene3D = {
    ...scene, nodes: [...scene.nodes, ...sortNodes(nodes)], materials: [...scene.materials, ...materials], meshes: [...scene.meshes, ...meshes],
    textures: [...scene.textures, ...textures.filter((texture) => used.has(texture.id))],
  };
  if (!validScene(next)) throw new GenerationError("The 3D object does not fit in the scene");
  return { scene: next, root: root.id };
}

/** A new scene holding only the generation. */
export const generatedScene = (generation: Generation, options: { name: string; makeId: () => string; textures?: Readonly<Record<string, string>> }) => mergeGeneration(emptyScene(), generation, options);
