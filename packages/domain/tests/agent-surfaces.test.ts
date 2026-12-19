import { describe, expect, it } from 'vitest';
import { newLayer, type Layer } from '../src/document';
import {
  SURFACES, TILE_OVERLAP, containBox, detailPpi, emptyPixels, fitsSurface, flatten, isBlank, joinTile, largestPpi, layOver, matchTone, pictureSize, requestsFor,
  cropPicture, seeThrough, separateUnits, surfaceFor, tileGrid, visualBounds, type Pixels,
} from '../src/agent-surfaces';
import { rasterPixels, paintArea } from '../src/rasterize';

const painted = (width: number, height: number, at: (x: number, y: number) => number[]): Pixels => {
  const picture = emptyPixels(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) picture.data.set(at(x, y), (y * width + x) * 4);
  return picture;
};
/** A header of the given size, as a PNG starts. */
const png = (width: number, height: number) => {
  const bytes = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, ...[width, height].flatMap((n) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255])];
  return 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes, ...new Array(40).fill(0)));
};
const layer = (id: string, extra: Partial<Layer> = {}): Layer => ({ ...newLayer('rectangle', id, { x: 0, y: 0 }), width: 100, height: 50, ...extra });

describe('covering a picture with surfaces of the model (SC-0162)', () => {
  it('covers every pixel with pieces that share enough, for any size', () => {
    for (const [width, height] of [[1537, 1024], [4096, 2731], [3000, 500], [500, 8000], [5792, 5792], [8192, 4096]]) {
      const { surface, tiles, columns, rows } = tileGrid(width, height);
      expect(SURFACES).toContain(surface);
      expect(tiles).toHaveLength(columns * rows);
      const xs = [...new Set(tiles.map((tile) => tile.x))], ys = [...new Set(tiles.map((tile) => tile.y))];
      for (const [side, starts, piece] of [[width, xs, surface.width], [height, ys, surface.height]] as const) {
        expect(starts[0]).toBeLessThanOrEqual(0);
        expect(starts[starts.length - 1] + piece).toBeGreaterThanOrEqual(side);
        for (let index = 1; index < starts.length; index++) expect(starts[index - 1] + piece - starts[index]).toBeGreaterThanOrEqual(TILE_OVERLAP);
      }
    }
  });
  it('takes the fewest requests and one more for the guide', () => {
    expect(tileGrid(2048, 1365)).toMatchObject({ surface: { size: '1024x1536' }, columns: 3, rows: 1 });
    expect([requestsFor(1536, 1024, true), requestsFor(2048, 1365, true), requestsFor(2048, 1365, false)]).toEqual([1, 4, 3]);
    expect(fitsSurface(1025, 1025)).toBe(false);
  });
  it('picks the closest shape and centres a picture in it', () => {
    expect([surfaceFor(1, 1), surfaceFor(16, 9), surfaceFor(2, 5)].map((surface) => surface.size)).toEqual(['1024x1024', '1536x1024', '1024x1536']);
    expect(containBox(3000, 500, SURFACES[1])).toEqual({ x: 0, y: 384, width: 1536, height: 256 });
  });
});

describe('joining pieces (SC-0162)', () => {
  it('gives back the picture when the pieces are exact, with see-through areas', () => {
    const source = painted(2000, 1100, (x, y) => [x % 256, y % 256, (x + y) % 256, x > 700 && x < 900 ? 0 : 255]);
    const { tiles, surface } = tileGrid(source.width, source.height), result = emptyPixels(source.width, source.height);
    for (const tile of tiles) joinTile(result, cropPicture(source, { x: tile.x, y: tile.y, width: surface.width, height: surface.height }), tile);
    let worst = 0;
    for (let at = 0; at < source.data.length; at += 4) {
      worst = Math.max(worst, Math.abs(source.data[at + 3] - result.data[at + 3]));
      if (source.data[at + 3]) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(source.data[at + c] - result.data[at + c]));
    }
    expect(worst).toBeLessThanOrEqual(2);
  });
  it('fades one piece into the next without a step', () => {
    const result = emptyPixels(1900, 1024), grey = (value: number) => painted(1024, 1024, () => [value, value, value, 255]);
    const { tiles } = { tiles: [{ x: 0, y: 0, left: 0, top: 0 }, { x: 876, y: 0, left: 148, top: 0 }] };
    joinTile(result, grey(100), tiles[0]); joinTile(result, grey(140), tiles[1]);
    const row = Array.from({ length: 1900 }, (_, x) => result.data[(500 * 1900 + x) * 4]);
    expect([row[0], row[1899]]).toEqual([100, 140]);
    expect(Math.max(...row.slice(1).map((value, x) => Math.abs(value - row[x])))).toBeLessThanOrEqual(2);
  });
  it('brings the tone of a piece to what it was made from, within a limit', () => {
    const piece = painted(20, 20, () => [120, 90, 200, 255]), reference = painted(20, 20, () => [100, 100, 100, 255]);
    matchTone(piece, reference);
    expect([...piece.data.slice(0, 4)]).toEqual([100, 100, 160, 255]);
    const clear = painted(20, 20, () => [5, 5, 5, 0]);
    matchTone(clear, reference);
    expect(clear.data[0]).toBe(5);
  });
  it('tells blank, see-through and solid pictures apart', () => {
    const solid = painted(50, 50, () => [9, 9, 9, 255]), half = painted(50, 50, (x) => [9, 9, 9, x < 25 ? 0 : 255]);
    expect([isBlank(emptyPixels(5, 5)), isBlank(half), seeThrough(solid), seeThrough(half)]).toEqual([true, false, false, true]);
    expect([...layOver(half, painted(50, 50, () => [200, 0, 0, 255])).data.slice(0, 4)]).toEqual([200, 0, 0, 255]);
    expect([...flatten(emptyPixels(1, 1), [1, 2, 3]).data]).toEqual([1, 2, 3, 255]);
  });
});

