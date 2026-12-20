import type { Layer, Point } from './document';
import { worldPoint } from './curves';
import type { Box } from './rasterize';
import { cropPicture, emptyPixels, type Pixels } from './agent-surfaces';

/**
 * Cutting a placed picture (SC-0165). A straight cut gives every pixel to the side its centre
 * is on, and a crop keeps a rectangle of whole pixels, so nothing is resampled and the pieces
 * together are the picture. Positions are in the box of the layer, which turns, slants and
 * mirrors with it.
 */
export interface PicturePiece { picture: Pixels; box: Box }

const EPSILON = 1e-9;

/** Where a cut enters and leaves the box of a picture, or null unless it goes right through it. */
export function pictureCrossing(size: { width: number; height: number }, from: Point, to: Point): [Point, Point] | null {
  const dx = to.x - from.x, dy = to.y - from.y;
  let enter = -Infinity, leave = Infinity;
  for (const [start, delta, length] of [[from.x, dx, size.width], [from.y, dy, size.height]]) {
    if (Math.abs(delta) < EPSILON) {
      if (start <= 0 || start >= length) return null;
      continue;
    }
    const a = -start / delta, b = (length - start) / delta;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  if (leave - enter < EPSILON || enter < -EPSILON || leave > 1 + EPSILON) return null;
  const at = (t: number) => ({ x: from.x + dx * t, y: from.y + dy * t });
  return [at(enter), at(leave)];
}
/** The point of the edge of a picture nearest to another one, and how far it is. */
export function nearestEdge(size: { width: number; height: number }, point: Point): { point: Point; distance: number } {
  const x = Math.max(0, Math.min(size.width, point.x)), y = Math.max(0, Math.min(size.height, point.y));
  const candidates = [{ x: 0, y }, { x: size.width, y }, { x, y: 0 }, { x, y: size.height }]
    .map((candidate) => ({ point: candidate, distance: Math.hypot(candidate.x - point.x, candidate.y - point.y) }));
  return candidates.reduce((best, candidate) => (candidate.distance < best.distance ? candidate : best));
}
/**
 * Divides a picture along the straight line through two points given in its own pixels. Null
 * when one side would have nothing to show.
 */
export function dividePicture(source: Pixels, from: Point, to: Point): [PicturePiece, PicturePiece] | null {
  const { width, height, data } = source;
  const sides = [0, 1].map(() => ({ left: width, top: height, right: -1, bottom: -1, seen: false }));
  const owner = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const which = (to.x - from.x) * (y + 0.5 - from.y) - (to.y - from.y) * (x + 0.5 - from.x) < 0 ? 0 : 1;
    const at = y * width + x, side = sides[which];
    owner[at] = which;
    if (x < side.left) side.left = x;
    if (x > side.right) side.right = x;
    if (y < side.top) side.top = y;
    if (y > side.bottom) side.bottom = y;
    if (data[at * 4 + 3]) side.seen = true;
  }
  if (!sides.every((side) => side.seen)) return null;
  const [first, second] = sides.map((side, which): PicturePiece => {
    const box = { x: side.left, y: side.top, width: side.right - side.left + 1, height: side.bottom - side.top + 1 };
    const picture = emptyPixels(box.width, box.height);
    for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
      const at = (y + box.y) * width + x + box.x;
      if (owner[at] === which) picture.data.set(data.subarray(at * 4, at * 4 + 4), (y * box.width + x) * 4);
    }
    return { picture, box };
  });
  return [first, second];
}
/** The whole pixels of a picture that an area of its layer covers, at least one each way. */
export function pixelArea(layer: { width: number; height: number }, source: { width: number; height: number }, area: Box): Box {
  const span = (start: number, length: number, size: number, pixels: number) => {
    const first = Math.max(0, Math.min(pixels - 1, Math.round((start / size) * pixels)));
    const last = Math.max(first + 1, Math.min(pixels, Math.round(((start + length) / size) * pixels)));
    return [first, last - first];
  };
  const [x, width] = span(area.x, area.width, layer.width, source.width);
  const [y, height] = span(area.y, area.height, layer.height, source.height);
  return { x, y, width, height };
}
/** Keeps a rectangle of a picture. Null when there is nothing to see in it. */
export function cropPiece(source: Pixels, box: Box): PicturePiece | null {
  const picture = cropPicture(source, box);
  for (let at = 3; at < picture.data.length; at += 4) if (picture.data[at]) return { picture, box };
  return null;
}
/** The frame that shows a box of pixels exactly where the whole picture showed it. */
export function pieceFrame(layer: Layer, source: { width: number; height: number }, box: Box): Box {
  const across = layer.width / source.width, down = layer.height / source.height;
  const width = box.width * across, height = box.height * down;
  // Turning, slanting and mirroring work about the centre, so the centre is what is placed.
  const centre = worldPoint(layer, { x: box.x * across + width / 2, y: box.y * down + height / 2 });
  return { x: centre.x - width / 2, y: centre.y - height / 2, width, height };
}

