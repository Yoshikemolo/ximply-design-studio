import type { Box } from "./rasterize";
import { cropPicture, type Pixels } from "./agent-surfaces";

/**
 * Cutting a picture into the illustrations it holds (FEAT-0029, SC-0163). The pixels are those of
 * the picture: the model only says what each illustration is and roughly where, and the see-through
 * areas decide the outline.
 */
export interface Sprite { picture: Pixels; box: Box; /** The index of the box it belongs to, or -1. */ named: number }

const VISIBLE = 16;
/** Empty cells between two shapes that still count as one illustration, such as the parts of a broken line. */
const REACH = 2;

/**
 * The colour of the sheet, when a picture has the same solid one all along its border. It is read a
 * little inside, since a picture drawn between two pixels has a half see-through edge.
 */
export function sheetColour(picture: Pixels, tolerance = 24): [number, number, number] | null {
  const { width, height, data } = picture, border: number[] = [], inset = Math.min(width, height) > 20 ? 2 : 0;
  for (let x = inset; x < width - inset; x++) border.push(inset * width + x, (height - 1 - inset) * width + x);
  for (let y = inset; y < height - inset; y++) border.push(y * width + inset, y * width + width - 1 - inset);
  const middle = (channel: number) => border.map((at) => data[at * 4 + channel]).sort((a, b) => a - b)[border.length >> 1];
  const colour: [number, number, number] = [middle(0), middle(1), middle(2)];
  const same = border.filter((at) => data[at * 4 + 3] > 250 && distance(data, at * 4, colour) <= tolerance).length;
  return same >= border.length * 0.97 ? colour : null;
}
function distance(data: Uint8ClampedArray, at: number, colour: readonly number[]): number {
  return Math.max(Math.abs(data[at] - colour[0]), Math.abs(data[at + 1] - colour[1]), Math.abs(data[at + 2] - colour[2]));
}

/**
 * Removes a plain sheet reached from the border, and takes its colour out of the soft edges. The
 * same colour inside an illustration stays, since it belongs to it.
 */
