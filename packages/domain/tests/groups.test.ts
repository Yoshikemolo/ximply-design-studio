import { describe, expect, it } from 'vitest';
import { blankDocument, newLayer, parseDocument, svgExport, type Layer, type StudioDocument } from '../src/document';
import { gatherLayers, isPaintedGroup, moveInStack, namedGroups, paintedTree, patchGroup, plainGroup, pruneGroups, resolveGroups, stackRows, type LayerGroup, type Painted } from '../src/groups';
import { pdfDocument } from '../src/pdf';
import { rasterTarget } from '../src/rasterize';

const layer = (id: string, groupPath?: string[], extra: Partial<Layer> = {}): Layer => ({ ...newLayer('rectangle', id, { x: 0, y: 0 }), width: 10, height: 10, ...(groupPath ? { groupPath } : {}), ...extra });
const doc = (layers: Layer[], groups?: LayerGroup[]): StudioDocument => ({ ...blankDocument(), layers, ...(groups ? { groups } : {}) });
const group = (id: string, extra: Partial<LayerGroup> = {}): LayerGroup => ({ ...plainGroup(id), ...extra });
const ids = (layers: readonly Layer[]) => layers.map((item) => item.id).join(' ');
const shape = (items: Painted[]): unknown => items.map((item) => isPaintedGroup(item) ? { [item.group.id]: shape(item.items) } : item.id);
let count = 0;
const makeId = () => `new-${++count}`;

describe('what a document stores of its groups', () => {
  const read = (value: unknown) => parseDocument(JSON.stringify(value));
  it('opens an older document exactly as it was', () => {
    const old = doc([layer('a', ['G']), layer('b', ['G', 'H']), layer('c')]);
    expect(read(old)).toEqual(old);
    expect(read(old)).not.toHaveProperty('groups');
  });
  it('keeps the records of its groups and drops the ones nothing is in', () => {
    const kept = group('G', { name: 'Sky', opacity: 0.4, blend: 'multiply', visible: false, locked: true });
    expect(read(doc([layer('a', ['G'])], [kept, group('gone', { opacity: 0.1 })])).groups).toEqual([kept]);
  });
  it('refuses records that are not what they should be', () => {
    const bad: unknown[] = [null, {}, [null], [{ ...group('G'), opacity: 2 }], [{ ...group('G'), opacity: '1' }], [{ ...group('G'), blend: 'hue' }], [{ ...group('G'), visible: 1 }], [{ ...group('G'), extra: 1 }],
      [{ id: 'G' }], [{ ...group(''), opacity: 0.5 }], [{ ...group('G'), name: 'x'.repeat(151) }], [group('G'), group('G')], [{ ...group('G'), opacity: null }]];
    for (const groups of bad) expect(() => read({ ...doc([layer('a', ['G'])]), groups }), JSON.stringify(groups)).toThrow('Invalid group properties.');
    expect(() => read({ ...doc([layer('a')]), version: 1, groups: [] })).toThrow();
  });
  it('drops a record that says nothing', () => {
    expect(pruneGroups(doc([layer('a', ['G'])], [group('G')]))).not.toHaveProperty('groups');
  });
  it('tells apart two groups that an older import named the same', () => {
    const { document, id } = patchGroup(doc([layer('a', ['one', 'sky']), layer('b', ['two', 'sky'])]), ['two', 'sky'], { opacity: 0.5 }, () => 'fresh');
    expect(id).toBe('fresh');
    expect(document.layers.map((item) => item.groupPath)).toEqual([['one', 'sky'], ['two', 'fresh']]);
    expect(document.groups).toEqual([group('fresh', { opacity: 0.5 })]);
  });
  it('names the groups of an import and gives each an identity of its own', () => {
    const { layers, groups } = namedGroups([layer('a', ['Plan', 'sky']), layer('b', ['Plan', 'sky']), layer('c', ['Plan', 'sun']), layer('d')], makeId);
    expect(layers[0].groupPath).toEqual(layers[1].groupPath);
    expect(layers[2].groupPath![0]).toBe(layers[0].groupPath![0]);
    expect(groups.map((item) => item.name)).toEqual(['Plan', 'sky', 'sun']);
    expect(layers[3]).not.toHaveProperty('groupPath');
  });
});

describe('a group hidden or locked as a whole', () => {
  const source = doc([layer('a', ['G']), layer('b', ['G'], { visible: false }), layer('c', ['G', 'H'], { locked: true }), layer('d')], [group('G', { visible: false, locked: true })]);
  it('acts on everything in it and changes nothing it holds', () => {
    const before = structuredClone(source), acting = resolveGroups(source);
    expect(acting.layers.map((item) => [item.id, item.visible, item.locked])).toEqual([['a', false, true], ['b', false, true], ['c', false, true], ['d', true, false]]);
    expect(source).toEqual(before);
  });
  it('is left out of SVG, PDF and pictures', () => {
    const painted = doc([layer('a', ['G'], { fill: '#123456' }), layer('d', undefined, { fill: '#654321' })], [group('G', { visible: false })]);
    expect(svgExport(painted)).not.toContain('#123456');
    expect(svgExport(painted)).toContain('#654321');
    expect(pdfDocument([{ document: painted }]).data).not.toContain('0.071 0.204 0.337 rg');
    expect(rasterTarget(painted, [])!.ids).toEqual(['d']);
    expect(rasterTarget(painted, ['a'])).toBeNull();
  });
});

