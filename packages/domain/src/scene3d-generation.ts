import { emptyScene, freeName, Material3D, Mesh3D, newMaterial, newNode, Node3D, Outline3D, Scene3D, Shape3D, sortNodes, Texture3D, validFeatures, validScene, Vec3 } from "./scene3d";
import { localMatrix, packNumbers, quatFromDegrees } from "./space3d";
import type { BodyShape, EdgeQuery, Feature3D, Operation, SketchPlane } from "./part3d";
import type { Box } from "./rasterize";
import type { Band } from "./band3d";
import { type Grain, GRAINS } from "./grain3d";
import type { Lettering3D } from "./lettering3d";
import { posed, type SculptJoint } from "./pose3d";
import { rgbOf, type Sculpt, type SculptForm } from "./sculpt3d";
import { corneaMesh, type Eye3D } from "./eye3d";
import { type SideName, isView, toScreen } from "./project3d";
import { litBack } from "./light3d";
import { fitGraph } from "./material-graph";
import { READY_MATERIALS } from "./material-library";

/**
 * Generate 3D object from selection (SC-0174): the format a model answers in, as the versioned
 * skill services/api/src/skills/scene3d-from-drawing.v8.md describes it, and how an answer
 * becomes pieces of a scene. The service checks the same rules (services/api/src/scene_generation.py);
 * the editor checks them again, since an answer is untrusted data: it is read as JSON only,
 * nothing in it is run or fetched, and words inside it are only names.
 */
