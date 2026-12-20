import { describe, expect, it } from 'vitest';
import { newLayer, type Layer } from '../src/document';
import { worldPoint } from '../src/curves';
import { emptyPixels, type Pixels } from '../src/agent-surfaces';
import { areaBetween, cropPiece, dividePicture, dragCropHandle, moveCropArea, nearestEdge, pictureCrossing, pieceFrame, pixelArea } from '../src/cut-picture';

/** Every pixel has a colour of its own, so a moved or mixed one is noticed. */
function marked(width: number, height: number): Pixels {
  const picture = emptyPixels(width, height);
  for (let at = 0; at < width * height; at++) picture.data.set([at % 251, (at * 7) % 253, (at * 13) % 255, 40 + (at % 200)], at * 4);
  return picture;
}
const size = { width: 100, height: 60 };

describe('the line of a cut on a picture', () => {
  it('needs to go in one side and out of another', () => {
    expect(pictureCrossing(size, { x: -10, y: 30 }, { x: 120, y: 30 })).toEqual([{ x: 0, y: 30 }, { x: 100, y: 30 }]);
    expect(pictureCrossing(size, { x: -10, y: 30 }, { x: 50, y: 30 })).toBeNull();
    expect(pictureCrossing(size, { x: 20, y: 20 }, { x: 80, y: 40 })).toBeNull();
    expect(pictureCrossing(size, { x: -10, y: 80 }, { x: 120, y: 80 })).toBeNull();
    expect(pictureCrossing(size, { x: 40, y: 40 }, { x: 40, y: 40 })).toBeNull();
  });
  it('finds the nearest point of the edge from inside and from outside', () => {
    expect(nearestEdge(size, { x: 50, y: 4 })).toEqual({ point: { x: 50, y: 0 }, distance: 4 });
    expect(nearestEdge(size, { x: 103, y: 30 })).toEqual({ point: { x: 100, y: 30 }, distance: 3 });
  });
});

describe('dividing the pixels', () => {
  for (const [name, from, to] of [
    ['upright', { x: 5, y: 0 }, { x: 5, y: 9 }], ['level', { x: 0, y: 3 }, { x: 12, y: 3 }],
    ['slanted', { x: 2, y: 0 }, { x: 10, y: 9 }], ['backwards', { x: 12, y: 9 }, { x: 0, y: 0 }],
  ] as const) it(`gives each pixel unchanged to exactly one piece: ${name}`, () => {
    const source = marked(12, 9), pieces = dividePicture(source, from, to)!;
    const again = emptyPixels(12, 9), count = new Uint8Array(12 * 9);
    for (const { picture, box } of pieces) for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
      const pixel = picture.data.subarray((y * box.width + x) * 4, (y * box.width + x) * 4 + 4);
      if (!pixel[3]) continue;
      const at = (y + box.y) * 12 + x + box.x;
      count[at]++;
      again.data.set(pixel, at * 4);
    }
    expect([...count].every((times) => times === 1)).toBe(true);
    expect(again.data).toEqual(source.data);
  });
  it('trims each piece to its own side', () => {
    const boxes = dividePicture(marked(12, 9), { x: 5, y: 0 }, { x: 5, y: 9 })!.map((piece) => piece.box).sort((a, b) => a.x - b.x);
    expect(boxes).toEqual([{ x: 0, y: 0, width: 5, height: 9 }, { x: 5, y: 0, width: 7, height: 9 }]);
  });
  it('refuses a cut with nothing to see on one side', () => {
    const source = marked(12, 9);
    for (let y = 0; y < 9; y++) for (let x = 0; x < 5; x++) source.data[(y * 12 + x) * 4 + 3] = 0;
    expect(dividePicture(source, { x: 5, y: 0 }, { x: 5, y: 9 })).toBeNull();
    expect(dividePicture(marked(12, 9), { x: 0, y: 0 }, { x: 0, y: 9 })).toBeNull();
  });
});

describe('cropping the pixels', () => {
  it('takes whole pixels, and one at least', () => {
    expect(pixelArea(size, { width: 200, height: 120 }, { x: 10.2, y: 5, width: 50, height: 20 })).toEqual({ x: 20, y: 10, width: 100, height: 40 });
    expect(pixelArea(size, { width: 10, height: 6 }, { x: 99.9, y: 59.9, width: 0.1, height: 0.1 })).toEqual({ x: 9, y: 5, width: 1, height: 1 });
  });
  it('keeps those pixels as they were, and refuses an empty area', () => {
    const source = marked(12, 9), { picture } = cropPiece(source, { x: 2, y: 3, width: 4, height: 2 })!;
    expect(picture.width).toBe(4);
    expect([...picture.data.slice(0, 16)]).toEqual([...source.data.slice((3 * 12 + 2) * 4, (3 * 12 + 6) * 4)]);
    expect(cropPiece(emptyPixels(12, 9), { x: 0, y: 0, width: 4, height: 4 })).toBeNull();
  });
});

describe('the place of a piece', () => {
  it('shows each corner where the whole picture showed it, turned, slanted and mirrored', () => {
    const layer: Layer = { ...newLayer('image', 'p', { x: 30, y: 40 }), width: 200, height: 90, rotation: 33, skewX: 12, flipX: true, flipY: true };
    const box = { x: 3, y: 2, width: 5, height: 4 }, piece = { ...layer, ...pieceFrame(layer, { width: 20, height: 10 }, box) };
    for (const [x, y] of [[0, 0], [5, 0], [0, 4], [5, 4]]) {
      const expected = worldPoint(layer, { x: (box.x + x) * 10, y: (box.y + y) * 9 }), found = worldPoint(piece, { x: x * 10, y: y * 9 });
      expect(found.x).toBeCloseTo(expected.x, 9);
      expect(found.y).toBeCloseTo(expected.y, 9);
    }
  });
});

describe('the area to keep', () => {
  it('stays inside the picture, also with fixed proportions', () => {
    expect(areaBetween(size, { x: 20, y: 10 }, { x: 500, y: -30 })).toEqual({ x: 20, y: 0, width: 80, height: 10 });
    expect(areaBetween(size, { x: 20, y: 10 }, { x: 90, y: 20 }, 1)).toEqual({ x: 20, y: 10, width: 50, height: 50 });
    expect(areaBetween(size, { x: 20, y: 10 }, { x: 0, y: 0 }, 1)).toEqual({ x: 10, y: 0, width: 10, height: 10 });
  });
  it('moves by its handles and as a whole', () => {
    const area = { x: 10, y: 10, width: 40, height: 20 };
    expect(dragCropHandle(size, area, 'e', { x: 70, y: 55 })).toEqual({ x: 10, y: 10, width: 60, height: 20 });
    expect(dragCropHandle(size, area, 'n', { x: 70, y: 4 })).toEqual({ x: 10, y: 4, width: 40, height: 26 });
    expect(dragCropHandle(size, area, 'nw', { x: 0, y: 5 })).toEqual({ x: 0, y: 5, width: 50, height: 25 });
    expect(dragCropHandle(size, area, 'se', { x: 70, y: 12 }, true)).toEqual({ x: 10, y: 10, width: 60, height: 30 });
    expect(moveCropArea(size, area, 500, -500)).toEqual({ x: 60, y: 0, width: 40, height: 20 });
  });
});
