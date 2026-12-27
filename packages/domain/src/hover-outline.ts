import type { Layer, Point } from "./document";
import type { CurvePath } from "./curves";
import { dimensionGeometry } from "./dimensions";
import { worldCurves } from "./distort";
import { layerContours } from "./selection-area";

/** What a press of a selection tool would take: an SVG outline in page coordinates and the anchors marked with a dot (SC-0189). */
export interface SelectionPreview { outline: string; dots: Point[] }

const at = (p: Point) => `${+p.x.toFixed(3)} ${+p.y.toFixed(3)}`;
/** Paths as SVG data, with their curves. */
export function curvesOutline(paths: readonly CurvePath[]): string {
  return paths.map(({ nodes, closed }) => {
    if (!nodes.length) return "";
    const joins = closed ? nodes.length : nodes.length - 1;
    return `M${at(nodes[0].point)}` + Array.from({ length: joins }, (_, i) => { const a = nodes[i], b = nodes[(i + 1) % nodes.length]; return `C${at(a.outgoing)} ${at(b.incoming)} ${at(b.point)}`; }).join("") + (closed ? "Z" : "");
  }).join("");
}
/** The outline of an object of any kind: its own paths, the lines of a dimension, or its box. */
export function layerOutline(layer: Layer): string {
  if (layer.dimension) return dimensionGeometry(layer).lines.map((line) => `M${at(line.a)}L${at(line.b)}`).join("");
  const held = layer.collapsed || layer.envelope || layer.gradientMesh, curves = held ? null : worldCurves(layer);
  if (curves) return curvesOutline(curves);
  // What is held inside an object is taken anywhere in its box, so the box is what is shown.
  const plain = held ? { ...layer, kind: "rectangle" as const, curves: undefined } : layer;
  return layerContours(plain).map(({ points, closed }) => points.map((p, i) => `${i ? "L" : "M"}${at(p)}`).join("") + (closed ? "Z" : "")).join("");
}
