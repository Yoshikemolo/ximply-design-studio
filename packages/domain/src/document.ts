import { Procedural, projectionCurves, projectionDash, syncProcedurals, validProcedural, validateProcedurals, resizeProcedural } from "./procedural";
import { Dimension, dimensionGeometry, dimensionLabelLayout, validDimension } from "./dimensions";
import { LineEnds, lineEndGeometry, pathLineEnds, validLineEnds } from "./line-endings";
import { BrushStroke, brushOutline, brushOutlineSvg, validBrushStroke } from "./brush-stroke";
import { FillPaint, MAX_PATTERNS, MAX_PATTERN_LAYERS, MAX_SWATCHES, PatternDefinition, Swatch, gradientGeometry, renderedStops, validFillPaint, validSwatch } from "./paint";
import { ObjectBlend, syncBlends, validateBlends } from "./object-blend";
import { Envelope, envelopeShell, mapMesh } from "./envelope";
import { LayerGroup, Painted, isPaintedGroup, paintedTree, pruneGroups, validGroups } from "./groups";
import { CollapsedGroup, collapsedShell, drawnDocument, hitsCollapsed } from "./collapsed-group";
import { Scene3D, validScene } from "./scene3d";
import { GradientMesh, meshFacets, validGradientMesh } from "./gradient-mesh";
import { FONT_FAMILIES, layoutText, TextLayoutOptions, TextTypography, TextMeasurement } from "./text-layout";
import {
  CurvePath,
  flatten,
  mapCurves,
  curveSvg,
  snapDirection,
  worldPoint,
} from "./curves";
/** Editable local-preview document model. FEAT-0006: geometry and history invariants. */
export type LayerKind = "rectangle" | "ellipse" | "path" | "text" | "image";
export type Blend =
  | "source-over"
  | "multiply"
  | "screen"
  | "overlay"
  | "darken"
  | "lighten";
export interface Point {
  x: number;
  y: number;
}
export interface Adjustments {
  brightness: number;
  contrast: number;
  saturation: number;
  blur: number;
}
export interface StrokeStyle {
  alignment: "center" | "inside" | "outside";
  join: "round" | "bevel" | "miter";
  cap: "butt" | "square" | "round";
  /** Dash and gap lengths, repeated in sequence as in a drawing program; absent or empty is a solid line. */
  dash?: number[];
}
export const defaultStrokeStyle: Readonly<StrokeStyle> = { alignment: "center", join: "round", cap: "round" };
export interface Layer {
  id: string;
  name: string;
  kind: LayerKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
  blend: Blend;
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeStyle?: StrokeStyle;
  lineEnds?: LineEnds;
  /** A brush painted along the path instead of a plain stroke, as the Paintbrush draws. */
  brushStroke?: BrushStroke;
  /** A gradient or a pattern painted inside the shape instead of the flat fill. */
  fillPaint?: FillPaint;
  /** Objects drawn through a mesh, as Object > Envelope Distort makes them; the layer has no outline of its own. */
  envelope?: Envelope;
  /** Colours that blend across a mesh, as the Mesh tool makes them; the mesh is the outline. */
  gradientMesh?: GradientMesh;
  /** A group collapsed into this one object; the layer has no outline of its own. */
  collapsed?: CollapsedGroup;
  /** The scene of a 3D object, whose last render is the picture in `source`. */
  scene3d?: Scene3D;
  dimension?: Dimension;
  procedural?: Procedural;
  points: Point[];
  text: string;
  fontSize: number;
  textLayout?: TextLayoutOptions;
  typography?: TextTypography;
  source: string;
  paintLayer?: true;
  adjustments: Adjustments;
  curves?: CurvePath[];
  symbolId?: string;
  traceSourceId?: string;
  groupPath?: string[];
  regroupPath?: string[];
  guide?: "vertical" | "horizontal";
  skewX?: number;
  flipX?: boolean;
  flipY?: boolean;
}
export interface StudioDocument {
  format: "ximply-document";
  version: 1 | 2;
  symbols?: SymbolDefinition[];
  blends?: ObjectBlend[];
  /** What groups have of their own; a group without a record has the default values. */
  groups?: LayerGroup[];
  /** Pattern tiles the fills of the document may repeat. */
  patterns?: PatternDefinition[];
  /** The swatches of the document, as its Swatches panel lists them. */
  swatches?: Swatch[];
  name: string;
  width: number;
  height: number;
  background: string;
  layers: Layer[];
}
export interface SymbolDefinition {
  id: string;
  name: string;
  layer: Layer;
}
export const BLENDS: Blend[] = [
  "source-over",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
];
export function blankDocument(): StudioDocument {
  return {
    format: "ximply-document",
    version: 2,
    name: "Untitled exploration",
    width: 1200,
    height: 800,
    background: "#ffffff",
    layers: [],
  };
}
export function strokeBounds(layer: Layer) {
  const controls = layer.curves?.flatMap((path) => path.nodes.flatMap((node) => [node.point, node.incoming, node.outgoing])) ?? layer.points;
  const xs = [0, layer.width, ...controls.map((point) => point.x)];
  const ys = [0, layer.height, ...controls.map((point) => point.y)];
  const margin = layer.strokeWidth * 10 + 1;
  const x = Math.min(...xs) - margin, y = Math.min(...ys) - margin;
  return { x, y, width: Math.max(...xs) + margin - x, height: Math.max(...ys) + margin - y };
}
/** Layers a document may hold; drawings imported from other tools are often in the hundreds. */
export const MAX_LAYERS = 1000;
/**
 * Smallest side a layer may measure. A drawing scaled down holds shapes under a pixel, so
 * the bound only keeps a size positive and finite rather than asking for a whole pixel.
 */