export const GENERATION_FORMAT = "xds-scene3d-generation";
/** The version of the format the skill asks for; answers in earlier versions are still read. */
export const GENERATION_SKILL = 4;
export const GENERATION_LIMITS = {
  pieces: 200, materials: 64, textures: 16, depth: 16, outlines: 16, holes: 16, outlinePoints: 500, pathPoints: 500, parts: 24, features: 40, sections: 20, picked: 200,
  sculpts: 40, forms: 160, limbPoints: 40, joints: 24, paint: 60, sides: 10, marks: 60, lights: 4, eyeLights: 6, strokes: 200, strokePoints: 40, letters: 60, letterings: 40, meshCorners: 5000, meshTriangles: 10000, totalPoints: 50000, name: 80, reach: 1000, least: 0.0001,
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
  | { type: "mesh"; positions: number[]; indices: number[] }
  /** A parametric part (format version 2): features the solid kernel builds, in the coordinates of the piece. */
  | { type: "part"; features: Feature3D[] }
  /** An organic body (format version 3, SC-0197): forms that melt into one skin. */
  | ({ type: "sculpt" } & Sculpt)
  /** A flat strap that lies on what it goes round (format version 4, SC-0198). */
  | ({ type: "band" } & Band)
  /** An eye of one piece (format version 4, SC-0198): iris, pupil and lights are painted on it. */
  | ({ type: "eye" } & Eye3D);
export interface GeneratedMaterial {
  id: string; name: string; color: string; metalness: number; roughness: number; opacity: number; emissive: string; emissiveIntensity: number;
  transmission: number; doubleSided: boolean; texture?: string;
  /** Its colour is laid on from the pictures of the sides, and how deep the marks of those pictures look. */
  projected?: boolean; relief?: number; /** Its fine surface (format version 4, SC-0198). */ grain?: Grain;
  /** A material of the collection of the editor, by its id (SC-0195). */
  ready?: string;
}
/** The pictures a request carries: the selection, the whole object from its sides, and a part of it from close. */
/** The picture given, and the drawings made from it: a sheet of all sides, its finest part, or one side each. */
export type GeneratedPicture = "selection" | "views" | "close" | "side" | "back" | "top" | "front";
/** Where one of the pictures sent shows the object straight from a side: a box in thousandths of that picture. */
export interface GeneratedSide { side: SideName; picture: GeneratedPicture; crop: [number, number, number, number]; mirrored: boolean; /** Of a view: from where the picture was taken, in degrees to the right of the front and up. */ turn?: [number, number]; /** Of a view: how wide its camera saw the whole object, in degrees; without it, from very far. */ lens?: number }
/** A region of the picture sent, in thousandths of its width and height from its top left corner. */
export interface GeneratedTexture { id: string; name: string; crop: [number, number, number, number] }
export interface GeneratedPiece {
  id: string; name: string; parent: string | null; position: Vec3; rotation: Vec3; scale: Vec3; pivot: Vec3; material?: string; smooth?: boolean; shape?: GeneratedShape;
  /** The sculpted body it lies on, and how deep below its skin: the editor finds the exact place. */
  seat?: { on: string; sink: number };
  /** Where its middle is seen in the picture of a side, in thousandths of that picture; of a strap, the points along its visible run. */
  seen?: { side: SideName; picture: GeneratedPicture; at: number[]; /** Of an eye: where the middle of its pupil is seen, which says where it looks. */ pupil?: [number, number]; /** Of an eye: the edge of its lids, all around what is seen of the ball. */ opening?: number[] };
}
export interface Generation { format: typeof GENERATION_FORMAT; version: 1 | 2 | 3 | 4; name: string; materials: GeneratedMaterial[]; textures: GeneratedTexture[]; pieces: GeneratedPiece[]; sides: GeneratedSide[];
  /** Words to be made as letters: until then their outlines are a plain bar. */
  letterings: Lettering3D[];
  /** Folds, hollows and swellings traced on a picture, in thousandths of it (format version 4, SC-0198). */
  strokes: GeneratedStroke[]; marks: GeneratedMark[]; lights: GeneratedLight[]; /** How much of the small forms of the layer of normals is laid on the bodies, from 0 to 1. */ relief: number }
/** A light of the picture: from where it comes, in degrees to the right of the front of the object and up, how strong it is beside the others, and how soft its shadows are. */
export interface GeneratedLight { from: [number, number]; color: string; strength: number; softness: number }
/** A point that can be told in the pictures, such as the tip of an ear, and where it is on the object as described. */
export interface GeneratedMark { at: Vec3; seen: { side: SideName; picture: GeneratedPicture; at: [number, number] }[] }
export interface GeneratedStroke { side: SideName; picture: GeneratedPicture; path: number[]; width: number; depth: number }

/** The sides the model draws for itself; the others are drawn to match the first (SC-0200). */
export type DrawnSide = "side" | "back" | "top" | "front";
/** What is drawn over the picture itself, pixel by pixel, as renderers store it: how each place faces, and how near it is. */
export type DrawnLayer = "normals" | "depth";
/** What the editor sends, and what the service answers. */
export interface Generation3dRequest { provider?: string; dataPolicy?: string; prompt: string; selectionPng: string;
  /** Studying the picture, drawing the sides of the object and its finest part, building it, or correcting what was built (SC-0197, SC-0198). */
  stage?: "study" | "views" | "close" | "part" | "build" | "review"; quality?: "fast" | "balanced" | "best"; study?: Generation3dStudy; detailsPng?: string; /** The side to draw, in a picture of its own. */ draw?: DrawnSide | DrawnLayer; normalsPng?: string; depthPng?: string; sidePng?: string; backPng?: string; topPng?: string; frontPng?: string; closePng?: string; /** The part of the study to draw because it is not clear, and those already drawn. */ part?: number; partsPng?: { part: number; png: string }[]; focus?: GenerationFocus[]; renderPng?: string; renderClosePng?: string; previous?: string }
/** What the model wrote about the picture before building: what it is, its style, how each part is, and which part needs a closer drawing. */
export interface Generation3dStudy { subject: string; style: string; notes: string; close: string; /** Regions of the picture worth seeing larger, in thousandths of it. */ parts?: { name: string; crop: number[]; /** How well its form is understood, in per cent, what is not clear, and from where it should be seen. */ sure?: number; doubt?: string; angles?: string[] }[] }
/** What a correction looks at: the whole, its main part, its ends, or what it wears and carries. */
export type GenerationFocus = "whole" | "main" | "ends" | "fittings";
export interface Generation3dStudied { kind: "study"; study: Generation3dStudy; provider?: string; model?: string }
export interface Generation3dViews { kind: "views" | "close" | "part"; image: string; provider?: string; model?: string }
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

// ---- Parts (format version 2) -------------------------------------------------------------------
/** The named planes of a part, as a CAD program names them: x of the sketch, then its y = normal x x. */
const PLANES: Readonly<Record<string, SketchPlane>> = {
  front: { origin: [0, 0, 0], normal: [0, 0, 1], xAxis: [1, 0, 0] },
  top: { origin: [0, 0, 0], normal: [0, 1, 0], xAxis: [1, 0, 0] },
  right: { origin: [0, 0, 0], normal: [1, 0, 0], xAxis: [0, 0, -1] },
};
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function direction(value: unknown, where: string): Vec3 {
  const v = vec3(value, where), length = Math.hypot(...v);
  if (length < 1e-6) fail(where, "A direction cannot be zero");
  return v.map((part) => part / length) as Vec3;
}
/**
 * A sketch plane: front, top or right through the origin, or an origin and a normal, with an x
 * axis that is made square to the normal; without one, x follows the X axis, or -Z on a plane
 * facing along X. A sketch on a face is a plane through a point of that face, facing out of it.
 */
function planeOf(value: unknown, where: string): SketchPlane {
  if (typeof value === "string") return PLANES[value] ?? fail(where, "A plane is front, top, right or an origin and a normal");
  const p = object(value, where, ["origin", "normal"], ["xAxis"]), origin = vec3(p.origin, `${where}.origin`), normal = direction(p.normal, `${where}.normal`);
  const given: Vec3 = Object.hasOwn(p, "xAxis") ? vec3(p.xAxis, `${where}.xAxis`) : Math.abs(normal[0]) > 0.9 ? [0, 0, -Math.sign(normal[0])] : [1, 0, 0];
  const along = dot(given, normal), square: Vec3 = [given[0] - along * normal[0], given[1] - along * normal[1], given[2] - along * normal[2]], length = Math.hypot(...square);
  if (length < 1e-6) fail(`${where}.xAxis`, "The x axis of a plane cannot lie along its normal");
  return { origin, normal, xAxis: square.map((part) => part / length) as Vec3 };
}
/** The words of the answer being read; reading is one step, so there is only one at a time. */
let words: { version: number; found: Lettering3D[] } = { version: 1, found: [] };
function letteringOf(value: unknown, where: string): Outline3D[] {
  if (words.version < 4) fail(where, "Lettering is part of version 4 of the format");
  const s = object(value, where, ["text", "height"], ["width", "font", "bold", "italic"]), text = typeof s.text === "string" ? plainText(s.text) : "", height = size(s.height, `${where}.height`);
  if (!text || [...text].length > L.letters) fail(`${where}.text`, `A text of 1 to ${L.letters} characters is expected`);
  if (words.found.length >= L.letterings) fail(where, "There are too many texts");
  const into: Outline3D[] = [{ points: [-height, -height / 2, height, -height / 2, height, height / 2, -height, height / 2], holes: [] }];
  words.found.push({ text, height, ...(Object.hasOwn(s, "width") ? { width: size(s.width, `${where}.width`) } : {}), font: or(s, "font", (v, at) => choice(v, at, ["sans", "serif", "mono"] as const), "sans" as const, where), bold: or(s, "bold", flag, true, where), italic: or(s, "italic", flag, false, where), into });
  return into;
}
function outlinesOf(value: unknown, where: string): Outline3D[] {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) return letteringOf(value, where);
  return list(value, where, 1, L.outlines).map((item, index) => {
    const at = `${where}.${index}`, outline = object(item, at, ["points"], ["holes"]);
    return { points: points(outline.points, `${at}.points`, 2, 3, L.outlinePoints),
      holes: or(outline, "holes", (holes, place) => list(holes, place, 0, L.holes).map((hole, number) => points(hole, `${place}.${number}`, 2, 3, L.outlinePoints)), [], at) };
  });
}
function choice<T extends string>(value: unknown, where: string, options: readonly T[]): T {
  if (!options.includes(value as T)) fail(where, `One of ${options.join(", ")} is expected`);
  return value as T;
}
const OPERATIONS = ["new", "add", "remove", "intersect"] as const;
const TITLES: Readonly<Record<string, string>> = {
  extrude: "Extrude", revolve: "Revolve", fillet: "Fillet", chamfer: "Chamfer", shell: "Shell", body: "Body", mirror: "Mirror", pattern: "Pattern", thread: "Thread", loft: "Loft",
};
function edgesOf(value: unknown, where: string, earlier: ReadonlySet<string>): EdgeQuery {
  const kind = (value as Fields | null)?.["kind"];
  if (kind === "all") { object(value, where, ["kind"], []); return { kind }; }
  if (kind === "feature") {
    const e = object(value, where, ["kind", "feature"], []), feature = ident(e.feature, `${where}.feature`);
    if (!earlier.has(feature)) fail(`${where}.feature`, "This feature does not come before");
    return { kind, feature };
  }
  if (kind === "picked") { const e = object(value, where, ["kind", "points"], []); return { kind, points: points(e.points, `${where}.points`, 3, 1, L.picked) }; }
  return fail(`${where}.kind`, "Edges are all, those of a feature, or picked by points");
}
function bodyOf(value: unknown, where: string): BodyShape {
  const type = (value as Fields | null)?.["type"], s = (required: readonly string[]) => object(value, where, ["type", ...required], []);
  switch (type) {
    case "box": return { type, size: vec3(s(["size"]).size, `${where}.size`, L.least, L.reach) };
    case "sphere": return { type, radius: size(s(["radius"]).radius, `${where}.radius`) };
    case "cylinder": { const b = s(["radius", "height"]); return { type, radius: size(b.radius, `${where}.radius`), height: size(b.height, `${where}.height`) }; }
    case "cone": {
      const b = s(["bottom", "top", "height"]), bottom = extent(b.bottom, `${where}.bottom`), top = extent(b.top, `${where}.top`);
      if (bottom < L.least && top < L.least) fail(where, "A cone needs a radius at one end at least");
      return { type, bottom, top, height: size(b.height, `${where}.height`) };
    }
    case "torus": { const b = s(["radius", "tube"]); return { type, radius: size(b.radius, `${where}.radius`), tube: size(b.tube, `${where}.tube`) }; }
    default: return fail(`${where}.type`, "A body is a box, sphere, cylinder, cone or torus");
  }
}
function featureOf(value: unknown, where: string, index: number, earlier: ReadonlySet<string>): Feature3D {
  const type = (value as Fields | null)?.["type"];
  if (typeof type !== "string" || !Object.hasOwn(TITLES, type)) return fail(`${where}.type`, "This feature is not part of the format");
  const f = (required: readonly string[], optional: readonly string[] = []) => object(value, where, ["id", "type", ...required], ["name", ...optional]);
  const base = (s: Fields) => ({ id: ident(s.id, `${where}.id`), name: or(s, "name", name, `${TITLES[type]} ${index + 1}`, where), suppressed: false });
  const operation = (s: Fields): Operation => or(s, "operation", (v, at) => choice(v, at, OPERATIONS), index === 0 ? "new" : "add", where);
  switch (type) {
    case "extrude": {
      const s = f(["plane", "outlines", "depth"], ["back", "symmetric", "draft", "operation"]);
      const step = { ...base(s), type, plane: planeOf(s.plane, `${where}.plane`), profile: outlinesOf(s.outlines, `${where}.outlines`), depth: size(s.depth, `${where}.depth`),
        back: or(s, "back", extent, 0, where), symmetric: or(s, "symmetric", flag, false, where), draft: or(s, "draft", (v, at) => real(v, at, -89, 89), 0, where), operation: operation(s) };
      // Engraved words go into the face they are on, whose normal points out of the body.
      return step.operation === "remove" && !step.back && !step.symmetric && words.found.some(({ into }) => into === step.profile) ? { ...step, depth: 0, back: step.depth } : step;
    }
    case "revolve": {
      const s = f(["plane", "outlines", "axis"], ["angle", "operation"]);
      return { ...base(s), type, plane: planeOf(s.plane, `${where}.plane`), profile: outlinesOf(s.outlines, `${where}.outlines`), axis: choice(s.axis, `${where}.axis`, ["x", "y"] as const),
        angle: or(s, "angle", (v, at) => real(v, at, 0.01, 360), 360, where), operation: operation(s) };
    }
    case "fillet": { const s = f(["edges", "radius"]); return { ...base(s), type, edges: edgesOf(s.edges, `${where}.edges`, earlier), radius: size(s.radius, `${where}.radius`) }; }
    case "chamfer": { const s = f(["edges", "distance"]); return { ...base(s), type, edges: edgesOf(s.edges, `${where}.edges`, earlier), distance: size(s.distance, `${where}.distance`) }; }
    case "shell": {
      const s = f(["faces", "thickness"]), thickness = real(s.thickness, `${where}.thickness`);
      if (Math.abs(thickness) < L.least) fail(`${where}.thickness`, "A shell needs a thickness");
      return { ...base(s), type, faces: { points: points(s.faces, `${where}.faces`, 3, 0, L.picked) }, thickness };
    }
    case "body": {
      const s = f(["shape"], ["position", "rotation", "operation"]);
      const position = or<Vec3>(s, "position", vec3, [0, 0, 0], where), rotation = or<Vec3>(s, "rotation", (v, at) => vec3(v, at, -360, 360), [0, 0, 0], where);
      return { ...base(s), type, shape: bodyOf(s.shape, `${where}.shape`), matrix: localMatrix({ position, rotation: quatFromDegrees(rotation), scale: [1, 1, 1] }).map((item) => (Math.abs(item) < 1e-12 ? 0 : item)), operation: operation(s) };
    }
    case "mirror": { const s = f(["plane"]); return { ...base(s), type, plane: planeOf(s.plane, `${where}.plane`) }; }
    case "pattern": {
      const s = f(["mode", "direction", "count", "step"], ["point"]);
      return { ...base(s), type, mode: choice(s.mode, `${where}.mode`, ["linear", "circular"] as const), direction: direction(s.direction, `${where}.direction`), point: or(s, "point", vec3, [0, 0, 0], where),
        count: count(s.count, `${where}.count`, 100) < 2 ? fail(`${where}.count`, "A pattern has 2 copies or more") : (s.count as number), step: real(s.step, `${where}.step`) };
    }
    case "thread": {
      const s = f(["point", "pitch", "length", "external"], ["depth", "turn"]);
      return { ...base(s), type, edges: { kind: "picked", points: vec3(s.point, `${where}.point`) }, pitch: size(s.pitch, `${where}.pitch`), length: size(s.length, `${where}.length`),
        ...(Object.hasOwn(s, "depth") ? { depth: size(s.depth, `${where}.depth`) } : {}), external: flag(s.external, `${where}.external`), turn: or(s, "turn", (v, at) => choice(v, at, ["right", "left"] as const), "right", where) };
    }
    default: {
      const s = f(["sections"], ["ruled", "operation"]);
      const sections = list(s.sections, `${where}.sections`, 2, L.sections).map((item, at) => {
        const place = `${where}.sections.${at}`, section = object(item, place, ["plane", "points"], []);
        return { plane: planeOf(section.plane, `${place}.plane`), points: points(section.points, `${place}.points`, 2, 3, L.outlinePoints) };
      });
      return { ...base(s), type: "loft", sections, ruled: or(s, "ruled", flag, false, where), operation: operation(s) };
    }
  }
}
function partOf(value: unknown, where: string): Extract<GeneratedShape, { type: "part" }> {
  const s = object(value, where, ["type", "features"], []), earlier = new Set<string>();
  const features = list(s.features, `${where}.features`, 1, L.features).map((item, index) => {
    const feature = featureOf(item, `${where}.features.${index}`, index, earlier);
    if (earlier.has(feature.id)) fail(`${where}.features.${index}.id`, "Two features of a part have the same id");
    earlier.add(feature.id);
    return feature;
  });
  if (!validFeatures(features)) fail(`${where}.features`, "The features of the part are not valid");
  return { type: "part", features };
}
/** How many points the features of a part carry. */
function featurePoints(feature: Feature3D): number {
  switch (feature.type) {
    case "extrude": case "revolve": return feature.profile.reduce((sum, outline) => sum + outline.points.length / 2 + outline.holes.reduce((holes, hole) => holes + hole.length / 2, 0), 0);
    case "loft": return feature.sections.reduce((sum, section) => sum + section.points.length / 2, 0);
    case "fillet": case "chamfer": return feature.edges.kind === "picked" ? feature.edges.points.length / 3 : 0;
    case "shell": return feature.faces.points.length / 3;
    default: return 1;
  }
}

