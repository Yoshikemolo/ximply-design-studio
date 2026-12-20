// @vitest-environment happy-dom
import '@angular/compiler';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { EditorService } from '../src/app/editor.service';
import { CanvasRenderer } from '../../../packages/renderer/src/canvas-renderer';
import { translate } from '../src/app/i18n';
import { newLayer, parseDocument, type Layer, type StudioDocument } from '../../../packages/domain/src/document';
import { plainGroup, type LayerGroup } from '../../../packages/domain/src/groups';

// Groups as entries of the stack with properties of their own (SC-0166, SC-0167), painted on a real canvas.
const native = () => new CanvasRenderer(((width: number, height: number) => createCanvas(width, height)) as never);
const square = (id: string, x: number, fill: string, groupPath?: string[], extra: Partial<Layer> = {}): Layer =>
  ({ ...newLayer('rectangle', id, { x, y: 20 }), width: 60, height: 60, fill, stroke: 'none', strokeWidth: 0, ...(groupPath ? { groupPath } : {}), ...extra });
const group = (id: string, extra: Partial<LayerGroup> = {}): LayerGroup => ({ ...plainGroup(id), ...extra });
function editor(layers: Layer[], groups?: LayerGroup[]) {
  const e = new EditorService();
  Object.assign(e, { renderer: native() });
  e.document.set(parseDocument(JSON.stringify({ ...e.document(), width: 200, height: 120, layers, ...(groups ? { groups } : {}) })));
  return e;
}
function draw(document: StudioDocument, renderer = native()) {
  const canvas = createCanvas(1, 1);
  renderer.draw(canvas as never, document, null, () => undefined);
  return canvas.getContext('2d').getImageData(0, 0, document.width, document.height).data;
}
const at = (pixels: Uint8ClampedArray, x: number, y: number, width = 200) => [...pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
const near = (got: ArrayLike<number>, want: ArrayLike<number>, reach: number) => {
  expect(got.length).toBe(want.length);
  let most = 0;
  for (let index = 0; index < got.length; index++) most = Math.max(most, Math.abs(got[index] - want[index]));
  expect(most).toBeLessThanOrEqual(reach);
};
const order = (e: EditorService) => e.document().layers.map((layer) => layer.id).join(' ');
const find = (e: EditorService, id: string) => e.document().layers.find((layer) => layer.id === id)!;
/** Red and blue overlapping between x 50 and 80, in a group, over a yellow band at their foot. */
const pair = () => [square('band', 0, '#ffff00', undefined, { width: 200, height: 20, y: 70 }), square('red', 20, '#ff0000', ['G']), square('blue', 50, '#0000ff', ['G']), square('top', 130, '#00ff00')];
beforeEach(() => localStorage.clear());

describe('the opacity and the blend mode of a group', () => {
  it('act on the group as a whole: what one object covers does not show through it', () => {
    const pixels = draw(editor(pair(), [group('G', { opacity: 0.5 })]).document());
    near(at(pixels, 30, 40), [255, 128, 128, 255], 1);
    // Blue over red, then half of it over white: no red is left.
    near(at(pixels, 65, 40), [128, 128, 255, 255], 1);
    // Over the yellow band.
    near(at(pixels, 65, 75), [128, 128, 128, 255], 1);
    expect(at(pixels, 140, 40)).toEqual([0, 255, 0, 255]);
  });
  it('differ from the same opacity on every object, which keeps working as before', () => {
    const each = draw(editor(pair().map((layer) => layer.groupPath ? { ...layer, opacity: 0.5 } : layer)).document());
    near(at(each, 65, 40), [128, 64, 191, 255], 2);
  });
  it('multiply the finished group with what is below', () => {
    const pixels = draw(editor(pair(), [group('G', { blend: 'multiply' })]).document());
    // Blue covers red inside the group; blue times yellow is black.
    expect(at(pixels, 65, 40)).toEqual([0, 0, 255, 255]);
    expect(at(pixels, 65, 75)).toEqual([0, 0, 0, 255]);
    expect(at(pixels, 30, 75)).toEqual([255, 0, 0, 255]);
  });
  it('nest, each on what its own group holds', () => {
    const layers = [square('red', 20, '#ff0000', ['G', 'H']), square('blue', 50, '#0000ff', ['G'])];
    const pixels = draw(editor(layers, [group('G', { opacity: 0.5 }), group('H', { opacity: 0.5 })]).document());
    near(at(pixels, 30, 40), [255, 191, 191, 255], 2);
    near(at(pixels, 65, 40), [128, 128, 255, 255], 1);
  });
  it('are set where those of an object are, for the group that is selected, in one undo step', () => {
    const e = editor(pair()), before = draw(e.document());
    e.selectLayer('red');
    expect(e.selectedGroup()).toEqual({ path: ['G'], group: plainGroup('G') });
    e.updateLayer({ opacity: 0.5 });
    e.updateLayer({ blend: 'multiply' });
    expect(e.document().groups).toEqual([group('G', { opacity: 0.5, blend: 'multiply' })]);
    expect(e.document().layers.every((layer) => layer.opacity === 1 && layer.blend === 'source-over')).toBe(true);
    e.undo(); e.undo();
    expect(e.document()).not.toHaveProperty('groups');
    expect(draw(e.document())).toEqual(before);
    e.redo();
    expect(e.document().groups).toEqual([group('G', { opacity: 0.5 })]);
  });
  it('are those of the object when it is selected by itself, and of each part of a mixed selection', () => {
    const e = editor(pair());
    e.selectLayerExact('red');
    expect(e.selectedGroup()).toBeNull();
    e.updateLayer({ opacity: 0.4 });
    expect(find(e, 'red').opacity).toBe(0.4);
    e.selectLayer('blue'); e.selectLayer('top', true);
    e.updateLayer({ opacity: 0.2 });
    expect([find(e, 'red').opacity, find(e, 'blue').opacity, find(e, 'top').opacity]).toEqual([0.4, 1, 0.2]);
    expect(e.document().groups).toEqual([group('G', { opacity: 0.2 })]);
  });
  it('reach a group inside another when it is the one selected', () => {
    const e = editor([square('a', 0, '#ff0000', ['G', 'H']), square('b', 50, '#0000ff', ['G'])]);
    e.selectGroup(['G', 'H']);
    e.updateLayer({ opacity: 0.3 });
    expect(e.document().groups).toEqual([group('H', { opacity: 0.3 })]);
    e.selectGroup(['G']);
    expect(e.selectedGroup()?.path).toEqual(['G']);
  });
  it('are part of a picture made from the group', async () => {
    vi.spyOn(document, 'createElement').mockImplementation((() => createCanvas(1, 1)) as never);
    const e = editor(pair(), [group('G', { opacity: 0.5 })]);
    const picture = (await e.rasterizePng({ ppi: 72, antialias: 'art', margin: 0 }, ['red', 'blue']))!;
    vi.restoreAllMocks();
    const canvas = createCanvas(200, 120), context = canvas.getContext('2d');
    context.drawImage(await loadImage(picture.source), picture.frame.x, picture.frame.y);
    near(at(context.getImageData(0, 0, 200, 120).data, 65, 40), [0, 0, 255, 128], 1);
  });
});

describe('a group locked or hidden as a whole', () => {
  it('keeps the marks of its objects for when it comes back', () => {
    const e = editor([square('a', 0, '#ff0000', ['G'], { visible: false }), square('b', 50, '#0000ff', ['G'], { locked: true }), square('c', 100, '#00ff00', ['G'])]);
    const marks = () => e.document().layers.map((layer) => [layer.visible, layer.locked]), before = marks();
    e.setGroup(['G'], { visible: false, locked: true });
    expect(marks()).toEqual(before);
    expect(e.document().layers.some((layer) => e.isShown(layer) || !e.isEffectivelyLocked(layer))).toBe(false);
    expect(at(draw(e.document()), 110, 40)).toEqual([255, 255, 255, 255]);
    e.setGroup(['G'], { visible: true, locked: false });
    expect(marks()).toEqual(before);
    expect(e.document().layers.map((layer) => e.isShown(layer))).toEqual([false, true, true]);
    e.undo();
    expect(e.document().groups).toEqual([group('G', { visible: false, locked: true })]);
  });
  it('cannot be clicked, dragged, selected with an area, with Select All or from the panel', () => {
    for (const mark of [{ visible: false }, { locked: true }]) {
      const e = editor(pair(), [group('G', mark)]), before = structuredClone(e.document());
      e.tool.set('select');
      e.start({ x: 30, y: 40 }); e.move({ x: 40, y: 60 }); e.end();
      expect(e.selectedLayers()).toEqual([]);
      e.start({ x: 1, y: 1 }); e.move({ x: 199, y: 119 }); e.end();
      expect(e.selectedLayers().map((layer) => layer.id)).toEqual(['band', 'top']);
      e.selectedIds.set([]); e.selectedId.set(null);
      e.selectAll();
      expect(e.selectedLayers().map((layer) => layer.id)).toEqual(['band', 'top']);
      e.selectedIds.set([]); e.selectedId.set(null);
      e.selectLayer('red'); e.selectGroup(['G']); e.selectLayerExact('red');
      expect(e.selectedLayers()).toEqual([]);
      expect(e.document()).toEqual(before);
    }
  });
  it('is what Object > Hide and Show All act on when it is selected', () => {
    const e = editor(pair());
    e.selectLayer('red');
    expect(e.lockOrHide('hidden', 'selection')).toBe(2);
    expect(e.document().layers.every((layer) => layer.visible)).toBe(true);
    expect(e.selectedLayers()).toEqual([]);
    expect(e.unlockOrShowAll('hidden')).toBe(2);
    expect(e.selectedLayers().map((layer) => layer.id)).toEqual(['red', 'blue']);
    expect(e.document()).not.toHaveProperty('groups');
  });
});

describe('the place of a group in the stack', () => {
  it('moves as one block from the panel and with the order commands, and undo puts it back', () => {
    const e = editor(pair());
    expect(e.moveEntry({ group: ['G'] }, { layerId: 'top' }, 'above')).toBe(true);
    expect(order(e)).toBe('band top red blue');
    e.undo();
    expect(order(e)).toBe('band red blue top');
    e.selectGroup(['G']);
    e.moveOrder(1);
    expect(order(e)).toBe('band top red blue');
    e.moveOrder(-1); e.moveOrder(-1);
    expect(order(e)).toBe('red blue band top');
    expect(e.runContextAction(e.contextForGroup(['G'])!, 'toFront')).toBe(true);
    expect(order(e)).toBe('band top red blue');
    expect(e.selectedGroup()?.path).toEqual(['G']);
  });
  it('lets objects in and out, and keeps one step inside the group for an object of it', () => {
    const e = editor(pair());
    e.moveEntry({ layerId: 'top' }, { group: ['G'] }, 'inside');
    expect(order(e)).toBe('band red blue top');
    expect(find(e, 'top').groupPath).toEqual(['G']);
    e.selectLayerExact('top');
    e.moveOrder(-1);
    expect(order(e)).toBe('band red top blue');
    expect(find(e, 'top').groupPath).toEqual(['G']);
    e.moveEntry({ layerId: 'red' }, { layerId: 'band' }, 'below');
    expect(order(e)).toBe('red band top blue');
    expect(find(e, 'red').groupPath).toBeUndefined();
  });
  it('respects locked groups and live blends', () => {
    const e = editor([square('a', 0, '#ff0000'), square('b', 100, '#0000ff'), square('c', 0, '#00ff00', ['G'])], [group('G', { locked: true })]);
    expect(e.moveEntry({ layerId: 'a' }, { group: ['G'] }, 'inside')).toBe(false);
    expect(e.moveEntry({ group: ['G'] }, { layerId: 'a' }, 'below')).toBe(false);
    e.selectLayer('a'); e.selectLayer('b', true); e.createBlend(2);
    const blend = e.document().blends![0].groupId, before = order(e);
    expect(e.moveEntry({ layerId: 'a' }, { group: ['G'] }, 'above')).toBe(false);
    expect(e.moveEntry({ layerId: 'c' }, { group: [blend] }, 'inside')).toBe(false);
    expect(order(e)).toBe(before);
  });
  it('comes together at its topmost object when the group is made', () => {
    const e = editor([square('a', 0, '#ff0000'), square('b', 30, '#0000ff'), square('c', 60, '#00ff00')]);
    e.selectLayer('a'); e.selectLayer('c', true); e.group();
    expect(order(e)).toBe('b a c');
    e.undo();
    expect(order(e)).toBe('a b c');
  });
});

describe('what a group has of its own', () => {
  it('has a name that can be changed and taken off', () => {
    const e = editor(pair());
    e.renameGroup(['G'], '  Sunset  ');
    expect(e.document().groups).toEqual([group('G', { name: 'Sunset' })]);
    e.renameGroup(['G'], '');
    expect(e.document()).not.toHaveProperty('groups');
    e.renameLayer('top', 'Leaf'); e.renameLayer('top', ' ');
    expect(find(e, 'top').name).toBe('Leaf');
  });
  it('goes with every way of copying it, each copy with its own', () => {
    const e = editor(pair(), [group('G', { name: 'Sunset', opacity: 0.5 })]);
    const copies = () => e.document().groups!.filter((item) => item.id !== 'G');
    const check = (number: number) => {
      expect(copies()).toHaveLength(number);
      expect(copies().every((item) => item.name === 'Sunset' && item.opacity === 0.5)).toBe(true);
      expect(new Set(copies().map((item) => item.id)).size).toBe(number);
      e.undo();
      expect(e.document().groups).toEqual([group('G', { name: 'Sunset', opacity: 0.5 })]);
      e.selectGroup(['G']);
    };
    e.selectGroup(['G']);
    e.duplicate(); check(1);
    e.copySelection(); e.paste('front'); check(1);
    e.duplicateSeries({ mode: 'linear', copies: 3, stepX: 5, stepY: 0, rotation: 0, scale: 100, sweep: 360, orient: true, columns: 1, rows: 1, gapX: 0, gapY: 0 }); check(3);
    e.affineSelection([1, 0, 0, 1], { copy: true, center: { x: 0, y: 0 } }); check(1);
    e.transformAgain(); check(1);
    e.tool.set('select');
    e.start({ x: 35, y: 35 }); e.move({ x: 45, y: 65 }, { alt: true }); e.end({ alt: true }); check(1);
    // Changing a copy leaves the original alone.
    e.duplicate();
    e.updateLayer({ opacity: 0.1 });
    expect(e.document().groups!.find((item) => item.id === 'G')!.opacity).toBe(0.5);
    expect(copies()[0].opacity).toBe(0.1);
  });
  it('stays with a copy when the group holds a hidden object, which is not copied', () => {
    const e = editor([square('a', 0, '#ff0000', ['G']), square('b', 30, '#0000ff', ['G']), square('c', 60, '#00ff00', ['G'], { visible: false })], [group('G', { opacity: 0.5 })]);
    e.selectGroup(['G']); e.duplicate();
    expect(e.selectedLayers()).toHaveLength(2);
    expect(e.selectedGroup()?.group.opacity).toBe(0.5);
  });
  it('goes away with the group', () => {
    for (const end of [(e: EditorService) => e.group(true), (e: EditorService) => e.remove()]) {
      const e = editor(pair(), [group('G', { opacity: 0.5 })]);
      e.selectGroup(['G']); end(e);
      expect(e.document()).not.toHaveProperty('groups');
      e.undo();
      expect(e.document().groups).toEqual([group('G', { opacity: 0.5 })]);
    }
  });
});

describe('collapsing a group', () => {
  const [band, red, blue, top] = pair();
  const rich = () => [band, red, blue, square('tilted', 70, '#ff00ff', ['G', 'H'], { rotation: 30, stroke: '#000000', strokeWidth: 6, opacity: 0.8 }), top];
  const groups = [group('G', { name: 'Sunset', opacity: 0.6, blend: 'multiply' }), group('H', { opacity: 0.5 })];
  const mocked = () => vi.spyOn(document, 'createElement').mockImplementation((() => createCanvas(1, 1)) as never);
  async function shown(e: EditorService) {
    const image = e.document().layers.find((layer) => layer.kind === 'image');
    if (image) vi.spyOn(e.renderer, 'image').mockReturnValue(await loadImage(image.source) as never);
    return draw(e.document(), e.renderer);
  }

  it('into a single object leaves every pixel as it was, in one undo step, and back', () => {
    const e = editor(rich(), groups), before = draw(e.document()), document = structuredClone(e.document());
    expect(e.runContextAction(e.contextForLayer('red')!, 'collapseObject')).toBe(true);
    expect(e.document().layers.map((layer) => layer.name)).toEqual(['Rectangle', 'Sunset', 'Rectangle']);
    expect(e.selectedLayers()).toHaveLength(1);
    expect(draw(e.document())).toEqual(before);
    e.undo();
    expect(e.document()).toEqual(document);
    e.redo();
    const id = e.document().layers[1].id;
    expect(e.runContextAction(e.contextForLayer(id)!, 'restoreGroup')).toBe(true);
    expect(e.document().layers).toHaveLength(5);
    expect(draw(e.document())).toEqual(before);
    expect(e.selectedGroup()?.group).toMatchObject({ name: 'Sunset', opacity: 0.6, blend: 'multiply' });
  });
  it('into an object that blends with what is below keeps doing so', () => {
    const e = editor([square('band', 0, '#ffff00'), square('a', 0, '#00ffff', ['G'], { blend: 'multiply' }), square('b', 100, '#ff0000', ['G'])]), before = draw(e.document());
    expect(at(before, 10, 40)).toEqual([0, 255, 0, 255]);
    e.collapseToObject(['G']);
    expect(e.document().layers).toHaveLength(2);
    expect(draw(e.document())).toEqual(before);
  });
  it('into an image looks the same and takes its place, its name and what it had', async () => {
    mocked();
    const e = editor(rich(), groups), before = draw(e.document());
    expect(await e.collapseToImage(['G'])).toBe(true);
    vi.restoreAllMocks();
    const [, image] = e.document().layers;
    expect(e.document().layers).toHaveLength(3);
    expect(image).toMatchObject({ kind: 'image', name: 'Sunset', opacity: 0.6, blend: 'multiply' });
    expect(e.document()).not.toHaveProperty('groups');
    const after = await shown(e);
    // Away from the tilted edges, which are sampled again, the picture is the group.
    for (const [x, y] of [[30, 40], [60, 40], [60, 75], [30, 75], [100, 50], [5, 80], [150, 40]]) near(at(after, x, y), at(before, x, y), 3);
    expect(at(after, 10, 10)).toEqual([255, 255, 255, 255]);
    e.undo();
    expect(e.document().layers).toHaveLength(5);
  });
  it('into an image inside another group stays in it, without taking its opacity twice', async () => {
    mocked();
    const e = editor([square('a', 20, '#ff0000', ['P', 'G']), square('b', 50, '#0000ff', ['P', 'G']), square('c', 120, '#00ff00', ['P'])], [group('P', { opacity: 0.5 }), group('G', { opacity: 0.5 })]);
    const before = draw(e.document());
    await e.collapseToImage(['P', 'G']);
    vi.restoreAllMocks();
    expect(e.document().layers.map((layer) => layer.groupPath)).toEqual([['P'], ['P']]);
    near(at(await shown(e), 65, 40), at(before, 65, 40), 2);
    near(at(await shown(e), 130, 40), at(before, 130, 40), 0);
  });
  it('into an image is refused when it would not look the same, saying what to do', async () => {
    const e = editor([square('band', 0, '#ffff00'), square('a', 0, '#00ffff', ['G'], { blend: 'multiply' })]), before = e.document();
    expect(await e.collapseToImage(['G'])).toBe(false);
    expect(e.document()).toBe(before);
    expect(e.status()).toContain('single object instead');
    expect(translate(e.status(), 'es')).not.toBe(e.status());
  });
  it('keeps a single object free of what only paths can have', () => {
    const e = editor(pair());
    e.collapseToObject(['G']);
    const before = structuredClone(e.document().layers[1]);
    e.setPaint('fill', '#123456'); e.setStrokeWidth(9); e.setStrokeStyle({ cap: 'square' }); e.setBrushStroke({}); e.defineSymbol(); e.updateLayer({ fill: '#abcdef' });
    expect(e.document().layers[1]).toEqual(before);
    e.updateLayer({ opacity: 0.5, x: 30 });
    expect(e.document().layers[1]).toMatchObject({ opacity: 0.5, x: 30 });
    expect(() => parseDocument(JSON.stringify(e.document()))).not.toThrow();
  });
});
