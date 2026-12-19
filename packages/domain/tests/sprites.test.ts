import { describe, expect, it } from 'vitest';
import { emptyPixels, type Pixels } from '../src/agent-surfaces';
import { cutSprites, removeSheet, sheetColour, trimPicture } from '../src/sprites';

/** A picture with solid boxes, on nothing or on a sheet. */
function scene(width: number, height: number, boxes: [number, number, number, number, number[]][], sheet?: number[]): Pixels {
  const picture = emptyPixels(width, height);
  if (sheet) for (let at = 0; at < width * height; at++) picture.data.set(sheet, at * 4);
  for (const [x, y, w, h, colour] of boxes) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) picture.data.set(colour, (j * width + i) * 4);
  return picture;
}
const RED = [200, 0, 0, 255], BLUE = [0, 0, 200, 255], WHITE = [255, 255, 255, 255];
const visible = (picture: Pixels) => picture.data.filter((_, at) => at % 4 === 3).filter(Boolean).length;
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe('cutting a picture into its illustrations (SC-0163)', () => {
  it('cuts each island with its own pixels and place, and see-through around it', () => {
    const sprites = cutSprites(scene(200, 100, [[10, 10, 30, 40, RED], [120, 20, 50, 60, BLUE]]));
    expect(sprites.map((sprite) => sprite.box)).toEqual([box(10, 10, 30, 40), box(120, 20, 50, 60)]);
    expect([...sprites[1].picture.data.slice(0, 4)]).toEqual(BLUE);
  });
  it('keeps the detached parts of an illustration together when a box says so, in the order of the boxes', () => {
    const picture = scene(300, 100, [[10, 40, 30, 50, RED], [20, 5, 8, 8, RED], [200, 40, 30, 50, BLUE]]);
    const sprites = cutSprites(picture, [box(190, 30, 50, 70), box(5, 0, 50, 95)]);
    expect(sprites.map((sprite) => [sprite.named, sprite.box])).toEqual([[0, box(200, 40, 30, 50)], [1, box(10, 5, 30, 85)]]);
  });
  it('leaves nothing of a neighbour inside the box of another', () => {
    // The thin blue bar reaches into the bounds of the L-shaped red one.
    const picture = scene(200, 200, [[10, 10, 20, 150, RED], [10, 140, 150, 20, RED], [60, 20, 60, 60, BLUE]]);
    const [red, blue] = cutSprites(picture);
    expect(red.box).toEqual(box(10, 10, 150, 150));
    expect(visible(red.picture)).toBe(20 * 150 + 130 * 20);
    expect(visible(blue.picture)).toBe(3600);
  });
  it('shares an island between boxes when illustrations touch', () => {
    const sprites = cutSprites(scene(200, 60, [[0, 0, 100, 60, RED], [100, 0, 100, 60, BLUE]]), [box(0, 0, 100, 60), box(100, 0, 100, 60)]);
    expect(sprites.map((sprite) => sprite.box)).toEqual([box(0, 0, 100, 60), box(100, 0, 100, 60)]);
  });
  it('loses nothing visible: specks go with the nearest illustration', () => {
    const picture = scene(400, 100, [[10, 10, 60, 60, RED], [80, 30, 2, 2, RED], [300, 10, 60, 60, BLUE]]);
    for (const sprites of [cutSprites(picture), cutSprites(picture, [box(0, 0, 75, 80), box(290, 0, 80, 80)])]) {
      expect(sprites).toHaveLength(2);
      expect(sprites.reduce((sum, sprite) => sum + visible(sprite.picture), 0)).toBe(visible(picture));
    }
  });
  it('finds nothing in an empty picture, and works on a large one', () => {
    expect(cutSprites(emptyPixels(10, 10))).toEqual([]);
    expect(cutSprites(scene(2500, 900, [[0, 0, 700, 800, RED], [1500, 100, 900, 700, BLUE]])).map((sprite) => sprite.box)).toEqual([box(0, 0, 700, 800), box(1500, 100, 900, 700)]);
  });
});

describe('a plain sheet behind the illustrations (SC-0163)', () => {
  it('is removed from the border only, with the softness of the edges', () => {
    const picture = scene(100, 60, [[19, 9, 42, 42, [228, 128, 128, 255]], [20, 10, 40, 40, RED], [30, 20, 10, 10, WHITE]], WHITE);
    expect(sheetColour(picture)).toEqual([255, 255, 255]);
    const clear = removeSheet(picture, [255, 255, 255]), at = (x: number, y: number) => [...clear.data.slice((y * 100 + x) * 4, (y * 100 + x) * 4 + 4)];
    expect([at(0, 0), at(35, 25), at(25, 15)]).toEqual([[0, 0, 0, 0], WHITE, RED]);
    expect(at(30, 30)).toEqual(RED);
  });
  it('takes the colour of the sheet out of a soft edge', () => {
    const clear = removeSheet(scene(40, 40, [[9, 9, 22, 22, [255, 207, 207, 255]], [10, 10, 20, 20, RED]], WHITE), [255, 255, 255]);
    const edge = [...clear.data.slice((9 * 40 + 15) * 4, (9 * 40 + 15) * 4 + 4)];
    expect(edge[3]).toBeCloseTo(128, -1);
    expect(edge[1]).toBeLessThan(170);
  });
  it('is recognised when the picture falls between two pixels, with a half see-through edge', () => {
    const picture = scene(80, 60, [[20, 20, 20, 20, RED], [0, 59, 80, 1, [255, 255, 255, 100]], [79, 0, 1, 60, [0, 0, 0, 0]]], WHITE);
    const colour = sheetColour(picture);
    expect(colour).toEqual([255, 255, 255]);
    expect(cutSprites(removeSheet(picture, colour!)).map((sprite) => sprite.box)).toEqual([box(20, 20, 20, 20)]);
  });
  it('is not assumed when the border has several colours or is see-through', () => {
    expect(sheetColour(scene(60, 60, [[0, 0, 30, 60, RED]], WHITE))).toBeNull();
    expect(sheetColour(emptyPixels(20, 20))).toBeNull();
  });
});

describe('trimming a picture (SC-0163)', () => {
  it('keeps the visible part, the same picture when all of it is, and null when none', () => {
    expect(trimPicture(scene(50, 50, [[5, 6, 10, 20, RED]]))!.box).toEqual(box(5, 6, 10, 20));
    const full = scene(5, 5, [], WHITE);
    expect(trimPicture(full)!.picture).toBe(full);
    expect(trimPicture(emptyPixels(5, 5))).toBeNull();
  });
});