function shapeOf(value: unknown, where: string, version: number): GeneratedShape {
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
      const outlines = outlinesOf(s.outlines, `${where}.outlines`);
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
    case "part":
      if (version < 2) fail(`${where}.type`, "Parts are part of version 2 of the format");
      return partOf(value, where);
    case "sculpt":
      if (version < 3) fail(`${where}.type`, "Sculpted bodies are part of version 3 of the format");
      return sculptOf(value, where, version);
    case "band": {
      if (version < 4) fail(`${where}.type`, "Straps are part of version 4 of the format");
      const s = shape(["path", "width", "thickness"], ["closed", "round"]);
      return { type, path: points(s.path, `${where}.path`, 3, 3, L.pathPoints), width: size(s.width, `${where}.width`), thickness: size(s.thickness, `${where}.thickness`), closed: or(s, "closed", flag, false, where), round: or(s, "round", unit, 0.6, where) };
    }
    case "eye":
      if (version < 4) fail(`${where}.type`, "Eyes are part of version 4 of the format");
      return eyeOf(value, where);
    default: return fail(`${where}.type`, "This shape is not part of the format");
  }
}
/** An eye: only its radius and the colour of its iris are needed. */
function grainOf(value: unknown, where: string): Grain {
  const s = object(value, where, ["kind", "size"], ["depth"]);
  return { kind: choice(s.kind, `${where}.kind`, GRAINS), size: size(s.size, `${where}.size`), depth: or(s, "depth", unit, 0.5, where) };
}
function eyeOf(value: unknown, where: string): Extract<GeneratedShape, { type: "eye" }> {
  const s = object(value, where, ["type", "radius", "iris"], ["white", "pupil", "lights", "gaze", "threads", "shade", "depth"]);
  const iris = object(s.iris, `${where}.iris`, ["color"], ["size", "inner", "ring"]), pupil = or<Fields>(s, "pupil", (v, at) => object(v, at, [], ["size", "color", "shape"]), {}, where), part = (v: unknown, at: string) => real(v, at, 0.05, 0.98), main = color(iris.color, `${where}.iris.color`);
  return {
    type: "eye", radius: size(s.radius, `${where}.radius`), white: or(s, "white", color, "#f4f1ec", where),
    iris: { size: or(iris, "size", part, 0.55, `${where}.iris`), color: main, inner: or(iris, "inner", color, main, `${where}.iris`), ring: or(iris, "ring", color, "#1a1210", `${where}.iris`) },
    pupil: { size: or(pupil, "size", part, 0.45, `${where}.pupil`), color: or(pupil, "color", color, "#050404", `${where}.pupil`), shape: or(pupil, "shape", (v, at) => choice(v, at, ["round", "slit", "bar"] as const), "round" as const, `${where}.pupil`) },
    lights: or(s, "lights", (items, at) => list(items, at, 0, L.eyeLights).map((item, index) => {
      const place = `${at}.${index}`, light = object(item, place, ["at", "size"], []), [x, y] = list(light.at, `${place}.at`, 2, 2).map((value, k) => real(value, `${place}.at.${k}`, -3, 3));
      return { at: [x, y] as [number, number], size: real(light.size, `${place}.size`, 0.01, 1) };
    }), [], where),
    gaze: or(s, "gaze", (v, at) => { const [x, y] = list(v, at, 2, 2).map((value, k) => real(value, `${at}.${k}`, -60, 60)); return [x, y] as [number, number]; }, [0, 0] as [number, number], where),
    threads: or(s, "threads", unit, 0.5, where), shade: or(s, "shade", unit, 0.4, where), depth: or(s, "depth", unit, 0.5, where),
  };
}
/** An organic body: every form and every tone of its skin. */
function sculptOf(value: unknown, where: string, version: number): Extract<GeneratedShape, { type: "sculpt" }> {
  const s = object(value, where, ["type", "color", "forms"], ["detail", "paint", ...(version < 4 ? [] : ["joints"])]), held = version < 4 ? [] : ["joint"];
  const none: Vec3 = [0, 0, 0], turn = (item: unknown, at: string) => vec3(item, at, -360, 360), sizes = (item: unknown, at: string) => vec3(item, at, L.least, L.reach);
  const joints = or(s, "joints", (items, at) => list(items, at, 0, L.joints), [], where).map((item, index): SculptJoint => {
    const at = `${where}.joints.${index}`, j = object(item, at, ["id", "at"], ["rotation", "on"]);
    return { id: ident(j.id, `${at}.id`), at: vec3(j.at, `${at}.at`), rotation: or(j, "rotation", turn, none, at), on: Object.hasOwn(j, "on") && j.on !== null ? ident(j.on, `${at}.on`) : null };
  });
  // A joint hangs from one named before it, so none goes round.
  joints.forEach(({ id, on }, index) => { if (joints.findIndex((other) => other.id === id) !== index || (on !== null && !joints.slice(0, index).some((other) => other.id === on))) fail(`${where}.joints.${index}`, "A joint needs its own name and hangs from an earlier one"); });
  const jointOf = (f: Fields, at: string) => { if (!Object.hasOwn(f, "joint")) return {}; const joint = ident(f.joint, `${at}.joint`); return joints.some(({ id }) => id === joint) ? { joint } : fail(`${at}.joint`, "This joint does not exist"); };
  const forms = list(s.forms, `${where}.forms`, 1, L.forms).map((item, index): SculptForm & { joint?: string } => {
    const at = `${where}.forms.${index}`, kind = choice((item as Fields | null)?.["kind"], `${at}.kind`, ["ball", "limb", "box"] as const), common = ["op", "blend", "mirror", "color", ...held];
    const f = object(item, at, kind === "ball" ? ["kind", "at", "radii"] : kind === "box" ? ["kind", "at", "size"] : ["kind", "path", "radii"], [...common, ...(kind === "limb" ? ["flat", "facing"] : kind === "box" ? ["rotation", "round"] : ["rotation"])]);
    const base = { op: or(f, "op", (v, place) => choice(v, place, ["add", "carve"] as const), "add" as const, at), blend: or(f, "blend", extent, 0, at), mirror: or(f, "mirror", flag, false, at), ...(Object.hasOwn(f, "color") ? { color: color(f.color, `${at}.color`) } : {}), ...jointOf(f, at) };
    if (kind === "ball") return { kind, at: vec3(f.at, `${at}.at`), radii: sizes(f.radii, `${at}.radii`), rotation: or(f, "rotation", turn, none, at), ...base };
    if (kind === "box") return { kind, at: vec3(f.at, `${at}.at`), size: sizes(f.size, `${at}.size`), round: or(f, "round", extent, 0, at), rotation: or(f, "rotation", turn, none, at), ...base };
    const path = points(f.path, `${at}.path`, 3, 2, L.limbPoints), radii = list(f.radii, `${at}.radii`, 2, L.limbPoints).map((radius, i) => size(radius, `${at}.radii.${i}`)), facing = or<Vec3>(f, "facing", vec3, [0, 0, 1], at);
    if (radii.length !== path.length / 3) fail(`${at}.radii`, "A limb needs one radius for each point of its path");
    if (Math.hypot(...facing) < 1e-6) fail(`${at}.facing`, "A direction cannot be zero");
    return { kind, path, radii, flat: or(f, "flat", (v, place) => real(v, place, 0.05, 1), 1, at), facing, ...base };
  });
  if (!forms.some((form) => form.op === "add")) fail(`${where}.forms`, "A body needs a form that adds");
  const paint = or(s, "paint", (items, at) => list(items, at, 0, L.paint).map((item, index) => {
    const place = `${at}.${index}`, p = object(item, place, ["at", "radii", "color"], ["rotation", "soft", "mirror", ...held]);
    return { at: vec3(p.at, `${place}.at`), radii: sizes(p.radii, `${place}.radii`), rotation: or(p, "rotation", turn, none, place), color: color(p.color, `${place}.color`), soft: or(p, "soft", extent, 0.02, place), mirror: or(p, "mirror", flag, false, place), ...jointOf(p, place) };
  }), [], where);
  return { type: "sculpt", color: color(s.color, `${where}.color`), detail: or(s, "detail", (v, at) => real(v, at, 24, 160), 100, where), ...posed(joints, forms, paint) };
}
/** How many points a shape carries, which bounds the work of building it. */
function shapePoints(shape: GeneratedShape | undefined): number {
  switch (shape?.type) {
    case "extrude": return shape.outlines.reduce((sum, outline) => sum + outline.points.length / 2 + outline.holes.reduce((holes, hole) => holes + hole.length / 2, 0), 0);
    case "lathe": return shape.profile.length / 2;
    case "sweep": case "band": return shape.path.length / 3;
    case "mesh": return shape.positions.length / 3 + shape.indices.length / 3;
    case "part": return shape.features.reduce((sum, feature) => sum + featurePoints(feature), 0);
    case "sculpt": return shape.forms.reduce((sum, form) => sum + (form.kind === "limb" ? form.radii.length : 1), shape.paint.length);
    default: return 0;
  }
}
function unique(items: readonly { id: string }[], where: string): Set<string> {
  const ids = new Set(items.map((item) => item.id));
  if (ids.size !== items.length) fail(where, "Two items have the same id");
  return ids;
}