describe('the detail of a result (SC-0162)', () => {
  it('reads the size of PNG and WebP pictures from their header', () => {
    const webp = (kind: string, tail: number[]) => 'data:image/webp;base64,' + btoa('RIFF\0\0\0\0WEBP' + kind + '\0\0\0\0' + String.fromCharCode(...tail, ...new Array(40).fill(0)));
    expect(pictureSize(png(4096, 2731))).toEqual({ width: 4096, height: 2731 });
    expect(pictureSize(webp('VP8X', [0, 0, 0, 0, 255, 15, 0, 255, 7, 0]))).toEqual({ width: 4096, height: 2048 });
    expect(pictureSize(webp('VP8 ', [0, 0, 0, 157, 1, 42, 0, 4, 0, 3]))).toEqual({ width: 1024, height: 768 });
    expect(pictureSize(webp('VP8L', [47, 255, 195, 127, 0]))).toEqual({ width: 1024, height: 512 });
    expect([pictureSize('data:image/jpeg;base64,AAAA'), pictureSize('data:image/png;base64,AAAA'), pictureSize('')]).toEqual([null, null, null]);
  });
  it('keeps the pixels of the pictures, doubles them to rescale and asks for one answer without pictures', () => {
    const photo = layer('p', { kind: 'image', source: png(2000, 1000), width: 500, height: 250 });
    expect(detailPpi('auto', [photo], false)).toBe(288);
    expect(detailPpi('auto', [photo], true)).toBe(576);
    expect([detailPpi('auto', [layer('a')], false), detailPpi('model', [photo], false), detailPpi(300, [layer('a')], false), detailPpi(300, [], false)]).toEqual([null, null, 300, null]);
  });
  it('never goes over what can be drawn', () => {
    const photo = layer('p', { kind: 'image', source: png(8000, 6000), width: 800, height: 600 });
    const ppi = detailPpi('auto', [photo], true)!;
    expect(ppi).toBe(largestPpi([photo]));
    expect(rasterPixels(paintArea([photo]), ppi / 72)).not.toBeNull();
  });
  it('measures what the layers paint, with their strokes', () => {
    expect(visualBounds([layer('a', { strokeWidth: 10 })])).toMatchObject({ x: -5, y: -5, width: 110, height: 60 });
  });
});

describe('the objects a person sees as separate (SC-0163)', () => {
  it('takes each group as one, and looks into a group that holds everything', () => {
    const ids = (layers: Layer[]) => separateUnits(layers).map((unit) => unit.map((item) => item.id).join('')).join(' ');
    expect(ids([layer('a', { groupPath: ['G'] }), layer('b', { groupPath: ['G', 'H'] }), layer('c')])).toBe('ab c');
    expect(ids([layer('a', { groupPath: ['G', 'H'] }), layer('b', { groupPath: ['G', 'H'] }), layer('c', { groupPath: ['G'] })])).toBe('ab c');
    expect(ids([layer('a', { groupPath: ['G'] }), layer('b', { groupPath: ['G'] })])).toBe('a b');
    expect([ids([]), ids([layer('a')])]).toEqual(['', 'a']);
  });
});
