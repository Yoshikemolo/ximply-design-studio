import { type Layer } from "./document";
import { heldLayers } from "./collapsed-group";
import { worldPoint } from "./curves";
import { MAX_RASTER_PIXELS, MAX_RASTER_SIDE, PAGE_PPI, paintArea, type Box } from "./rasterize";

/**
 * Pictures larger than what an image model paints (FEAT-0029, SC-0162): which surfaces cover
 * them, and how the pieces are joined. The editor asks for each piece and these functions, which
 * know nothing of the browser or the provider, decide where it goes.
 */
export type SurfaceSize = "1024x1024" | "1536x1024" | "1024x1536";
export interface Surface { size: SurfaceSize; width: number; height: number }
/** The surfaces every model of the pools accepts, so a piece never depends on which one answers. */
export const SURFACES: readonly Surface[] = [
  { size: "1024x1024", width: 1024, height: 1024 },
  { size: "1536x1024", width: 1536, height: 1024 },
  { size: "1024x1536", width: 1024, height: 1536 },
];
/** Pixels two neighbouring pieces share at least, and the width over which one fades into the other. */
export const TILE_OVERLAP = 128;
const FADE = 64;

/** Straight RGBA pixels, as a canvas gives them. */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray }

/** Detail of a bitmap result: what the model gives, the pixels of the pictures, or a resolution. */
export type AgentDetail = "auto" | "model" | 150 | 300;
export const AGENT_DETAILS: readonly { detail: AgentDetail; title: string }[] = [
  { detail: "auto", title: "Automatic" },
  { detail: "model", title: "Size of the model" },
  { detail: 150, title: "150 ppi" },
  { detail: 300, title: "300 ppi" },
];

/** The surface whose shape is closest to a size. */
export function surfaceFor(width: number, height: number): Surface {
  const shape = Math.log(width / height);
  const away = (surface: Surface) => Math.abs(Math.log(surface.width / surface.height) - shape);
  return SURFACES.reduce((best, surface) => (away(surface) < away(best) ? surface : best));
}
/** Whether one surface is enough for a size. */
export function fitsSurface(width: number, height: number): boolean {
  return SURFACES.some((surface) => width <= surface.width && height <= surface.height);
}
/** Where a picture sits inside a surface when it is shown whole and centred. */
export function containBox(width: number, height: number, surface: { width: number; height: number }): Box {
  const scale = Math.min(surface.width / width, surface.height / height);
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  return { x: Math.floor((surface.width - w) / 2), y: Math.floor((surface.height - h) / 2), width: w, height: h };
}

export interface Tile { column: number; row: number; x: number; y: number; /** Pixels shared with the piece on the left and above. */ left: number; top: number }
export interface TileGrid { surface: Surface; columns: number; rows: number; tiles: Tile[] }

/** The positions of pieces of one length along a side: evenly spread, and centred when one is enough. */
function positions(side: number, piece: number): number[] {
  if (side <= piece) return [Math.floor((side - piece) / 2)];
  const count = Math.ceil((side - TILE_OVERLAP) / (piece - TILE_OVERLAP));
  return Array.from({ length: count }, (_, index) => Math.round((index * (side - piece)) / (count - 1)));
}
/** Covers a picture with the fewest pieces of one surface, row by row. */
export function tileGrid(width: number, height: number): TileGrid {
  const grids = SURFACES.map((surface) => ({ surface, xs: positions(width, surface.width), ys: positions(height, surface.height) }));
  const { surface, xs, ys } = grids.reduce((best, grid) => (grid.xs.length * grid.ys.length < best.xs.length * best.ys.length ? grid : best));
  const tiles = ys.flatMap((y, row) => xs.map((x, column) => ({ column, row, x, y,
    left: column ? xs[column - 1] + surface.width - x : 0, top: row ? ys[row - 1] + surface.height - y : 0 })));
  return { surface, columns: xs.length, rows: ys.length, tiles };
}
/** The requests a picture of this size takes: its pieces, after one whole picture that they follow. */
export function requestsFor(width: number, height: number, guided: boolean): number {
  return fitsSurface(width, height) ? 1 : tileGrid(width, height).tiles.length + (guided ? 1 : 0);
}