function seatOf(value: unknown, where: string): { on: string; sink: number } {
  const seat = object(value, where, ["on"], ["sink"]);
  return { on: ident(seat.on, `${where}.on`), sink: or(seat, "sink", (v, at) => real(v, at, -L.reach, L.reach), 0, where) };
}
function seenOf(value: unknown, where: string, kind: unknown): NonNullable<GeneratedPiece["seen"]> {
  const strap = kind === "band", seen = object(value, where, ["side", "picture", "at"], kind === "eye" ? ["pupil", "opening"] : []), at = (strap ? points(seen.at, `${where}.at`, 2, 2, L.strokePoints) : list(seen.at, `${where}.at`, 2, 2)).map((part, k) => real(part, `${where}.at.${k}`, 0, 1000));
  return { side: choice(seen.side, `${where}.side`, VIEWS), picture: choice(seen.picture, `${where}.picture`, PICTURES), at, ...(Object.hasOwn(seen, "pupil") ? { pupil: list(seen.pupil, `${where}.pupil`, 2, 2).map((part, k) => real(part, `${where}.pupil.${k}`, 0, 1000)) as [number, number] } : {}), ...(Object.hasOwn(seen, "opening") ? { opening: points(seen.opening, `${where}.opening`, 2, 6, L.strokePoints).map((part, k) => real(part, `${where}.opening.${k}`, 0, 1000)) } : {}) };
}
const SIDES = ["front", "right", "back", "left", "top"] as const, VIEWS = [...SIDES, "view", "view2", "view3", "view4", "view5"] as const, PICTURES = ["selection", "views", "close", "side", "back", "top", "front"] as const;
/** The light of a new scene makes colours look brighter than they are, so colours taken from how a thing looks are toned down. */
const SCENE_LIGHT = 0.6;
function asSeen(hex: string): string {
  return `#${rgbOf(hex).map((part) => toScreen(part * SCENE_LIGHT).toString(16).padStart(2, "0")).join("")}`;
}
function cropBox(value: unknown, where: string): [number, number, number, number] {
  const [x, y, width, height] = list(value, where, 4, 4).map((part, at) => real(part, `${where}.${at}`, 0, 1000));
  if (width < 1 || height < 1 || x + width > 1000 || y + height > 1000) fail(where, "A crop box must lie inside the picture");
  return [x, y, width, height];
}
/** Reads an answer strictly: known fields, bounded numbers, plain names, and links that lead somewhere without going round. */
export function parseGeneration(value: unknown): Generation {
  const top = object(value, "root", ["format", "version", "name", "pieces"], ["materials", "textures", "sides", "strokes", "marks", "lights", "relief"]);
  if (top.format !== GENERATION_FORMAT) fail("root.format", "This is not a generation of XDS");
  if (![1, 2, 3, GENERATION_SKILL].includes(top.version as number)) fail("root.version", "This version of the format is not known");
  const version = top.version as 1 | 2 | 3 | 4;
  words = { version, found: [] };

  const textures = or(top, "textures", (items, where) => list(items, where, 0, L.textures), [], "root").map((item, index): GeneratedTexture => {
    const where = `textures.${index}`, texture = object(item, where, ["id", "name", "crop"], []);
    return { id: ident(texture.id, `${where}.id`), name: name(texture.name, `${where}.name`), crop: cropBox(texture.crop, `${where}.crop`) };
  });
  const materials = or(top, "materials", (items, where) => list(items, where, 0, L.materials), [], "root").map((item, index): GeneratedMaterial => {
    const where = `materials.${index}`, m = object(item, where, ["id", "name", "color"], ["metalness", "roughness", "opacity", "emissive", "emissiveIntensity", "transmission", "doubleSided", "texture", ...(version < 3 ? [] : ["projected", "relief", "ready"]), ...(version < 4 ? [] : ["grain"])]);
    return {
      id: ident(m.id, `${where}.id`), name: name(m.name, `${where}.name`), color: color(m.color, `${where}.color`), metalness: or(m, "metalness", unit, 0, where), roughness: or(m, "roughness", unit, 0.5, where),
      opacity: or(m, "opacity", unit, 1, where), emissive: or(m, "emissive", color, "#000000", where), emissiveIntensity: or(m, "emissiveIntensity", (v, at) => real(v, at, 0, 10), 1, where),
      transmission: or(m, "transmission", unit, 0, where), doubleSided: or(m, "doubleSided", flag, false, where), ...(Object.hasOwn(m, "texture") ? { texture: ident(m.texture, `${where}.texture`) } : {}),
      ...(Object.hasOwn(m, "projected") ? { projected: flag(m.projected, `${where}.projected`) } : {}), ...(Object.hasOwn(m, "relief") ? { relief: unit(m.relief, `${where}.relief`) } : {}), ...(Object.hasOwn(m, "ready") ? { ready: ident(m.ready, `${where}.ready`) } : {}), ...(Object.hasOwn(m, "grain") ? { grain: grainOf(m.grain, `${where}.grain`) } : {}),
    };
  });
  const pieces = list(top.pieces, "pieces", 1, L.pieces).map((item, index): GeneratedPiece => {
    const where = `pieces.${index}`, p = object(item, where, ["id", "name"], ["parent", "position", "rotation", "scale", "pivot", "material", "smooth", "shape", ...(version < 3 ? [] : ["seat"]), ...(version < 4 ? [] : ["seen"])]);
    const parent = Object.hasOwn(p, "parent") && p.parent !== null ? ident(p.parent, `${where}.parent`) : null;
    return {
      id: ident(p.id, `${where}.id`), name: name(p.name, `${where}.name`), parent, position: or(p, "position", vec3, [0, 0, 0], where),
      rotation: or(p, "rotation", (v, at) => vec3(v, at, -360, 360), [0, 0, 0], where), scale: or(p, "scale", (v, at) => vec3(v, at, L.least, L.reach), [1, 1, 1], where),
      pivot: or(p, "pivot", vec3, [0, 0, 0], where), ...(Object.hasOwn(p, "material") ? { material: ident(p.material, `${where}.material`) } : {}),
      ...(Object.hasOwn(p, "smooth") ? { smooth: flag(p.smooth, `${where}.smooth`) } : {}), ...(Object.hasOwn(p, "shape") ? { shape: shapeOf(p.shape, `${where}.shape`, version) } : {}),
      ...(Object.hasOwn(p, "seat") ? { seat: seatOf(p.seat, `${where}.seat`) } : {}), ...(Object.hasOwn(p, "seen") ? { seen: seenOf(p.seen, `${where}.seen`, (p.shape as { type?: unknown } | undefined)?.type) } : {}),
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
    if (piece.seat && (piece.seat.on === piece.id || pieces.find((other) => other.id === piece.seat!.on)?.shape?.type !== "sculpt")) fail(`pieces.${index}.seat`, "A piece can only lie on a sculpted body");
    let depth = 0;
    for (let at = piece.parent; at !== null; at = parents.get(at) ?? null) {
      depth++;
      if (at === piece.id || depth > L.depth) fail(`pieces.${index}.parent`, "The links go round in a circle or are too deep");
    }
  });
  if (pieces.reduce((sum, piece) => sum + shapePoints(piece.shape), 0) > L.totalPoints) fail("pieces", "The shapes have too many points together");
  if (pieces.filter((piece) => piece.shape?.type === "part").length > L.parts) fail("pieces", `At most ${L.parts} pieces can be parts`);
  if (pieces.filter((piece) => piece.shape?.type === "sculpt").length > L.sculpts) fail("pieces", `At most ${L.sculpts} pieces can be sculpted bodies`);
  const sides = or(top, "sides", (items, where) => list(items, where, 0, L.sides), [], "root").map((item, index): GeneratedSide => {
    const where = `sides.${index}`, s = object(item, where, ["side", "picture", "crop"], ["mirrored", "turn", "lens"]), side = choice(s.side, `${where}.side`, version < 4 ? SIDES : VIEWS);
    if (isView(side) !== Object.hasOwn(s, "turn")) fail(`${where}.turn`, "A view says from where it is seen, and a straight side does not");
    const turn = isView(side) ? { turn: list(s.turn, `${where}.turn`, 2, 2).map((part, k) => real(part, `${where}.turn.${k}`, k ? -80 : -180, k ? 80 : 180)) as [number, number] } : {};
    if (Object.hasOwn(s, "lens") && !isView(side)) fail(`${where}.lens`, "Only a view has a lens");
    return { side, ...turn, ...(Object.hasOwn(s, "lens") ? { lens: real(s.lens, `${where}.lens`, 0, 70) } : {}), picture: choice(s.picture, `${where}.picture`, version < 4 ? PICTURES.slice(0, 2) : PICTURES), crop: cropBox(s.crop, `${where}.crop`), mirrored: or(s, "mirrored", flag, false, where) };
  });
  const views = sides.filter(({ side }) => isView(side)).map(({ side }) => side);
  if (new Set(views).size < views.length) fail("root.sides", "Each view from another angle has a name of its own");
  const strokes = or(top, "strokes", (items, where) => list(items, where, 0, L.strokes), [], "root").map((item, index): GeneratedStroke => {
    const where = `strokes.${index}`, s = object(item, where, ["side", "picture", "path", "width", "depth"], []);
    return { side: choice(s.side, `${where}.side`, VIEWS), picture: choice(s.picture, `${where}.picture`, PICTURES), path: points(s.path, `${where}.path`, 2, 1, L.strokePoints).map((part, k) => real(part, `${where}.path.${k}`, 0, 1000)), width: size(s.width, `${where}.width`), depth: real(s.depth, `${where}.depth`, -1000, 1000) };
  });
  const marks = or(top, "marks", (items, where) => list(items, where, 0, L.marks), [], "root").map((item, index): GeneratedMark => {
    const where = `marks.${index}`, m = object(item, where, ["at", "seen"], []);
    return { at: vec3(m.at, `${where}.at`), seen: list(m.seen, `${where}.seen`, 1, 5).map((one, k) => { const at = `${where}.seen.${k}`, s = object(one, at, ["side", "picture", "at"], []); return { side: choice(s.side, `${at}.side`, VIEWS), picture: choice(s.picture, `${at}.picture`, PICTURES), at: list(s.at, `${at}.at`, 2, 2).map((part, n) => real(part, `${at}.at.${n}`, 0, 1000)) as [number, number] }; }) };
  });
  const lights = or(top, "lights", (items, where) => list(items, where, 0, L.lights), [], "root").map((item, index): GeneratedLight => {
    const where = `lights.${index}`, l = object(item, where, ["from"], ["color", "strength", "softness"]);
    return { from: list(l.from, `${where}.from`, 2, 2).map((part, k) => real(part, `${where}.from.${k}`, k ? -90 : -180, k ? 90 : 180)) as [number, number], color: or(l, "color", color, "#ffffff", where), strength: or(l, "strength", unit, 1, where), softness: or(l, "softness", unit, 0.6, where) };
  });
  if (version < 4 && lights.length) fail("root.lights", "Lights are part of version 4 of the format");
  if (version < 4 && marks.length) fail("root.marks", "Marks are part of version 4 of the format");
  if (version < 4 && strokes.length) fail("root.strokes", "Strokes are part of version 4 of the format");
  if (version < 3 && sides.length) fail("root.sides", "Sides are part of version 3 of the format");
  if (version < 4 && top.relief !== undefined) fail("root.relief", "Relief is part of version 4 of the format");
  return { format: GENERATION_FORMAT, version, relief: or(top, "relief", unit, 1, "root"), name: name(top.name, "root.name"), materials, textures, pieces, sides, letterings: words.found, strokes, marks, lights };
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
/** The mesh the solid kernel built for a part, and the features it could not build, which stay in the list switched off. */
export interface BuiltPart { mesh: Omit<Mesh3D, "id">; failed: readonly string[] }
function sceneShape(shape: Exclude<GeneratedShape, { type: "part" | "sculpt" | "eye" | "band" }>, mesh: () => string): Shape3D {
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
export function mergeGeneration(scene: Scene3D, generation: Generation, options: GenerationOptions): { scene: Scene3D; root: string; pieces: Map<string, string> } {
  const { makeId } = options, cut = options.textures ?? {}, built = options.parts ?? {};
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
    const ready = item.ready !== undefined && !map ? READY_MATERIALS.find((known) => known.id === item.ready) : undefined;
    if (ready) {
      const size = options.sizes?.[item.id];
      materials.push(newMaterial(id, freeName([...scene.materials, ...materials], item.name), { ...ready.look, ...(ready.graph ? { graph: size ? fitGraph(ready.graph, size) : ready.graph } : {}) }));
      continue;
    }
    materials.push(newMaterial(id, freeName([...scene.materials, ...materials], item.name), {
      color: generation.version < 3 || map ? item.color.toLowerCase() : generation.version < 4 ? asSeen(item.color) : litBack(item.color), metalness: item.metalness, roughness: item.roughness, opacity: item.opacity, emissive: item.emissive.toLowerCase(),
      emissiveIntensity: item.emissiveIntensity, transmission: item.transmission, doubleSided: item.doubleSided, maps: map ? { color: map } : {},
    }));
  }
  const pieceIds = new Map(generation.pieces.map((piece) => [piece.id, makeId()]));
  const root = newNode(makeId(), freeName(scene.nodes, plainText(options.name).slice(0, 150) || generation.name));
  const nodes: Node3D[] = [root], meshes: Mesh3D[] = [];
  /** The material of a piece with its own pictures: its colours already hold the tone. */
  const dressed = (piece: GeneratedPiece, skin: GeneratedSkin): string => {
    const base = materials.find((material) => piece.material !== undefined && material.id === materialIds.get(piece.material)), id = makeId(), maps: Material3D["maps"] = {};
    for (const [slot, source] of [["color", skin.color], ["normal", skin.bumps]] as const) if (source && TEXTURE_SOURCE.test(source)) {
      const texture = makeId();
      textures.push({ id: texture, name: freeName([...scene.textures, ...textures], `${piece.name} ${slot}`), source });
      maps[slot] = texture;
    }
    const { graph: _graph, ...given } = base ?? newMaterial(id, piece.name, { roughness: 0.8 }), plain = piece.shape?.type === "eye" ? { ...given, // Damp, but its strong reflections are those of the dome over it.
      roughness: 0.3, clearcoat: 0, ior: 1.35, metalness: 0, transmission: 0, opacity: 1 } : generation.version > 3 && generation.materials.some((item) => (item.projected || item.grain) && item.id === piece.material) ? { ...given, ior: !generation.lights.length ? 1.1 : given.roughness > 0.6 ? 1 : 1.35 } : given; // A picture already holds its shine; in the light of the scene only what is smooth shines.
    materials.push({ ...plain, id, name: freeName([...scene.materials, ...materials], piece.name), color: maps.color ? (generation.version < 4 ? asSeen("#ffffff") : "#ffffff") : plain.color, maps });
    return id;
  };
  /** The clear dome of an eye, with the lights that the picture shows on it. */
  const cornea = (piece: GeneratedPiece, eye: Eye3D, glints?: string): Node3D => {
    const mesh = corneaMesh(eye), id = makeId(), material = makeId(), maps: Material3D["maps"] = {}, name = `${piece.name} cornea`;
    meshes.push({ id, positions: packNumbers(mesh.positions), normals: packNumbers(mesh.normals), indices: packNumbers(mesh.indices, "index"), uvs: packNumbers(mesh.uvs) });
    if (glints && eye.lights.length && TEXTURE_SOURCE.test(glints)) { const texture = makeId(); textures.push({ id: texture, name: freeName([...scene.textures, ...textures], `${piece.name} lights`), source: glints }); maps.emissive = texture; }
    materials.push(newMaterial(material, freeName([...scene.materials, ...materials], name), { color: "#ffffff", roughness: 0.04, transmission: 1, ior: 1.22, /* Less than the 1.376 of a real one, whose pale veil a small lit room would make too strong. */ thickness: eye.radius * 0.12, ...(maps.emissive ? { emissive: "#ffffff", emissiveIntensity: 1 } : {}), maps }));
    return newNode(makeId(), freeName([...scene.nodes, ...nodes], name), { parent: pieceIds.get(piece.id)!, shape: { type: "mesh", mesh: id }, material });
  };
  for (const piece of generation.pieces) {
    let shape: Shape3D | undefined, own: string | undefined;
    const skin = options.skins?.[piece.id], body = options.bodies?.[piece.id];
    if (body) {
      const id = makeId();
      meshes.push({ id, ...body });
      shape = { type: "mesh", mesh: id };
      if (skin) own = dressed(piece, skin);
    } else if (piece.shape?.type === "part") {
      // A part the kernel could not build at all stays as an empty piece, with its place and links.
      const part = built[piece.id];
      if (part) {
        const id = makeId(), off = new Set(part.failed);
        meshes.push({ id, ...part.mesh });
        const features = piece.shape.features.map((feature) => (off.has(feature.id) ? { ...feature, suppressed: true } : feature));
        shape = { type: "part", features, rollback: features.length, mesh: id };
      }
    } else if (piece.shape && piece.shape.type !== "sculpt" && piece.shape.type !== "eye" && piece.shape.type !== "band") {
      const source = piece.shape;
      shape = sceneShape(source, () => {
        const mesh = source as Extract<GeneratedShape, { type: "mesh" }>, id = makeId();
        meshes.push({ id, positions: packNumbers(mesh.positions), indices: packNumbers(mesh.indices, "index") });
        return id;
      });
    }
    nodes.push(newNode(pieceIds.get(piece.id)!, freeName([...scene.nodes, ...nodes], piece.name), {
      parent: piece.parent === null ? root.id : pieceIds.get(piece.parent)!, position: piece.position, rotation: quatFromDegrees(piece.rotation), scale: piece.scale, pivot: piece.pivot,
      ...(shape ? { shape } : {}), ...(own !== undefined || piece.material !== undefined ? { material: own ?? materialIds.get(piece.material!)! } : {}), ...(piece.smooth !== undefined ? { smooth: piece.smooth } : {}),
    }));
    if (piece.shape?.type === "eye" && body && piece.shape.depth > 0) nodes.push(cornea(piece, piece.shape, skin?.glints));
  }
  // A material whose every piece has a skin of its own is not left behind.
  const worn = new Set(nodes.map((node) => node.material)), kept = materials.filter((material) => worn.has(material.id) || !generation.materials.some((item) => item.projected && materialIds.get(item.id) === material.id));
  const used = new Set(kept.flatMap((material) => Object.values(material.maps)));
  const next: Scene3D = {
    ...scene, nodes: [...scene.nodes, ...sortNodes(nodes)], materials: [...scene.materials, ...kept], meshes: [...scene.meshes, ...meshes],
    textures: [...scene.textures, ...textures.filter((texture) => used.has(texture.id))],
  };
  if (!validScene(next)) throw new GenerationError("The 3D object does not fit in the scene");
  return { scene: next, root: root.id, pieces: pieceIds };
}

export interface GeneratedSkin { color?: string; bumps?: string; /** The lights on the clear dome of an eye. */ glints?: string }
export interface GenerationOptions {
  name: string;
  makeId: () => string;
  /** Pictures cut from the pixels sent, by texture id of the answer. */
  textures?: Readonly<Record<string, string>>;
  /** Meshes made for sculpted and projected pieces, by piece id of the answer. */
  bodies?: Readonly<Record<string, Omit<Mesh3D, "id">>>;
  /** Their own pictures of colour and of small bumps. */
  skins?: Readonly<Record<string, GeneratedSkin>>;
  /** How long the largest piece of each material is, by material id, to fit patterns of the collection. */
  sizes?: Readonly<Record<string, number>>;
  /** What the solid kernel built, by piece id of the answer. */
  parts?: Readonly<Record<string, BuiltPart>>;
}
/** The pieces of an answer that are parts, with their features, to build before merging. */
export function generatedParts(generation: Generation): { id: string; features: Feature3D[] }[] {
  return generation.pieces.flatMap((piece) => (piece.shape?.type === "part" ? [{ id: piece.id, features: piece.shape.features }] : []));
}
/** A new scene holding only the generation. */
export const generatedScene = (generation: Generation, options: GenerationOptions) => mergeGeneration(emptyScene(), generation, options);