export const MIN_LAYER_SIZE = 0.01;
export function newLayer(
  kind: LayerKind,
  id: string,
  point: Point,
  fill = "#0d59f2",
  stroke = "#163363",
  strokeWidth = 2,
): Layer {
  return {
    id,
    name: kind[0].toUpperCase() + kind.slice(1),
    kind,
    x: point.x,
    y: point.y,
    width: 1,
    height: 1,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    blend: "source-over",
    fill,
    stroke,
    strokeWidth,
    points: [],
    text: "Your words",
    fontSize: 48,
    source: "",
    adjustments: { brightness: 100, contrast: 100, saturation: 100, blur: 0 },
  };
}
export function bounds(a: Point, b: Point) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.max(1, Math.abs(b.x - a.x)),
    height: Math.max(1, Math.abs(b.y - a.y)),
  };
}
export function localPoint(layer: Layer, point: Point): Point {
  const a = (-layer.rotation * Math.PI) / 180,
    x = point.x - layer.x - layer.width / 2,
    y = point.y - layer.y - layer.height / 2;
  const ry = x * Math.sin(a) + y * Math.cos(a),
    px =
      x * Math.cos(a) -
      y * Math.sin(a) -
      Math.tan(((layer.skewX ?? 0) * Math.PI) / 180) * ry +
      layer.width / 2,
    py = ry + layer.height / 2;
  return {
    x: layer.flipX ? layer.width - px : px,
    y: layer.flipY ? layer.height - py : py,
  };
}
function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    len = dx * dx + dy * dy;
  const t = len
    ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len))
    : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