export function emptyPixels(width: number, height: number): Pixels {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}
/** Copies a box out of a picture; what lies past its edges is transparent. */
export function cropPicture(source: Pixels, box: Box): Pixels {
  const result = emptyPixels(box.width, box.height);
  const left = Math.max(0, box.x), right = Math.min(source.width, box.x + box.width);
  if (right <= left) return result;
  for (let y = Math.max(0, box.y); y < Math.min(source.height, box.y + box.height); y++) {
    const from = (y * source.width + left) * 4;
    result.data.set(source.data.subarray(from, from + (right - left) * 4), ((y - box.y) * box.width + left - box.x) * 4);
  }
  return result;
}
/** Lays a picture over an empty one, for the margins of a surface or the rest of a page. */
export function placePicture(source: Pixels, width: number, height: number, x: number, y: number): Pixels {
  return cropPicture(source, { x: -x, y: -y, width, height });
}
export function isBlank(picture: Pixels): boolean {
  for (let at = 3; at < picture.data.length; at += 4) if (picture.data[at] >= 8) return false;
  return true;
}
/** Whether enough of a picture is see-through for it to be a choice, and not the softness of an edge. */
export function seeThrough(picture: Pixels): boolean {
  let count = 0;
  const enough = picture.width * picture.height * 0.002;
  for (let at = 3; at < picture.data.length; at += 4) if (picture.data[at] < 128 && ++count > enough) return true;
  return false;
}
/** Fills what is see-through with a colour, as a page shows it. */
export function flatten(picture: Pixels, [r, g, b]: readonly number[]): Pixels {
  const data = new Uint8ClampedArray(picture.data);
  for (let at = 0; at < data.length; at += 4) {
    const a = data[at + 3] / 255;
    data[at] = data[at] * a + r * (1 - a); data[at + 1] = data[at + 1] * a + g * (1 - a); data[at + 2] = data[at + 2] * a + b * (1 - a); data[at + 3] = 255;
  }
  return { ...picture, data };
}

/**
 * Moves the colours of a piece to the average of what it was made from, since a model answers
 * each request with a slightly different tone and the joints would show it. Changes in place.
 */
export function matchTone(piece: Pixels, reference: Pixels, limit = 40): void {
  const shift = [0, 0, 0];
  let count = 0;
  for (let at = 0; at < piece.data.length; at += 4) {
    if (piece.data[at + 3] < 200 || reference.data[at + 3] < 200) continue;
    count++;
    for (let channel = 0; channel < 3; channel++) shift[channel] += reference.data[at + channel] - piece.data[at + channel];
  }
  if (count < (piece.width * piece.height) / 200) return;
  const move = shift.map((total) => Math.max(-limit, Math.min(limit, total / count)));
  for (let at = 0; at < piece.data.length; at += 4) for (let channel = 0; channel < 3; channel++) piece.data[at + channel] += move[channel];
}

/** How much of a piece shows at a distance from the side it shares: the fade sits in the middle of the shared part. */
function weight(distance: number, shared: number): number {
  if (!shared) return 1;
  const fade = Math.min(shared, FADE), start = (shared - fade) / 2;
  return Math.max(0, Math.min(1, (distance + 0.5 - start) / fade));
}
/** Lays a piece on the picture, fading it into the pieces already there. Pieces go in the order of the grid. */
export function joinTile(target: Pixels, piece: Pixels, tile: Pick<Tile, "x" | "y" | "left" | "top">): void {
  const across = Array.from({ length: piece.width }, (_, x) => weight(x, tile.left));
  for (let y = Math.max(0, -tile.y); y < piece.height && y + tile.y < target.height; y++) {
    const down = weight(y, tile.top);
    for (let x = Math.max(0, -tile.x); x < piece.width && x + tile.x < target.width; x++) {
      const share = across[x] * down;
      if (share <= 0) continue;
      const from = (y * piece.width + x) * 4, to = ((y + tile.y) * target.width + x + tile.x) * 4;
      const a = (piece.data[from + 3] / 255) * share, b = (target.data[to + 3] / 255) * (1 - share), alpha = a + b;
      for (let channel = 0; channel < 3; channel++) {
        target.data[to + channel] = alpha > 0 ? (piece.data[from + channel] * a + target.data[to + channel] * b) / alpha : 0;
      }
      target.data[to + 3] = alpha * 255;
    }
  }
}

