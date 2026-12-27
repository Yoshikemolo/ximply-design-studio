import type { Layer, Point } from "./document";
import type { Outline3D } from "./scene3d";
import { type CurvePath, flatten, worldPoint } from "./curves";
import { layerContours } from "./selection-area";

/** Drawings of the page as the start of 3D pieces: outlines to thicken, profiles to turn and paths to follow (ADR-0043). */
export interface DrawingScale {
  /** The middle of the drawing on the page, which becomes the insertion point. */
  x: number;
  y: number;
  /** Metres for each pixel of the page. */
  scale: number;
}
interface Contour { points: Point[]; closed: boolean }
const CLOSE = 0.01;

/** Whether a segment runs straight from one anchor to the next: its handles lie on the line between them. */
function straight(a: Point, out: Point, into: Point, b: Point): boolean {
  const dx = b.x - a.x, dy = b.y - a.y, size = Math.hypot(dx, dy);
  if (size <= CLOSE) return false;
  return [out, into].every((p) => {
    const along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / size, off = ((p.x - a.x) * dy - (p.y - a.y) * dx) / size;
    return Math.abs(off) <= CLOSE && along >= -CLOSE && along <= size + CLOSE;
  });
}
/** The points of a path: those of its curves, and only the anchors where it runs straight, so that a piece gets no faces it does not need. */
function sampled(path: CurvePath): Point[] {
  const { nodes, closed } = path, points: Point[] = nodes.length ? [nodes[0].point] : [];
  for (let i = 0; i < (closed ? nodes.length : nodes.length - 1); i++) {
    const a = nodes[i], b = nodes[(i + 1) % nodes.length];
    if (straight(a.point, a.outgoing, b.incoming, b.point)) points.push(b.point); else points.push(...flatten({ nodes: [a, b], closed: false }).slice(1));
  }
  return points;
}
/** `dense` keeps points along straight stretches too, for the paths of tubes, which are rounded between their points. */
function contoursOf(layers: readonly Layer[], dense = false): Contour[] {
  const contours = (layer: Layer): Contour[] => layer.curves && !dense ? layer.curves.map((path) => ({ points: sampled(path).map((p) => worldPoint(layer, p)), closed: path.closed })) : layerContours(layer);
  return layers.filter((layer) => ["rectangle", "ellipse", "path"].includes(layer.kind) && !layer.guide && !layer.dimension && !layer.collapsed).flatMap(contours).map(({ points, closed }) => {
    const clean = points.filter((point, index) => !index || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) > CLOSE);
    const first = clean[0], last = clean.at(-1);
    const meets = clean.length > 3 && Math.hypot(first.x - last!.x, first.y - last!.y) <= CLOSE;
    return { points: meets ? clean.slice(0, -1) : clean, closed: closed || meets };
  }).filter((contour) => contour.points.length > 1);
}
/** Makes the longest side of a drawing measure this many metres. */
export function drawingScale(layers: readonly Layer[], size = 1): DrawingScale | null {
  const points = contoursOf(layers).flatMap((contour) => contour.points);
  if (!points.length) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y } of points) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  return { x: (left + right) / 2, y: (top + bottom) / 2, scale: size / Math.max(1e-6, right - left, bottom - top) };
}
const placed = (points: readonly Point[], { x, y, scale }: DrawingScale) => points.map((point) => ({ x: (point.x - x) * scale, y: (y - point.y) * scale }));
const area = (points: readonly Point[]) => points.reduce((sum, p, i) => { const q = points[(i + 1) % points.length]; return sum + p.x * q.y - q.x * p.y; }, 0) / 2;
function contains(outline: readonly Point[], { x, y }: Point): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i], b = outline[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/**
 * The closed outlines of a drawing with their holes: one inside another is a hole, and one
 * inside a hole is solid again, which is how the page fills them.
 */
export function drawingOutlines(layers: readonly Layer[], place: DrawingScale): Outline3D[] {
  const rings = contoursOf(layers).filter((contour) => contour.closed && contour.points.length > 2).map((contour) => placed(contour.points, place)).filter((points) => Math.abs(area(points)) > 1e-9)
    .sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
  const holders = rings.map((ring, index) => rings.slice(0, index).flatMap((other, at) => (contains(other, ring[0]) ? [at] : [])));
  const flat = (points: readonly Point[]) => points.flatMap((point) => [point.x, point.y]);
  return rings.flatMap((ring, index) => holders[index].length % 2 ? [] : [{
    points: flat(area(ring) > 0 ? ring : [...ring].reverse()),
    // Its holes are the rings just inside it: those whose innermost holder it is.
    holes: rings.flatMap((other, at) => (holders[at].length === holders[index].length + 1 && holders[at].includes(index) ? [flat(area(other) < 0 ? other : [...other].reverse())] : [])),
  }]);
}
export type TurnAxis = "left" | "middle" | "right";
/** The first contour as a profile about an upright axis at one edge of the drawing, or in its middle. */
export function drawingProfile(layers: readonly Layer[], place: DrawingScale, axis: TurnAxis): number[] | null {
  const [contour] = contoursOf(layers);
  if (!contour) return null;
  const points = placed(contour.points, place), xs = points.map((point) => point.x), low = Math.min(...xs), high = Math.max(...xs);
  const at = axis === "left" ? low : axis === "right" ? high : (low + high) / 2;
  const side = points.map((point) => ({ x: axis === "right" ? at - point.x : point.x - at, y: point.y }));
  // About its middle, only the right half turns: both would make the same body twice.
  const half = axis === "middle" ? rightHalf(side, contour.closed) : contour.closed ? [...side, side[0]] : side;
  return half.length > 1 ? half.flatMap((point) => [Math.max(0, point.x), point.y]) : null;
}
function rightHalf(points: readonly Point[], closed: boolean): Point[] {
  const all = closed ? [...points, points[0]] : points, runs: Point[][] = [[]];
  all.forEach((point, index) => {
    const before = all[index - 1];
    if (before && before.x < 0 !== point.x < 0) {
      const crossing = { x: 0, y: before.y + ((point.y - before.y) * -before.x) / (point.x - before.x) };
      if (before.x >= 0) { runs.at(-1)!.push(crossing); runs.push([]); } else runs.at(-1)!.push(crossing);
    }
    if (point.x >= 0) runs.at(-1)!.push(point);
  });
  // A closed contour that starts on the right comes back as two runs of the same half.
  const whole = runs.filter((run) => run.length);
  if (closed && whole.length === 2 && points[0].x >= 0) return [...whole[1], ...whole[0].slice(1)];
  return whole.sort((a, b) => b.length - a.length)[0] ?? [];
}
/** The first contour as a path in space, standing as it is drawn. */
export function drawingPath(layers: readonly Layer[], place: DrawingScale, limit = 400): { path: number[]; closed: boolean } | null {
  const [contour] = contoursOf(layers, true);
  if (!contour) return null;
  const points = placed(contour.points, place), step = Math.max(1, Math.ceil(points.length / limit));
  const kept = points.filter((_, index) => index % step === 0 || (!contour.closed && index === points.length - 1));
  return { path: kept.flatMap((point) => [point.x, point.y, 0]), closed: contour.closed };
}