/** Up to six alternating lengths, none negative and at least one dash longer than zero. */
export function validDashPattern(value: unknown): value is number[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 6
    && value.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1000)
    && value.some((n, index) => index % 2 === 0 && n > 0);
}
/** Whether a point is clear of a path: a curve never leaves the box of its anchors and handles, so most paths are told apart without working out their curves. */
function farFrom(curve: CurvePath, p: Point, pad: number): boolean {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const node of curve.nodes) for (const q of [node.point, node.incoming, node.outgoing]) { left = Math.min(left, q.x); right = Math.max(right, q.x); top = Math.min(top, q.y); bottom = Math.max(bottom, q.y); }
  return p.x < left - pad || p.x > right + pad || p.y < top - pad || p.y > bottom + pad;
}
export function hitTest(layer: Layer, point: Point): boolean {
  if (!layer.visible || layer.locked || layer.guide) return false;
  if (layer.dimension) {
    const d = dimensionGeometry(layer), pad = Math.max(5, layer.strokeWidth / 2);
    const dx = point.x-d.labelPosition.x, dy = point.y-d.labelPosition.y, cos = Math.cos(d.labelAngle), sin = Math.sin(d.labelAngle);
    if (Math.abs(dx*cos+dy*sin)<=d.labelWidth/2+pad && Math.abs(-dx*sin+dy*cos)<=d.labelHeight/2+pad) return true;
    if (d.lines.some(line => segmentDistance(point,line.a,line.b)<=pad)) return true;
    if(d.arc){const a=d.arc,delta=a.endAngle-a.startAngle,theta=Math.atan2(point.y-a.center.y,point.x-a.center.x);const progress=((theta-a.startAngle)*Math.sign(delta)+Math.PI*2)%(Math.PI*2);return Math.abs(Math.hypot(point.x-a.center.x,point.y-a.center.y)-a.radius)<=pad && progress<=Math.abs(delta);}
    return false;
  }
  if (layer.collapsed) return hitsCollapsed(layer, point);
  const p = localPoint(layer, point),
    pad = Math.max(5, layer.strokeWidth * (layer.strokeStyle?.alignment === "outside" ? 1 : 0.5));
  // An envelope is picked anywhere inside its box, as the objects it holds fill it.
  if (layer.envelope || layer.gradientMesh) return p.x >= 0 && p.y >= 0 && p.x <= layer.width && p.y <= layer.height;
  if (layer.kind === "ellipse")
    return (
      ((p.x - layer.width / 2) / (layer.width / 2 + pad)) ** 2 +
        ((p.y - layer.height / 2) / (layer.height / 2 + pad)) ** 2 <=
      1
    );
  if (layer.curves) {
    let inside = false;
    for (const curve of layer.curves) {
      if (farFrom(curve, p, pad)) continue;
      const pts = flatten(curve);
      if (pts.some((b, i) => i > 0 && segmentDistance(p, pts[i - 1], b) <= pad))
        return true;
      // The inside of a closed contour selects the object. An open contour selects by its
      // inside only when it is filled, since the fill paints it as if closed, and an
      // unfilled open path is picked by its outline alone.
      if (curve.closed || layer.fill !== "none")
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const a = pts[i],
            b = pts[j];
          if (
            a.y > p.y !== b.y > p.y &&
            p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
          )
            inside = !inside;
        }
    }
    return inside;
  }
  if (layer.kind === "path")
    return layer.points.some(
      (b, i) => i > 0 && segmentDistance(p, layer.points[i - 1], b) <= pad,
    );
  return (
    p.x >= -pad &&
    p.y >= -pad &&
    p.x <= layer.width + pad &&
    p.y <= layer.height + pad
  );
}
export function pick(layers: Layer[], point: Point): Layer | undefined {
  return [...layers].reverse().find((layer) => hitTest(layer, point));
}
export function normalizePath(layer: Layer, points: Point[]): Layer {
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y),
    x = Math.min(...xs),
    y = Math.min(...ys);
  return {
    ...layer,
    x,
    y,
    width: Math.max(1, Math.max(...xs) - x),
    height: Math.max(1, Math.max(...ys) - y),
    points: points.map((p) => ({ x: p.x - x, y: p.y - y })),
  };
}
export function resizeLayer(
  layer: Layer,
  width: number,
  height: number,
): Layer {
  return {
    ...layer,
    width,
    height,
    ...(layer.procedural ? {procedural:resizeProcedural(layer, width, height)} : {}),
    ...(layer.envelope ? { envelope: { ...layer.envelope, mesh: mapMesh(layer.envelope.mesh, (p: Point) => ({ x: (p.x * width) / layer.width, y: (p.y * height) / layer.height })) } } : {}),
    ...(layer.gradientMesh ? { gradientMesh: { ...layer.gradientMesh, mesh: mapMesh(layer.gradientMesh.mesh, (p: Point) => ({ x: (p.x * width) / layer.width, y: (p.y * height) / layer.height })) } } : {}),
    ...(layer.dimension ? { dimension: { ...layer.dimension, anchors: layer.dimension.anchors.map(p => ({ x: p.x * width / layer.width, y: p.y * height / layer.height })), labelPosition: { x: layer.dimension.labelPosition.x * width / layer.width, y: layer.dimension.labelPosition.y * height / layer.height } } } : {}),
    ...(layer.curves
      ? {
          curves: mapCurves(layer.curves, (p) => ({
            x: (p.x * width) / layer.width,
            y: (p.y * height) / layer.height,
          })),
        }
      : {}),
    points: layer.points.map((p) => ({
      x: (p.x * width) / layer.width,
      y: (p.y * height) / layer.height,
    })),
  };
}
export function resizeFromCorner(
  layer: Layer,
  point: Point,
  corner: "tl" | "tr" | "bl" | "br" | "t" | "r" | "b" | "l",
  options: { proportional?: boolean } = {},
): Layer {
  let p = localPoint(layer, point);
  // A proportional corner drag keeps the shape of the layer: the larger of the two
  // changes decides the factor and the opposite corner stays where it is.
  if (options.proportional && corner.length === 2 && layer.width > 0 && layer.height > 0) {
    const anchor = {
      x: corner.endsWith("l") ? layer.width : 0,
      y: corner.startsWith("t") ? layer.height : 0,
    };
    const factor = Math.max(Math.abs(p.x - anchor.x) / layer.width, Math.abs(p.y - anchor.y) / layer.height);
    const towards = (value: number, from: number) => (value < from ? -1 : 1);
    p = {
      x: anchor.x + towards(p.x, anchor.x) * layer.width * factor,
      y: anchor.y + towards(p.y, anchor.y) * layer.height * factor,
    };
  }
  const left = corner.endsWith("l") ? Math.min(p.x, layer.width - 1) : 0,
    top = corner.startsWith("t") ? Math.min(p.y, layer.height - 1) : 0;
  const right = corner.endsWith("r") ? Math.max(p.x, 1) : layer.width,
    bottom = corner.startsWith("b") ? Math.max(p.y, 1) : layer.height;
  const width = right - left,
    height = bottom - top,
    center = worldPoint(layer, {
      x: (left + right) / 2,
      y: (top + bottom) / 2,
    });
  return {
    ...resizeLayer(layer, width, height),
    x: center.x - width / 2,
    y: center.y - height / 2,
  };
}
/** A step of the history: the document and the session state that belongs with it. */
interface HistoryStep {
  document: StudioDocument;
  state: unknown;
}
export class DocumentHistory {
  private past: HistoryStep[] = [];
  private future: HistoryStep[] = [];
  /** Session state of the step the last undo or redo restored, such as the transform pivot. */
  restored: unknown = null;
  constructor(private limit = 24) {}
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  commit(before: StudioDocument, state: unknown = null) {
    this.past.push({ document: structuredClone(before), state });
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(current: StudioDocument, state: unknown = null): StudioDocument {
    const next = this.past.pop();
    if (!next) return current;
    this.future.push({ document: structuredClone(current), state });
    this.restored = next.state;
    return next.document;
  }
  redo(current: StudioDocument, state: unknown = null): StudioDocument {
    const next = this.future.pop();
    if (!next) return current;
    this.past.push({ document: structuredClone(current), state });
    this.restored = next.state;
    return next.document;
  }
  clear() {
    this.past = [];
    this.future = [];
    this.restored = null;
  }
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function finite(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}
const color = (value: unknown) =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
function paint(value: unknown, version: unknown): boolean {
  return color(value) || (version === 2 && typeof value === "string" &&
    (value === "none" || /^#[0-9a-f]{8}$/i.test(value)));
}
/** The largest project file that is opened. Saving has no limit, so this leaves room for the 3D objects that are made here. */
export const MAX_PROJECT = 200_000_000;
export function parseDocument(text: string): StudioDocument {
  if (text.length > MAX_PROJECT)
    throw new Error("Project exceeds 200 MB.");
  const value: unknown = JSON.parse(text);
  if (
    !record(value) ||
    value["format"] !== "ximply-document" ||
    ![1, 2].includes(value["version"] as number)
  )
    throw new Error("Unsupported project format.");
  if (
    typeof value["name"] !== "string" ||
    value["name"].length > 150 ||
    !finite(value["width"], 16, 8192) ||
    !finite(value["height"], 16, 8192) ||
    !paint(value["background"], value["version"]) ||
    !Array.isArray(value["layers"]) ||
    value["layers"].length > MAX_LAYERS
  )
    throw new Error("Invalid document or preview limits exceeded.");
  const symbols = value["symbols"];
  if (
    symbols !== undefined &&
    (!Array.isArray(symbols) || symbols.length > 100)
  )
    throw new Error("Invalid symbol library.");
  if (value["version"] === 1 && symbols !== undefined)
    throw new Error("Symbols require native format 2.");
  const definitions = (symbols ?? []) as {
    id: string;
    name: string;
    layer: unknown;
  }[];
  const symbolIds = new Set<string>();
  for (const symbol of definitions) {
    if (
      !record(symbol) ||
      typeof symbol.id !== "string" ||
      symbol.id.length < 1 ||
      symbol.id.length > 100 ||
      symbolIds.has(symbol.id) ||
      typeof symbol.name !== "string" ||
      symbol.name.length > 150 ||
      !record(symbol.layer) ||
      symbol.layer["symbolId"] !== undefined ||
      symbol.layer["guide"] !== undefined ||
      symbol.layer["dimension"] !== undefined ||
      symbol.layer["procedural"] !== undefined
    )
      throw new Error("Invalid symbol definition.");
    symbolIds.add(symbol.id);
  }
  const patterns = value["patterns"];
  if (patterns !== undefined && (value["version"] !== 2 || !Array.isArray(patterns) || patterns.length > MAX_PATTERNS))
    throw new Error("Invalid pattern library.");
  const patternIds = new Set<string>();
  const patternLayers: unknown[] = [];
  for (const pattern of (patterns ?? []) as Record<string, unknown>[]) {
    if (
      !record(pattern) || Object.keys(pattern).length !== 5 ||
      typeof pattern["id"] !== "string" || pattern["id"].length < 1 || pattern["id"].length > 100 || patternIds.has(pattern["id"]) ||
      typeof pattern["name"] !== "string" || pattern["name"].length > 150 ||
      !finite(pattern["width"], 1, 2048) || !finite(pattern["height"], 1, 2048) ||
      !Array.isArray(pattern["layers"]) || pattern["layers"].length < 1 || pattern["layers"].length > MAX_PATTERN_LAYERS
    )
      throw new Error("Invalid pattern definition.");
    for (const layer of pattern["layers"] as Record<string, unknown>[]) {
      // A tile is vector artwork only: no pictures, text, symbols, guides or patterns inside patterns.
      if (!record(layer) || !["rectangle", "ellipse", "path"].includes(String(layer["kind"])) || layer["fillPaint"] !== undefined ||
        layer["symbolId"] !== undefined || layer["guide"] !== undefined || layer["dimension"] !== undefined || layer["procedural"] !== undefined)
        throw new Error("Invalid pattern definition.");
      patternLayers.push(layer);
    }
    patternIds.add(pattern["id"]);
  }
  const swatches = value["swatches"];
  if (swatches !== undefined) {
    if (value["version"] !== 2 || !Array.isArray(swatches) || swatches.length > MAX_SWATCHES) throw new Error("Invalid swatch library.");
    const swatchIds = new Set<string>();
    for (const swatch of swatches) {
      if (!validSwatch(swatch, patternIds) || swatchIds.has(swatch.id)) throw new Error("Invalid swatch.");
      swatchIds.add(swatch.id);
    }
  }
  if (value["groups"] !== undefined && (value["version"] !== 2 || !validGroups(value["groups"]))) throw new Error("Invalid group properties.");
  // Collapsed groups: the objects they hold are checked with the other layers.
  const collapsedLayers: unknown[] = [];
  for (const layer of value["layers"] as Record<string, unknown>[]) {
    if (!record(layer) || layer["collapsed"] === undefined) continue;
    const held = collapsedShell(layer["collapsed"]);
    if (value["version"] !== 2 || !held || layer["kind"] !== "path" || layer["curves"] !== undefined ||
      !Array.isArray(layer["points"]) || layer["points"].length > 0 ||
      ["envelope", "gradientMesh", "brushStroke", "dimension", "procedural", "guide", "symbolId", "fillPaint", "lineEnds"].some((key) => layer[key] !== undefined))
      throw new Error("Invalid collapsed group.");
    collapsedLayers.push(...held);
  }
  // Nothing but a layer of the document may hold a collapsed group.
  if ([...definitions.map((s) => s.layer), ...patternLayers].some((layer) => (layer as Record<string, unknown>)["collapsed"] !== undefined))
    throw new Error("Invalid collapsed group.");
  // Envelopes: their contents are checked with the other layers, and contents being edited
  // must be in the document under the envelope's group.
  const envelopeLayers: unknown[] = [];
  for (const layer of [...value["layers"], ...collapsedLayers] as Record<string, unknown>[]) {
    if (!record(layer) || layer["envelope"] === undefined) continue;
    const contents = envelopeShell(layer["envelope"]);
    if (value["version"] !== 2 || !contents || layer["kind"] !== "path" || layer["curves"] !== undefined ||
      !Array.isArray(layer["points"]) || layer["points"].length > 0 ||
      ["brushStroke", "dimension", "procedural", "guide", "symbolId", "fillPaint", "lineEnds"].some((key) => layer[key] !== undefined))
      throw new Error("Invalid envelope.");
    const envelope = layer["envelope"] as Envelope;
    if (envelope.editing === "contents" && !(value["layers"] as Record<string, unknown>[]).some((other) =>
      record(other) && other["envelope"] === undefined && Array.isArray(other["groupPath"]) && other["groupPath"][0] === envelope.group))
      throw new Error("Invalid envelope.");
    envelopeLayers.push(...contents);
  }
  for (const layer of [...value["layers"], ...collapsedLayers] as Record<string, unknown>[]) {
    if (!record(layer) || layer["gradientMesh"] === undefined) continue;
    if (value["version"] !== 2 || !validGradientMesh(layer["gradientMesh"]) || layer["kind"] !== "path" || layer["curves"] !== undefined ||
      !Array.isArray(layer["points"]) || layer["points"].length > 0 ||
      ["envelope", "brushStroke", "dimension", "procedural", "guide", "symbolId", "fillPaint", "lineEnds"].some((key) => layer[key] !== undefined))
      throw new Error("Invalid gradient mesh.");
  }
  const ids = new Set<string>();
  for (const layer of [
    ...value["layers"],
    ...definitions.map((s) => s.layer),
    ...patternLayers,
    ...envelopeLayers,
    ...collapsedLayers,
  ]) {
    if (
      !record(layer) ||
      typeof layer["id"] !== "string" ||
      layer["id"].length < 1 ||
      layer["id"].length > 100 ||
      typeof layer["name"] !== "string" ||
      layer["name"].length > 150
    )
      throw new Error("Invalid layer identity.");
    if (value["layers"].includes(layer)) {
      if (ids.has(layer["id"])) throw new Error("Invalid layer identity.");
      ids.add(layer["id"]);
    }
    if (
      layer["skewX"] !== undefined &&
      (value["version"] !== 2 ||
        typeof layer["skewX"] !== "number" ||
        !Number.isFinite(layer["skewX"]) ||
        Math.abs(layer["skewX"]) > 89.9999)
    )
      throw new Error("Invalid shear transform.");
    for (const key of ["flipX", "flipY"])
      if (
        layer[key] !== undefined &&
        (typeof layer[key] !== "boolean" || value["version"] !== 2)
      )
        throw new Error("Invalid reflection transform.");
    if (
      layer["groupPath"] !== undefined &&
      (value["version"] !== 2 ||
        !Array.isArray(layer["groupPath"]) ||
        layer["groupPath"].length > 16 ||
        new Set(layer["groupPath"]).size !== layer["groupPath"].length ||
        layer["groupPath"].some(
          (id) => typeof id !== "string" || id.length < 1 || id.length > 100,
        ))
    )
      throw new Error("Invalid group path.");
    if (
      layer["regroupPath"] !== undefined &&
      (value["version"] !== 2 ||
        !Array.isArray(layer["regroupPath"]) ||
        layer["regroupPath"].length > 16 ||
        new Set(layer["regroupPath"]).size !== layer["regroupPath"].length ||
        layer["regroupPath"].some(
          (id) => typeof id !== "string" || id.length < 1 || id.length > 100,
        ))
    )
      throw new Error("Invalid regroup path.");
    if (
      layer["traceSourceId"] !== undefined &&
      (typeof layer["traceSourceId"] !== "string" ||
        layer["traceSourceId"].length < 1 ||
        layer["traceSourceId"].length > 100 ||
        value["version"] === 1)
    )
      throw new Error("Invalid tracing source.");
    if (
      layer["symbolId"] !== undefined &&
      (typeof layer["symbolId"] !== "string" ||
        !symbolIds.has(layer["symbolId"]))
    )
      throw new Error("Unknown symbol reference.");
    if (
      layer["guide"] !== undefined &&
      (value["version"] !== 2 ||
        !["vertical", "horizontal"].includes(String(layer["guide"])) ||
        layer["kind"] !== "path" ||
        layer["symbolId"] !== undefined ||
        (Array.isArray(layer["groupPath"]) && layer["groupPath"].length > 0))
    )
      throw new Error("Invalid guide layer.");
    if (layer["procedural"] !== undefined && (value["version"] !== 2 || layer["kind"] !== "path" || layer["dimension"] !== undefined || layer["guide"] !== undefined || layer["symbolId"] !== undefined || !validProcedural(layer["procedural"]))) throw new Error("Invalid procedural layer.");
    if (layer["lineEnds"] !== undefined && (value["version"] !== 2 || !validLineEnds(layer["lineEnds"]))) throw new Error("Invalid line endings.");
    if (layer["fillPaint"] !== undefined && (value["version"] !== 2 || !["rectangle", "ellipse", "path", "text"].includes(String(layer["kind"])) || !validFillPaint(layer["fillPaint"], patternIds)))
      throw new Error("Invalid fill paint.");
    if (layer["brushStroke"] !== undefined && (value["version"] !== 2 || layer["kind"] !== "path" || layer["dimension"] !== undefined || layer["procedural"] !== undefined || !validBrushStroke(layer["brushStroke"]))) throw new Error("Invalid brush stroke.");
    if (layer["dimension"] !== undefined && (value["version"] !== 2 || layer["kind"] !== "path" || layer["guide"] !== undefined || layer["symbolId"] !== undefined || !validDimension(layer["dimension"]))) throw new Error("Invalid dimension.");
    const strokeStyle = layer["strokeStyle"];
    if (strokeStyle !== undefined && (value["version"] !== 2 || !record(strokeStyle) ||
      Object.keys(strokeStyle).length !== (strokeStyle["dash"] === undefined ? 3 : 4) ||
      (strokeStyle["dash"] !== undefined && !validDashPattern(strokeStyle["dash"])) ||
      (typeof strokeStyle["alignment"] !== "string" || !["center", "inside", "outside"].includes(strokeStyle["alignment"])) ||
      (typeof strokeStyle["join"] !== "string" || !["round", "bevel", "miter"].includes(strokeStyle["join"])) ||
      (typeof strokeStyle["cap"] !== "string" || !["butt", "square", "round"].includes(strokeStyle["cap"]))))
      throw new Error("Invalid stroke style.");
    for (const key of ["textLayout", "typography"]) {
      const settings = layer[key];
      if (settings !== undefined) {
        if (value["version"] !== 2 || (layer["kind"] !== "text" && layer["dimension"] === undefined) || !record(settings))
          throw new Error("Invalid text settings.");
        if (key === "textLayout") {
          if (Object.keys(settings).length !== 4 ||
            !["fixed", "content", "width", "height"].includes(String(settings["sizing"])) ||
            ["wrap", "hyphenate", "fit"].some((flag) => typeof settings[flag] !== "boolean") ||
            (settings["fit"] && settings["sizing"] !== "fixed"))
            throw new Error("Invalid text layout.");
        } else if (Object.keys(settings).length !== 13 ||
          !FONT_FAMILIES.includes(settings["fontFamily"] as TextTypography["fontFamily"]) ||
          !finite(settings["fontWeight"], 100, 900) || (settings["fontWeight"] as number) % 100 !== 0 ||
          !["normal", "italic"].includes(String(settings["fontStyle"])) ||
          !finite(settings["lineHeight"], 0, 2000) || !finite(settings["letterSpacing"], -100, 500) ||
          !finite(settings["wordSpacing"], -100, 1000) || !finite(settings["paragraphSpacing"], 0, 2000) ||
          !finite(settings["horizontalScale"], 0.1, 10) || !finite(settings["verticalScale"], 0.1, 10) ||
          !finite(settings["baselineShift"], -1000, 1000) ||
          !["left", "center", "right", "justify"].includes(String(settings["align"])) ||
          !["none", "underline", "line-through"].includes(String(settings["decoration"])) ||
          !["en", "es"].includes(String(settings["language"])))
          throw new Error("Invalid typography.");
      }
    }
    if (layer["curves"] !== undefined) {
      if (
        value["version"] === 1 ||
        !Array.isArray(layer["curves"]) ||
        layer["curves"].length > 4096 ||
        layer["kind"] !== "path"
      )
        throw new Error("Invalid curve paths.");
      let total = 0;
      for (const path of layer["curves"]) {
        if (
          !record(path) ||
          typeof path["closed"] !== "boolean" ||
          !Array.isArray(path["nodes"]) ||
          (total += path["nodes"].length) > 20000
        )
          throw new Error("Invalid curve nodes.");
        for (const node of path["nodes"]) {
          if (!record(node) || typeof node["smooth"] !== "boolean")
            throw new Error("Invalid curve anchor.");
          for (const key of ["point", "incoming", "outgoing"]) {
            const p = node[key];
            if (
              !record(p) ||
              !finite(p["x"], -100000, 100000) ||
              !finite(p["y"], -100000, 100000)
            )
              throw new Error("Invalid curve control.");
          }
        }
      }
    }
    if (
      !["rectangle", "ellipse", "path", "text", "image"].includes(
        String(layer["kind"]),
      ) ||
      !BLENDS.includes(layer["blend"] as Blend) ||
      typeof layer["visible"] !== "boolean" ||
      typeof layer["locked"] !== "boolean"
    )
      throw new Error("Unsupported layer.");
    if (layer["paintLayer"] !== undefined && (layer["paintLayer"] !== true || layer["kind"] !== "image" || value["version"] !== 2)) throw new Error("Invalid paint layer.");
    if (layer["scene3d"] !== undefined && (layer["kind"] !== "image" || value["version"] !== 2 || layer["paintLayer"] !== undefined || !validScene(layer["scene3d"]))) throw new Error("Invalid 3D object.");
    for (const key of ["x", "y", "rotation"])
      if (!finite(layer[key], -100000, 100000))
        throw new Error("Invalid layer transform.");
    for (const key of ["width", "height"])
      if (!finite(layer[key], MIN_LAYER_SIZE, 16384)) throw new Error("Invalid layer size.");
    if (
      !finite(layer["opacity"], 0, 1) ||
      !finite(layer["strokeWidth"], 0, 200) ||
      !finite(layer["fontSize"], 1, 500) ||
      !paint(layer["fill"], value["version"]) ||
      !paint(layer["stroke"], value["version"])
    )
      throw new Error("Invalid layer style.");
    if (
      typeof layer["text"] !== "string" ||
      layer["text"].length > 2000 ||
      typeof layer["source"] !== "string" ||
      (layer["source"] !== "" &&
        !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(
          layer["source"],
        ))
    )
      throw new Error("Invalid layer content.");
    if (
      !Array.isArray(layer["points"]) ||
      layer["points"].length > 20000 ||
      !layer["points"].every(
        (p) =>
          record(p) &&
          finite(p["x"], -100000, 100000) &&
          finite(p["y"], -100000, 100000),
      )
    )
      throw new Error("Invalid path.");
    const a = layer["adjustments"];
    if (
      !record(a) ||
      !finite(a["brightness"], 0, 200) ||
      !finite(a["contrast"], 0, 200) ||
      !finite(a["saturation"], 0, 200) ||
      !finite(a["blur"], 0, 30)
    )
      throw new Error("Invalid image adjustment.");
  }
  validateBlends(value as unknown as StudioDocument);
  validateProcedurals(value as unknown as StudioDocument);
  const normalized = pruneGroups(syncProcedurals(syncBlends({ ...value, version: 2 } as unknown as StudioDocument)));
  for (const layer of normalized.layers.filter(l => l.procedural)) {
    if (![layer.x, layer.y, layer.rotation].every(n => finite(n, -100000, 100000)) || ![layer.width, layer.height].every(n => finite(n, MIN_LAYER_SIZE, 16384))) throw new Error("Generated procedural geometry exceeds document bounds.");
  }
  return normalized;
}
function escapeXml(text: string): string {
  return text.replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
}
function svgPaint(property: "fill" | "stroke", value: string): string {
  if (/^#[0-9a-f]{8}$/i.test(value))
    return `${property}="${value.slice(0, 7)}" ${property}-opacity="${Number.parseInt(value.slice(7), 16) / 255}"`;
  return `${property}="${value}"`;
}
function svgStroke(layer: Layer, width = layer.strokeWidth) {
  const style = layer.strokeStyle ?? defaultStrokeStyle;
  const dash = style.dash?.length ? ` stroke-dasharray="${style.dash.join(" ")}"` : "";
  return `${svgPaint("stroke", layer.stroke)} stroke-width="${width}" stroke-linecap="${style.cap}" stroke-linejoin="${style.join}" stroke-miterlimit="10"${dash}`;
}
function svgAlignedStroke(layer: Layer, shape: (style: string) => string, index: number | string): string {
  if (layer.stroke === "none" || layer.strokeWidth <= 0) return "";
  const alignment = layer.strokeStyle?.alignment ?? "center";
  if (alignment === "center") return shape(`fill="none" ${svgStroke(layer)}`);
  const id = `stroke-region-${index}`;
  const stroke = shape(`fill="none" ${svgStroke(layer, layer.strokeWidth * 2)}`);
  if (alignment === "inside")
    return `<defs><clipPath id="${id}" clipPathUnits="userSpaceOnUse">${shape('fill="#ffffff" fill-rule="evenodd" clip-rule="evenodd" stroke="none"')}</clipPath></defs><g clip-path="url(#${id})">${stroke}</g>`;
  const bounds = strokeBounds(layer);
  return `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" style="mask-type:luminance"><rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="#ffffff"/>${shape('fill="#000000" fill-rule="evenodd" stroke="none"')}</mask></defs><g mask="url(#${id})">${stroke}</g>`;
}
/**
 * The fill of an object in SVG, with the gradient or pattern it holds written as a
 * definition next to it. A gradient is laid out in the object's own coordinates, so it
 * turns with the object; a pattern tile is laid out from the document origin.
 */
function svgFill(l: Layer, index: number | string, patterns: Map<string, PatternDefinition>, measure?: TextMeasurement): { fill: string; defs: string } {
  const paint = l.fillPaint;
  if (!paint || l.fill === "none") return { fill: svgPaint("fill", l.fill), defs: "" };
  const id = `paint-${index}`;
  if (paint.kind === "gradient") {
    const g = gradientGeometry(paint, l.width, l.height);
    const stops = renderedStops(paint).map((stop) => {
      const opaque = /^#[0-9a-f]{8}$/i.test(stop.color);
      return `<stop offset="${stop.offset}" stop-color="${stop.color.slice(0, 7)}"${opaque ? ` stop-opacity="${Number.parseInt(stop.color.slice(7), 16) / 255}"` : ""}/>`;
    }).join("");
    const shape = paint.type === "radial"
      ? `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${g.start.x}" cy="${g.start.y}" r="${g.radius}">`
      : `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${g.start.x}" y1="${g.start.y}" x2="${g.end.x}" y2="${g.end.y}">`;
    return { fill: `fill="url(#${id})"`, defs: `<defs>${shape}${stops}</${paint.type === "radial" ? "radialGradient" : "linearGradient"}></defs>` };
  }
  const pattern = patterns.get(paint.patternId);
  if (!pattern) return { fill: svgPaint("fill", l.fill), defs: "" };
  // The tile is placed in document space: the inverse of the object's transform.
  const o = localPoint(l, { x: 0, y: 0 }), ex = localPoint(l, { x: 1, y: 0 }), ey = localPoint(l, { x: 0, y: 1 });
  const matrix = [ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y, o.x, o.y].map((n) => Math.round(n * 1e9) / 1e9 + 0).join(" ");
  const tile = pattern.layers.filter((layer) => layer.visible).map((layer, i) => svgLayer(layer, `${index}-${i}`, patterns, measure)).join("");
  return {
    fill: `fill="url(#${id})"`,
    defs: `<defs><pattern id="${id}" patternUnits="userSpaceOnUse" width="${pattern.width}" height="${pattern.height}" patternTransform="matrix(${matrix})">${tile}</pattern></defs>`,
  };
}

export function svgExport(doc: StudioDocument, measure?: TextMeasurement): string {
  const patterns = new Map((doc.patterns ?? []).map((pattern) => [pattern.id, pattern]));
  const drawn = drawnDocument(doc);
  let layerIndex = 0;
  // A group with an opacity or a blend mode is painted as a whole, which is what an isolated SVG group does.
  const paintAll = (items: Painted[]): string => items.map((item) => isPaintedGroup(item)
    ? `<g opacity="${item.group.opacity}" style="isolation:isolate;mix-blend-mode:${item.group.blend === "source-over" ? "normal" : item.group.blend}">${paintAll(item.items)}</g>`
    : svgLayer(item, layerIndex++, patterns, measure)).join("\n");
  const shapes = paintAll(paintedTree(drawn.layers.filter((l) => l.visible && !l.guide), drawn.groups));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}"><rect width="100%" height="100%" fill="${doc.background}"/>${shapes}</svg>`;
}

function svgLayer(l: Layer, layerIndex: number | string, patterns: Map<string, PatternDefinition>, measure?: TextMeasurement): string {
      if (l.dimension) return dimensionSvg(l, measure, layerIndex);
      // A gradient mesh is written as its facets on the page, each in the colour at its middle.
      if (l.gradientMesh) return `<g opacity="${l.opacity}">${meshFacets(l, 6).map((f) => `<polygon points="${f.points.map((p) => `${Math.round(p.x * 100) / 100},${Math.round(p.y * 100) / 100}`).join(" ")}" ${svgPaint("fill", f.color)} ${svgPaint("stroke", f.color)} stroke-width="0.5"/>`).join("")}</g>`;
      const paint = svgFill(l, layerIndex, patterns, measure);
      const style = `${l.kind === "path" && !l.curves?.some((p) => p.closed) ? svgPaint("fill", "none") : paint.fill} ${svgStroke(l)}`;
      let content = "";
      if (l.kind === "rectangle")
        content = `<rect width="${l.width}" height="${l.height}" ${style}/>`;
      if (l.kind === "ellipse")
        content = `<ellipse cx="${l.width / 2}" cy="${l.height / 2}" rx="${l.width / 2}" ry="${l.height / 2}" ${style}/>`;
      if (["rectangle", "ellipse"].includes(l.kind) && l.strokeStyle?.alignment && l.strokeStyle.alignment !== "center") {
        const shape = (attributes: string) => l.kind === "rectangle"
          ? `<rect width="${l.width}" height="${l.height}" ${attributes}/>`
          : `<ellipse cx="${l.width / 2}" cy="${l.height / 2}" rx="${l.width / 2}" ry="${l.height / 2}" ${attributes}/>`;
        content = shape(`${paint.fill} stroke="none"`) + svgAlignedStroke(l, shape, layerIndex);
      }
      if (l.curves) {
        const projection = projectionCurves(l), drawnCurves = l.curves.filter((_, index) => !projection[index]);
        const projected = projection.some(Boolean)
          ? `<path d="${curveSvg(l.curves.filter((_, index) => projection[index]))}" fill="none" ${svgStroke(l)} stroke-dasharray="${projectionDash(l.strokeWidth).join(" ")}"/>`
          : "";
        const closed = drawnCurves.filter((path) => path.closed);
        // A brushed path is written as the area its nib sweeps, filled with the stroke colour.
        const brushed = l.brushStroke && l.stroke !== "none" && l.strokeWidth > 0
          ? `<path d="${brushOutlineSvg(drawnCurves.flatMap((path) => brushOutline(path, l.brushStroke!, l.strokeWidth)))}" ${svgPaint("fill", l.stroke)} fill-rule="nonzero" stroke="none"/>`
          : null;
        content = brushed !== null
          ? (drawnCurves.length ? `<path d="${curveSvg(drawnCurves)}" ${paint.fill} fill-rule="evenodd" stroke="none"/>` : "") + brushed
          :
          // A fill paints every contour, open ones included, which is what filling means;
          // the stroke below keeps the ends of an open contour apart.
          (drawnCurves.length
            ? `<path d="${curveSvg(drawnCurves)}" ${paint.fill} fill-rule="evenodd" stroke="none"/>`
            : "") +
          (l.strokeStyle?.alignment && l.strokeStyle.alignment !== "center"
            ? (closed.length ? svgAlignedStroke(l, (attributes) => `<path d="${curveSvg(closed)}" ${attributes}/>`, layerIndex) : "") +
              `<path d="${curveSvg(drawnCurves.filter((path) => !path.closed))}" fill="none" ${svgStroke(l)}/>`
            : `<path d="${curveSvg(drawnCurves)}" fill="none" ${svgStroke(l)}/>`) + projected;
      } else if (l.kind === "path")
        content = `<polyline points="${l.points.map((p) => `${p.x},${p.y}`).join(" ")}" ${style}/>`;
      if (l.kind === "text")
        content = `<text y="${l.fontSize}" font-size="${l.fontSize}" font-family="sans-serif" ${style}>${l.text
          .split("\n")
          .map(
            (line, i) =>
              `<tspan x="0" dy="${i ? l.fontSize * 1.2 : 0}">${escapeXml(line)}</tspan>`,
          )
          .join("")}</text>`;
      if (l.kind === "text" && (l.textLayout || l.typography)) {
        const layout = layoutText(l, measure), type = layout.typography;
        const clipId = `text-frame-${layerIndex}`;
        const clipping = l.textLayout ? `<defs><clipPath id="${clipId}"><rect width="${layout.width}" height="${layout.height}"/></clipPath></defs>` : "";
        const glyphs = layout.lines.map((line) => line.glyphs.map((glyph) =>
          `<tspan x="${glyph.x / type.horizontalScale}" y="${line.y / type.verticalScale}">${escapeXml(glyph.text)}</tspan>`).join("")).join("");
        const decoration = type.decoration === "none" || (l.fill === "none" && (l.stroke === "none" || l.strokeWidth <= 0)) ? "" : layout.lines.map((line) => {
          const offset = type.decoration === "underline" ? layout.fontSize * 0.12 : -layout.fontSize * 0.3;
          return `<rect x="${line.x}" y="${line.y + offset * type.verticalScale}" width="${line.width}" height="${Math.max(1, layout.fontSize / 16) * type.verticalScale}" ${svgPaint("fill", l.fill === "none" ? l.stroke : l.fill)}/>`;
        }).join("");
        content = `${clipping}<g${l.textLayout ? ` clip-path="url(#${clipId})"` : ""}><text xml:space="preserve" font-size="${layout.fontSize}" font-family="${escapeXml(type.fontFamily)}" font-weight="${type.fontWeight}" font-style="${type.fontStyle}" transform="scale(${type.horizontalScale} ${type.verticalScale})" ${style}>${glyphs}</text>${decoration}</g>`;
      }
      if (l.kind === "image")
        content = `<image width="${l.width}" height="${l.height}" href="${escapeXml(l.source)}" style="filter:brightness(${l.adjustments.brightness}%) contrast(${l.adjustments.contrast}%) saturate(${l.adjustments.saturation}%) blur(${l.adjustments.blur}px)"/>`;
      if (!l.brushStroke) content += pathLineEnds(l).map(end => endingSvg(end.point, end.direction, end.style, l.stroke, l.strokeWidth)).join("");
      const blend = l.blend === "source-over" ? "normal" : l.blend;
      return `<g transform="translate(${l.x} ${l.y}) rotate(${l.rotation} ${l.width / 2} ${l.height / 2})${l.skewX ? ` translate(${l.width / 2} ${l.height / 2}) skewX(${l.skewX}) translate(${-l.width / 2} ${-l.height / 2})` : ""}${l.flipX || l.flipY ? ` translate(${l.flipX ? l.width : 0} ${l.flipY ? l.height : 0}) scale(${l.flipX ? -1 : 1} ${l.flipY ? -1 : 1})` : ""}" opacity="${l.opacity}" style="mix-blend-mode:${blend}">${paint.defs}${content}</g>`;
}

function endingSvg(point: Point, direction: Point, style: import("./line-endings").LineEnd, paint: string, width: number, spread?: number): string {
  if (paint === "none" || width <= 0) return "";
  const g = lineEndGeometry(point, direction, style, spread);
  const stroke = `${svgPaint("stroke", paint)} stroke-width="${width}" stroke-linejoin="round"`;
  if (g.circle) return `<circle cx="${g.circle.center.x}" cy="${g.circle.center.y}" r="${g.circle.radius}" ${svgPaint("fill", paint)}/>`;
  return (g.segments ?? [g.points]).filter(p => p.length).map(points => `<${g.closed ? "polygon" : "polyline"} points="${points.map(p => `${p.x},${p.y}`).join(" ")}" ${svgPaint("fill", g.closed ? paint : "none")} ${stroke}/>`).join("");
}
function dimensionSvg(layer: Layer, measure: TextMeasurement | undefined, index: number | string): string {
  const d = dimensionGeometry(layer, measure), meta = layer.dimension!;
  let content = d.lines.map(line => `<path d="M${line.a.x} ${line.a.y} L${line.b.x} ${line.b.y}" fill="none" ${svgPaint("stroke", line.extension ? meta.extension.stroke : layer.stroke)} stroke-width="${line.extension ? meta.extension.strokeWidth : layer.strokeWidth}"/>`).join("");
  if (d.arc) { const a = d.arc, start = {x:a.center.x + a.radius*Math.cos(a.startAngle),y:a.center.y+a.radius*Math.sin(a.startAngle)}, end = {x:a.center.x+a.radius*Math.cos(a.endAngle),y:a.center.y+a.radius*Math.sin(a.endAngle)};
    content += `<path d="M${start.x} ${start.y} A${a.radius} ${a.radius} 0 0 ${a.endAngle > a.startAngle ? 1 : 0} ${end.x} ${end.y}" fill="none" ${svgPaint("stroke",layer.stroke)} stroke-width="${layer.strokeWidth}"/>`; }
  content += d.ends.map(end => endingSvg(end.point,end.direction,end.style,layer.stroke,layer.strokeWidth,end.spread)).join("");
  const layout = dimensionLabelLayout(layer,d.text,measure), type=layout.typography;
  const decoration = type.decoration === "none" ? "" : layout.lines.map(line => `<rect x="${line.x/type.horizontalScale}" y="${line.y/type.verticalScale+(type.decoration === "underline" ? layout.fontSize*.12 : -layout.fontSize*.3)}" width="${line.width/type.horizontalScale}" height="${Math.max(1,layout.fontSize/16)}" ${svgPaint("fill",layer.fill)}/>`).join("");
  const clipId=`dimension-label-${index}`;
  const clip=layer.textLayout ? `<defs><clipPath id="${clipId}"><rect x="0" y="0" width="${layout.width}" height="${layout.height}"/></clipPath></defs>` : "";
  content += `<g transform="translate(${d.labelPosition.x} ${d.labelPosition.y}) rotate(${d.labelAngle*180/Math.PI}) translate(${-layout.width/2} ${-layout.height/2})">${clip}<g${layer.textLayout ? ` clip-path="url(#${clipId})"` : ""}><g transform="scale(${type.horizontalScale} ${type.verticalScale})"><text font-family="${escapeXml(type.fontFamily)}" font-size="${layout.fontSize}" font-weight="${type.fontWeight}" font-style="${type.fontStyle}" ${svgPaint("fill",layer.fill)}>${layout.lines.map(line=>line.glyphs.map(g=>`<tspan x="${g.x/type.horizontalScale}" y="${line.y/type.verticalScale}">${escapeXml(g.text)}</tspan>`).join("")).join("")}</text>${decoration}</g></g></g>`;
  content = content.replace(/<(path|polygon|polyline|circle|text|rect)(?=[ >])/g, `<$1 opacity="${layer.opacity}"`);
  return `<g stroke-linecap="${layer.strokeStyle?.cap ?? "butt"}" stroke-linejoin="${layer.strokeStyle?.join ?? "miter"}" style="mix-blend-mode:${layer.blend === "source-over" ? "normal" : layer.blend}">${content}</g>`;
}