/** The pixel size of an embedded picture, read from its header: PNG or WebP, or null for others. */
export function pictureSize(source: string): { width: number; height: number } | null {
  const match = /^data:image\/(png|webp);base64,/.exec(source);
  if (!match) return null;
  let head: string;
  try { head = atob(source.slice(match[0].length, match[0].length + 64)); } catch { return null; }
  const byte = (at: number) => head.charCodeAt(at);
  let size = { width: 0, height: 0 };
  if (match[1] === "png" && head.slice(12, 16) === "IHDR") {
    const read = (at: number) => byte(at) * 2 ** 24 + (byte(at + 1) << 16) + (byte(at + 2) << 8) + byte(at + 3);
    size = { width: read(16), height: read(20) };
  } else if (head.slice(12, 16) === "VP8X") {
    size = { width: 1 + byte(24) + (byte(25) << 8) + (byte(26) << 16), height: 1 + byte(27) + (byte(28) << 8) + (byte(29) << 16) };
  } else if (head.slice(12, 16) === "VP8L") {
    size = { width: 1 + byte(21) + ((byte(22) & 63) << 8), height: 1 + (byte(22) >> 6) + (byte(23) << 2) + ((byte(24) & 15) << 10) };
  } else if (head.slice(12, 16) === "VP8 ") {
    size = { width: byte(26) + ((byte(27) & 63) << 8), height: byte(28) + ((byte(29) & 63) << 8) };
  }
  return size.width > 0 && size.height > 0 ? size : null;
}

/** The box the layers paint on the page, without the allowance a rasterization needs. */
export function visualBounds(layers: readonly Layer[]): Box {
  const points = layers.flatMap((layer) => {
    const pad = layer.stroke === "none" ? 0 : layer.strokeWidth / 2, box = { x: -pad, y: -pad, width: layer.width + pad * 2, height: layer.height + pad * 2 };
    return [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y }, { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height }].map((point) => worldPoint(layer, point));
  });
  const xs = points.map((point) => point.x), ys = points.map((point) => point.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
/** The highest resolution at which the layers can be drawn. */
export function largestPpi(layers: readonly Layer[]): number {
  const area = paintArea(layers);
  // A little under the limits, since the box is widened to whole pixels.
  const scale = Math.min((MAX_RASTER_SIDE - 2) / Math.max(area.width, area.height), Math.sqrt((MAX_RASTER_PIXELS * 0.99) / (area.width * area.height)));
  return Math.min(2400, scale * PAGE_PPI);
}
/**
 * The resolution of a result, or null when one answer of the model is what was asked for.
 * Automatic keeps the pixels of the pictures in the context, and doubles them to rescale, so a
 * drawing without pictures costs one request, as always.
 */
export function detailPpi(detail: AgentDetail, layers: readonly Layer[], rescale: boolean): number | null {
  if (detail === "model" || !layers.length) return null;
  if (typeof detail === "number") return detail;
  const densities = heldLayers(layers).filter((layer) => layer.kind === "image").map((layer) => (pictureSize(layer.source)?.width ?? 0) / layer.width);
  const density = Math.max(0, ...densities) * (rescale ? 2 : 1);
  return density > 0 ? Math.max(1, Math.min(density * PAGE_PPI, largestPpi(layers))) : null;
}

/**
 * The objects a person sees as separate: each group, or each layer outside the groups. A group
 * that holds everything is looked into, because it is what the person selected.
 */
export function separateUnits(layers: readonly Layer[]): Layer[][] {
  if (layers.length < 2) return layers.map((layer) => [layer]);
  let depth = 0;
  while (layers.every((layer) => layer.groupPath?.[depth] !== undefined && layer.groupPath[depth] === layers[0].groupPath![depth])) depth++;
  const units = new Map<string, Layer[]>();
  for (const layer of layers) {
    const group = layer.groupPath?.[depth], key = group === undefined ? "layer " + layer.id : "group " + group;
    units.set(key, [...(units.get(key) ?? []), layer]);
  }
  return [...units.values()];
}

/** A picture over another of the same size, so that a solid piece never gets holes. */
export function layOver(top: Pixels, below: Pixels): Pixels {
  const result = { width: below.width, height: below.height, data: new Uint8ClampedArray(below.data) };
  for (let at = 0; at < result.data.length; at += 4) {
    const a = top.data[at + 3] / 255, b = (below.data[at + 3] / 255) * (1 - a), alpha = a + b;
    if (!alpha) continue;
    for (let channel = 0; channel < 3; channel++) result.data[at + channel] = (top.data[at + channel] * a + below.data[at + channel] * b) / alpha;
    result.data[at + 3] = alpha * 255;
  }
  return result;
}