export function removeSheet(picture: Pixels, colour: readonly [number, number, number], tolerance = 24): Pixels {
  const { width, height } = picture, data = new Uint8ClampedArray(picture.data), sheet = new Uint8Array(width * height);
  const waiting: number[] = [];
  const reach = (at: number) => { if (!sheet[at] && (data[at * 4 + 3] < 128 || distance(data, at * 4, colour) <= tolerance)) { sheet[at] = 1; waiting.push(at); } };
  for (let x = 0; x < width; x++) { reach(x); reach((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { reach(y * width); reach(y * width + width - 1); }
  while (waiting.length) {
    const at = waiting.pop()!, x = at % width;
    if (x) reach(at - 1);
    if (x < width - 1) reach(at + 1);
    if (at >= width) reach(at - width);
    if (at < width * (height - 1)) reach(at + width);
  }
  for (let at = 0; at < sheet.length; at++) {
    if (sheet[at]) { data.fill(0, at * 4, at * 4 + 4); continue; }
    const x = at % width;
    if (!((x && sheet[at - 1]) || (x < width - 1 && sheet[at + 1]) || sheet[at - width] || sheet[at + width])) continue;
    const share = Math.min(1, distance(picture.data, at * 4, colour) / 96);
    for (let channel = 0; channel < 3; channel++) data[at * 4 + channel] = (picture.data[at * 4 + channel] - colour[channel] * (1 - share)) / share;
    data[at * 4 + 3] = picture.data[at * 4 + 3] * share;
  }
  return { width, height, data };
}

interface Island { cells: number[]; left: number; top: number; right: number; bottom: number }

/** The islands of visible cells; a cell is a small square of pixels, so that thin gaps do not split a shape. */
function islands(picture: Pixels, cell: number, columns: number, rows: number): Island[] {
  const visible = new Uint8Array(columns * rows);
  for (let y = 0; y < picture.height; y++) for (let x = 0; x < picture.width; x++) {
    if (picture.data[(y * picture.width + x) * 4 + 3] >= VISIBLE) visible[Math.floor(y / cell) * columns + Math.floor(x / cell)] = 1;
  }
  const found: Island[] = [];
  for (let start = 0; start < visible.length; start++) {
    if (visible[start] !== 1) continue;
    const island: Island = { cells: [start], left: columns, top: rows, right: 0, bottom: 0 };
    visible[start] = 2;
    for (let index = 0; index < island.cells.length; index++) {
      const at = island.cells[index], x = at % columns, y = (at - x) / columns;
      island.left = Math.min(island.left, x); island.right = Math.max(island.right, x + 1);
      island.top = Math.min(island.top, y); island.bottom = Math.max(island.bottom, y + 1);
      for (let dy = -REACH; dy <= REACH; dy++) for (let dx = -REACH; dx <= REACH; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= columns || ny >= rows || visible[ny * columns + nx] !== 1) continue;
        visible[ny * columns + nx] = 2;
        island.cells.push(ny * columns + nx);
      }
    }
    found.push(island);
  }
  return found;
}
/** The empty distance between two boxes, zero when they touch. */
function gap(a: Pick<Island, "left" | "top" | "right" | "bottom">, b: Pick<Island, "left" | "top" | "right" | "bottom">): number {
  return Math.hypot(Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom));
}

/**
 * The illustrations of a picture with see-through areas. With boxes, every island goes to the box
 * that holds most of it, and islands that hold several illustrations are shared between their
 * boxes; without them, islands a hair apart are one. Nothing visible is lost: specks go with the
 * nearest illustration. The sprites keep the order of the boxes, or go from top to bottom.
 */
export function cutSprites(picture: Pixels, boxes: readonly Box[] = []): Sprite[] {
  const cell = Math.max(1, Math.ceil(Math.max(picture.width, picture.height) / 1024));
  const columns = Math.ceil(picture.width / cell), rows = Math.ceil(picture.height / cell);
  const found = islands(picture, cell, columns, rows);
  if (!found.length) return [];
  const owner = new Int32Array(columns * rows).fill(-1);
  const areas = boxes.map((box) => ({ left: box.x / cell, top: box.y / cell, right: (box.x + box.width) / cell, bottom: (box.y + box.height) / cell }));
  let count = 0;
  const nearest = (at: number): number => {
    const x = (at % columns) + 0.5, y = Math.floor(at / columns) + 0.5, point = { left: x, right: x, top: y, bottom: y };
    let best = 0, least = Infinity;
    areas.forEach((area, index) => {
      // Inside several boxes the closest centre wins, measured in the size of each one.
      const away = gap(area, point) * 4 + Math.hypot((x - (area.left + area.right) / 2) / (area.right - area.left), (y - (area.top + area.bottom) / 2) / (area.bottom - area.top));
      if (away < least) { least = away; best = index; }
    });
    return best;
  };
  if (areas.length) {
    count = areas.length;
    for (const island of found) {
      const votes = new Array<number>(count).fill(0);
      const choices = island.cells.map((at) => { const index = nearest(at); votes[index]++; return index; });
      const first = votes.indexOf(Math.max(...votes));
      // An island that belongs to one box goes there whole, with whatever stands out of it.
      const shared = votes.filter((vote) => vote >= island.cells.length * 0.15).length > 1;
      island.cells.forEach((at, index) => { owner[at] = shared ? choices[index] : first; });
    }
  } else {
    const speck = Math.max(...found.map((island) => island.cells.length)) * 0.01;
    const large = found.filter((island) => island.cells.length >= speck);
    large.forEach((island, index) => { for (const at of island.cells) owner[at] = index; });
    count = large.length;
    for (const island of found) {
      if (island.cells.length >= speck) continue;
      const closest = large.reduce((best, other) => (gap(island, other) < gap(island, best) ? other : best));
      for (const at of island.cells) owner[at] = owner[closest.cells[0]];
    }
  }
  const sprites: Sprite[] = [];
  const bounds = Array.from({ length: count }, () => ({ left: Infinity, top: Infinity, right: 0, bottom: 0 }));
  for (let y = 0; y < picture.height; y++) for (let x = 0; x < picture.width; x++) {
    if (picture.data[(y * picture.width + x) * 4 + 3] === 0) continue;
    const id = owner[Math.floor(y / cell) * columns + Math.floor(x / cell)];
    if (id < 0) continue;
    const box = bounds[id];
    box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1);
  }
  bounds.forEach(({ left, top, right, bottom }, id) => {
    if (right <= left) return;
    const box = { x: left, y: top, width: right - left, height: bottom - top }, cut = cropPicture(picture, box);
    for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
      if (owner[Math.floor((y + top) / cell) * columns + Math.floor((x + left) / cell)] !== id) cut.data.fill(0, (y * box.width + x) * 4, (y * box.width + x) * 4 + 4);
    }
    sprites.push({ picture: cut, box, named: areas.length ? id : -1 });
  });
  return sprites;
}
/** Cuts the see-through margins of a picture, or returns null when nothing in it is visible. */
export function trimPicture(picture: Pixels): { picture: Pixels; box: Box } | null {
  let left = picture.width, top = picture.height, right = 0, bottom = 0;
  for (let y = 0; y < picture.height; y++) for (let x = 0; x < picture.width; x++) {
    if (picture.data[(y * picture.width + x) * 4 + 3] < VISIBLE) continue;
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (right <= left) return null;
  const box = { x: left, y: top, width: right - left, height: bottom - top };
  return { picture: box.width === picture.width && box.height === picture.height ? picture : cropPicture(picture, box), box };
}
