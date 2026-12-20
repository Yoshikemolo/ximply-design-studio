import { describe, expect, it } from 'vitest';
import { blankDocument, hitTest, newLayer, parseDocument, resizeLayer, type Layer, type StudioDocument } from '../src/document';
import { blendsWithBelow, collapseGroup, drawnDocument, hitsCollapsed, restoreCollapsed } from '../src/collapsed-group';
import { plainGroup, type LayerGroup } from '../src/groups';
import { worldPoint } from '../src/curves';
import { contextData, hasPictures } from '../src/agent-result';
import { layerIntersectsArea } from '../src/selection-area';

const layer = (id: string, x: number, groupPath?: string[], extra: Partial<Layer> = {}): Layer => ({ ...newLayer('rectangle', id, { x, y: 20 }), width: 40, height: 30, ...(groupPath ? { groupPath } : {}), ...extra });
const group = (id: string, extra: Partial<LayerGroup> = {}): LayerGroup => ({ ...plainGroup(id), ...extra });
const doc = (layers: Layer[], groups?: LayerGroup[]): StudioDocument => ({ ...blankDocument(), layers, ...(groups ? { groups } : {}) });
const source = () => doc([
  layer('under', 0), layer('a', 10, ['P', 'G'], { rotation: 30 }), layer('b', 60, ['P', 'G', 'H'], { locked: true }), layer('c', 90, ['P', 'G', 'H'], { visible: false }),
  layer('mate', 200, ['P']), layer('over', 300),
], [group('P', { opacity: 0.9 }), group('G', { name: 'Sun', opacity: 0.5, blend: 'multiply' }), group('H', { opacity: 0.7, name: 'Rays' })]);
const collapsed = (document = source()) => {
  const next = collapseGroup(document, ['P', 'G'], 'one', 'Object group');
  if (typeof next === 'string') throw new Error(next);
  return next;
};
let count = 0;
const makeId = () => `new-${++count}`;
/** What is painted, without the identities, which are the only thing that may change. */
const painted = (document: StudioDocument) => {
  const drawn = drawnDocument(document), names = new Map<string, number>();
  const of = (id: string) => { if (!names.has(id)) names.set(id, names.size); return names.get(id); };
  const look = (id: string) => { const { opacity, blend } = drawn.groups?.find((item) => item.id === id) ?? plainGroup(id); return { opacity, blend }; };
  return drawn.layers.filter((item) => item.visible).map(({ id: _id, groupPath, locked: _locked, name: _name, ...rest }) => ({ ...rest, path: (groupPath ?? []).map((id) => [of(id), look(id)]) }));
};