describe('what is painted together', () => {
  it('holds the members of a group with an opacity or a blend mode, nested groups included', () => {
    const layers = [layer('a'), layer('b', ['G']), layer('c', ['G', 'plain', 'H']), layer('d', ['G']), layer('e', ['plain'])];
    expect(shape(paintedTree(layers, [group('G', { opacity: 0.5 }), group('H', { blend: 'multiply' }), group('plain', { name: 'x' })]))).toEqual(['a', { G: ['b', { H: ['c'] }, 'd'] }, 'e']);
  });
  it('leaves the order of the stack alone when the members are apart, as older documents may have them', () => {
    expect(shape(paintedTree([layer('a', ['G']), layer('x'), layer('b', ['G'])], [group('G', { opacity: 0.5 })]))).toEqual([{ G: ['a'] }, 'x', { G: ['b'] }]);
  });
  it('is an isolated group in SVG, with the opacity once', () => {
    const svg = svgExport(doc([layer('a', ['G']), layer('b', ['G'])], [group('G', { opacity: 0.5, blend: 'multiply' })]));
    expect(svg.match(/opacity="0.5"/g)).toHaveLength(1);
    expect(svg).toMatch(/<g opacity="0.5" style="isolation:isolate;mix-blend-mode:multiply"><g [^>]*opacity="1"/);
  });
  it('is a transparency group in PDF, with its blend mode', () => {
    const { data } = pdfDocument([{ document: doc([layer('a', ['G']), layer('b', ['G', 'H'])], [group('G', { opacity: 0.5, blend: 'multiply' }), group('H', { opacity: 0.25 })]) }]);
    expect(data.match(/\/S \/Transparency \/I true/g)).toHaveLength(2);
    expect(data).toContain('/ca 0.5 /CA 0.5 /BM /Multiply');
    // The inner group is drawn by the outer one, and only the outer one by the page.
    const page = data.slice(0, data.indexOf('endstream')), form = data.slice(0, data.indexOf('/Fm0 Do'));
    expect(page).toContain('/Fm1 Do');
    expect(page).not.toContain('/Fm0 Do');
    expect(form.slice(form.lastIndexOf(' obj'))).toContain('/Subtype /Form');
    const start = Number(data.slice(data.lastIndexOf('startxref') + 9).trim().split('\n')[0]);
    [...data.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].forEach((match, index) => expect(data.slice(Number(match[1]))).toMatch(new RegExp(`^${index + 1} 0 obj`)));
  });
});

describe('the order of the stack', () => {
  const stack = [layer('a'), layer('b', ['G']), layer('c', ['G', 'H']), layer('d', ['G', 'H']), layer('e', ['G']), layer('f')];
  const path = (layers: Layer[], id: string) => layers.find((item) => item.id === id)!.groupPath;
  it('moves a group as one block, with the groups in it', () => {
    const up = moveInStack(stack, [{ group: ['G'] }], { layerId: 'f' }, 'above')!;
    expect(ids(up)).toBe('a f b c d e');
    expect(path(up, 'c')).toEqual(['G', 'H']);
  });
  it('takes objects into and out of a group, always beside its members', () => {
    const into = moveInStack(stack, [{ layerId: 'a' }], { group: ['G'] }, 'inside')!;
    expect(ids(into)).toBe('b c d e a f');
    expect(path(into, 'a')).toEqual(['G']);
    const beside = moveInStack(stack, [{ layerId: 'f' }], { layerId: 'c' }, 'above')!;
    expect(ids(beside)).toBe('a b c f d e');
    expect(path(beside, 'f')).toEqual(['G', 'H']);
    const out = moveInStack(stack, [{ layerId: 'c' }], { layerId: 'a' }, 'below')!;
    expect(ids(out)).toBe('c a b d e f');
    expect(path(out, 'c')).toBeUndefined();
    const outer = moveInStack(stack, [{ group: ['G', 'H'] }], { group: ['G'] }, 'above')!;
    expect(ids(outer)).toBe('a b e c d f');
    expect(path(outer, 'd')).toEqual(['H']);
  });
  it('refuses a place inside what moves, and groups too deep', () => {
    expect(moveInStack(stack, [{ group: ['G'] }], { group: ['G', 'H'] }, 'inside')).toBeNull();
    expect(moveInStack(stack, [{ group: ['G'] }], { layerId: 'c' }, 'above')).toBeNull();
    const deep = Array.from({ length: 16 }, (_, index) => `g${index}`);
    expect(moveInStack([layer('a', ['x']), layer('b', deep)], [{ group: ['x'] }], { group: deep }, 'inside')).toBeNull();
  });
  it('gathers the objects of a new group where the topmost of them is', () => {
    expect(ids(gatherLayers(stack, new Set(['a', 'e'])))).toBe('b c d a e f');
  });
  it('lists the stack from the top, with the contents of the open groups', () => {
    const list = (open: string[]) => stackRows(doc(stack, [group('H', { name: 'Inner' })]), new Set(open)).map((row) => '  '.repeat(row.depth) + (row.kind === 'layer' ? row.layer.id : `${row.path.at(-1)}(${row.members.length})${row.group.name}`));
    expect(list([])).toEqual(['f', 'G(4)', 'a']);
    expect(list(['G'])).toEqual(['f', 'G(4)', '  e', '  H(2)Inner', '  b', 'a']);
    expect(list(['G', 'G/H'])).toEqual(['f', 'G(4)', '  e', '  H(2)Inner', '    d', '    c', '  b', 'a']);
  });
});