export type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
/** The corners and the middles of the sides of a crop area. */
export function cropHandles(area: Box): { id: CropHandle; x: number; y: number }[] {
  const { x, y } = area, right = x + area.width, bottom = y + area.height, middle = x + area.width / 2, centre = y + area.height / 2;
  return [
    { id: 'nw', x, y }, { id: 'n', x: middle, y }, { id: 'ne', x: right, y }, { id: 'e', x: right, y: centre },
    { id: 'se', x: right, y: bottom }, { id: 's', x: middle, y: bottom }, { id: 'sw', x, y: bottom }, { id: 'w', x, y: centre },
  ];
}
/**
 * The area between a fixed point and the pointer, kept inside the picture. With a ratio of
 * width to height it keeps that shape, as large as the pointer asks for and the picture allows.
 */
export function areaBetween(size: { width: number; height: number }, fixed: Point, pointer: Point, ratio?: number): Box {
  const limit = (value: number, most: number) => Math.max(0, Math.min(most, value));
  const a = { x: limit(fixed.x, size.width), y: limit(fixed.y, size.height) };
  let width = limit(pointer.x, size.width) - a.x, height = limit(pointer.y, size.height) - a.y;
  if (ratio) {
    const left = pointer.x < a.x, up = pointer.y < a.y;
    const most = Math.min(left ? a.x : size.width - a.x, (up ? a.y : size.height - a.y) * ratio);
    const across = Math.min(most, Math.max(Math.abs(width), Math.abs(height) * ratio));
    width = left ? -across : across;
    height = (up ? -across : across) / ratio;
  }
  return { x: Math.min(a.x, a.x + width), y: Math.min(a.y, a.y + height), width: Math.abs(width), height: Math.abs(height) };
}
/** Moves one handle of an area; a corner keeps the proportions when asked to. */
export function dragCropHandle(size: { width: number; height: number }, area: Box, handle: CropHandle, pointer: Point, proportional = false): Box {
  const right = area.x + area.width, bottom = area.y + area.height;
  const fixed = { x: handle.includes('w') ? right : area.x, y: handle.includes('n') ? bottom : area.y };
  if (handle.length === 2) return areaBetween(size, fixed, pointer, proportional && area.height > 0 ? area.width / area.height : undefined);
  const across = handle === 'e' || handle === 'w';
  return areaBetween(size, fixed, across ? { x: pointer.x, y: bottom } : { x: right, y: pointer.y });
}
/** Moves an area without changing its size or leaving the picture. */
export function moveCropArea(size: { width: number; height: number }, area: Box, dx: number, dy: number): Box {
  return { ...area, x: Math.max(0, Math.min(size.width - area.width, area.x + dx)), y: Math.max(0, Math.min(size.height - area.height, area.y + dy)) };
}