describe('a group collapsed into a single object', () => {
  it('is one layer in the same place, with the name and what the group had', () => {
    const next = collapsed();
    expect(next.layers.map((item) => item.id)).toEqual(['under', 'one', 'mate', 'over']);
    expect(next.layers[1]).toMatchObject({ name: 'Sun', opacity: 0.5, blend: 'multiply', visible: true, locked: false, groupPath: ['P'], kind: 'path' });
    expect(next.groups?.map((item) => item.id)).toEqual(['P']);
    expect(parseDocument(JSON.stringify(next))).toEqual(next);
  });
  it('paints exactly what the group painted', () => {
    expect(painted(collapsed())).toEqual(painted(source()));
  });
  it('becomes the same group again, with the marks of its objects', () => {
    const back = restoreCollapsed(collapsed(), 'one', makeId)!;
    expect(painted(back.document)).toEqual(painted(source()));
    expect(back.document.layers.map((item) => [item.name, item.visible, item.locked])).toEqual(source().layers.map((item) => [item.name, item.visible, item.locked]));
    expect(back.document.groups?.map((item) => item.name).sort()).toEqual(['', 'Rays', 'Sun']);
    expect(back.path[0]).toBe('P');
    expect(new Set(back.document.layers.map((item) => item.id)).size).toBe(6);
  });
  it('carries what it holds when it is moved, turned and resized', () => {
    const next = collapsed(), one = next.layers[1], centre = { x: one.x + one.width / 2, y: one.y + one.height / 2 };
    const changed = { ...resizeLayer(one, one.width * 2, one.height * 2), x: one.x + 100, y: one.y + 50, rotation: 90 };
    const before = drawnDocument(next).layers[1], after = drawnDocument({ ...next, layers: next.layers.map((item) => item.id === 'one' ? changed : item) }).layers[1];
    // Worked out by hand: a corner doubles its distance to the centre of the frame, turns a quarter and follows the frame.
    const corner = worldPoint(before, { x: 0, y: 0 }), moved = worldPoint(after, { x: 0, y: 0 });
    const target = { x: one.x + 100 + one.width, y: one.y + 50 + one.height };
    expect(moved.x).toBeCloseTo(target.x - 2 * (corner.y - centre.y), 6);
    expect(moved.y).toBeCloseTo(target.y + 2 * (corner.x - centre.x), 6);
  });
  it('is picked where it shows something, and by its frame when an area is dragged', () => {
    const one = collapsed().layers[1];
    expect(hitTest(one, { x: 80, y: 35 })).toBe(true);
    // Over the object that is hidden in it.
    expect(hitsCollapsed(one, { x: 125, y: 35 })).toBe(false);
    expect(hitTest({ ...one, visible: false }, { x: 80, y: 35 })).toBe(false);
    expect(layerIntersectsArea(one, { kind: 'rectangle', start: { x: 70, y: 30 }, end: { x: 75, y: 33 }, points: [] })).toBe(true);
  });
  it('takes in another single object as a group, so that they never nest', () => {
    const inner = collapseGroup(source(), ['P', 'G', 'H'], 'inner', '') as StudioDocument;
    const next = collapseGroup(inner, ['P', 'G'], 'one', '') as StudioDocument;
    expect(next.layers[1].collapsed!.layers.some((item) => item.collapsed)).toBe(false);
    expect(painted(next)).toEqual(painted(source()));
    expect(parseDocument(JSON.stringify(next))).toEqual(next);
  });
  it('keeps the groups of two copies apart', () => {
    const next = collapsed(), two = { ...next, layers: [...next.layers, { ...next.layers[1], id: 'two', groupPath: undefined }] };
    const groups = drawnDocument(two).groups!.map((item) => item.id);
    expect(new Set(groups).size).toBe(groups.length);
  });
  it('says why when it cannot be done', () => {
    const apart = source();
    apart.layers.splice(2, 0, layer('between', 0));
    expect(collapseGroup(apart, ['P', 'G'], 'one', '')).toContain('Other objects lie between');
    const wall = source();
    wall.layers[1] = { ...wall.layers[1], kind: 'path', procedural: { type: 'wall', start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, thickness: 2 } };
    expect(collapseGroup(wall, ['P', 'G'], 'one', '')).toContain('image instead');
    expect(collapseGroup(source(), ['nothing'], 'one', '')).toBe('This group is empty.');
  });
  it('is refused when its contents are not what they should be', () => {
    const read = (change: (held: NonNullable<Layer['collapsed']>, one: Layer) => void) => {
      const next = structuredClone(collapsed());
      change(next.layers[1].collapsed!, next.layers[1]);
      return () => parseDocument(JSON.stringify(next));
    };
    expect(read(() => undefined)).not.toThrow();
    expect(read((held) => { held.layers = []; })).toThrow('Invalid collapsed group.');
    expect(read((held) => { held.layers[0].collapsed = structuredClone(held); })).toThrow('Invalid collapsed group.');
    expect(read((held) => { held.source.width = 0; })).toThrow('Invalid collapsed group.');
    expect(read((held) => { (held.groups[0] as { opacity: number }).opacity = 3; })).toThrow('Invalid collapsed group.');
    expect(read((held) => { held.layers[0].symbolId = 'x'; })).toThrow('Invalid collapsed group.');
    expect(read((held) => { held.layers[0].source = 'https://example.com/a.png'; })).toThrow('Invalid layer content.');
    expect(read((_, one) => { one.kind = 'text'; })).toThrow('Invalid collapsed group.');
    const symbol = { ...blankDocument(), symbols: [{ id: 's', name: 's', layer: { ...collapsed().layers[1], groupPath: undefined } }] };
    expect(() => parseDocument(JSON.stringify(symbol))).toThrow('Invalid collapsed group.');
  });
  it('sends its pictures to a model as images and not inside the data', () => {
    const picture = 'data:image/png;base64,' + 'A'.repeat(500);
    const next = collapseGroup(doc([layer('a', 0, ['G'], { kind: 'image', source: picture })]), ['G'], 'one', '') as StudioDocument;
    expect(hasPictures(next.layers)).toBe(true);
    expect(contextData(next.layers)).not.toContain('AAAA');
  });
});

describe('a group whose objects blend with what is below it', () => {
  const blending = (record: Partial<LayerGroup>, inner: Partial<LayerGroup> = {}) =>
    blendsWithBelow(doc([layer('a', 0, ['G', 'H'], { blend: 'multiply' }), layer('b', 0, ['G'])], [group('G', record), group('H', inner)]), ['G']);
  it('is told from one that is painted as a whole', () => {
    expect(blending({ name: 'x' })).toBe(true);
    expect(blending({ opacity: 0.5 })).toBe(false);
    expect(blending({ name: 'x' }, { opacity: 0.5 })).toBe(false);
    expect(blending({ name: 'x' }, { blend: 'screen' })).toBe(true);
    expect(blendsWithBelow(doc([layer('a', 0, ['G'])]), ['G'])).toBe(false);
  });
});
