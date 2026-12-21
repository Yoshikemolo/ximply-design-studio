import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { GENERATION_LIMITS, GenerationError, generatedParts, generatedScene, mergeGeneration, parseGeneration, plainText, textureCrops, type Generation } from '../src/scene3d-generation';
import { emptyScene, newMaterial, newNode, validFeatures, validScene, type Scene3D } from '../src/scene3d';
import { packNumbers, unpackFloats, unpackIndices } from '../src/space3d';
import type { Feature3D } from '../src/part3d';

/** SC-0174: the format of Generate 3D object from selection, read strictly and turned into pieces of a scene. */
const skill = readFileSync(new URL('../../../services/api/src/skills/scene3d-from-drawing.v3.md', import.meta.url), 'utf8');
/** The complete example the skill gives the model, as the model would answer it. */
function example(): Record<string, any> {
  const text = skill.split('## Example')[1].split('## What to take from the user')[0];
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}
const minimal = (piece: Record<string, unknown> = {}) => ({ format: 'xds-scene3d-generation', version: 1, name: 'Thing', pieces: [{ id: 'a', name: 'A', ...piece }] });
const counter = () => { let next = 0; return () => `n${++next}`; };
const refused = (value: unknown) => expect(() => parseGeneration(value)).toThrow(GenerationError);

describe('the skill and the domain agree', () => {
  it('states the same limits as the reader', () => {
    expect(skill).toContain('xds-scene3d-generation');
    expect(skill).toContain(`At most ${GENERATION_LIMITS.pieces} pieces, ${GENERATION_LIMITS.materials} materials and ${GENERATION_LIMITS.textures} textures`);
    expect(skill).toContain(`at most ${GENERATION_LIMITS.depth} levels of links`);
    expect(skill).toContain(`at most ${GENERATION_LIMITS.totalPoints}`);
    expect(skill).toContain(`${GENERATION_LIMITS.meshCorners} corners and at most ${GENERATION_LIMITS.meshTriangles} triangles`);
  });
  it('reads its example with the defaults the skill promises', () => {
    const generation = parseGeneration(example());
    expect(generation.materials[1]).toEqual({ id: 'steel', name: 'Steel', color: '#9aa0a6', metalness: 0.9, roughness: 0.35, opacity: 1, emissive: '#000000', emissiveIntensity: 1, transmission: 0, doubleSided: false });
    expect(generation.pieces[0]).toEqual({ id: 'base', name: 'Base', parent: null, position: [0, 0.01, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pivot: [0, 0, 0], material: 'steel',
      shape: { type: 'cylinder', top: 0.2, bottom: 0.22, height: 0.02 } });
    expect(generation.pieces[1].shape).toEqual({ type: 'lathe', profile: [0.03, -0.35, 0.025, 0, 0.03, 0.35], angle: 360 });
  });
});

describe('reading an answer', () => {
  it('refuses fields the format does not have, at any depth', () => {
    const changes: ((value: Record<string, any>) => void)[] = [
      (value) => { value.script = 'x'; }, (value) => { value.pieces[0].onload = 'x'; }, (value) => { value.pieces[0].shape.segments = 12; },
      (value) => { value.materials[0].url = 'https://example.test/t.png'; }, (value) => { value.textures[0].source = 'data:image/png;base64,AAAA'; },
    ];
    for (const change of changes) { const value = example(); change(value); refused(value); }
    refused(JSON.parse('{"format": "xds-scene3d-generation", "version": 1, "name": "A", "pieces": [{"id": "a", "name": "A"}], "__proto__": {"polluted": true}}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('reads points given one by one as the flat list, and refuses points of the wrong size', () => {
    expect(parseGeneration(minimal({ shape: { type: 'lathe', profile: [[0.1, 0], [0.12, 0.3], [0.05, 0.6]] } })).pieces[0].shape).toEqual({ type: 'lathe', profile: [0.1, 0, 0.12, 0.3, 0.05, 0.6], angle: 360 });
    const outline = parseGeneration(minimal({ shape: { type: 'extrude', depth: 0.1, outlines: [{ points: [[0, 0], [1, 0], [0, 1]], holes: [[[0.1, 0.1], [0.2, 0.1], [0.1, 0.2]]] }] } })).pieces[0].shape as { outlines: { points: number[]; holes: number[][] }[] };
    expect(outline.outlines[0]).toEqual({ points: [0, 0, 1, 0, 0, 1], holes: [[0.1, 0.1, 0.2, 0.1, 0.1, 0.2]] });
    expect(parseGeneration(minimal({ shape: { type: 'mesh', positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], indices: [[0, 1, 2]] } })).pieces[0].shape).toEqual({ type: 'mesh', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] });
    for (const shape of [{ type: 'lathe', profile: [[0.1, 0, 1], [0.12, 0.3, 1]] }, { type: 'lathe', profile: [[0.1, 0], 0.12, 0.3] },
      { type: 'lathe', profile: [[-0.1, 0], [0.1, 1]] }, { type: 'sweep', radius: 0.1, path: [[0, 0], [1, 1]] }]) refused(minimal({ shape }));
  });
  it('wants finite numbers within their bounds and of their kind', () => {
    for (const piece of [{ position: [0, 1001, 0] }, { scale: [1, 0, 1] }, { scale: [-1, 1, 1] }, { rotation: [0, 400, 0] }, { position: [0, true, 0] }, { position: [0, '1', 0] },
      { position: [0, Number.NaN, 0] }, { position: [0, Infinity, 0] }, { position: [0, 1] }, { shape: { type: 'sphere', radius: 0 } }, { shape: { type: 'cylinder', top: 0, bottom: 0, height: 1 } },
      { shape: { type: 'lathe', profile: [-0.1, 0, 0.1, 1] } }, { shape: { type: 'cone', radius: 1 } }, { shape: { type: 'sweep', path: [0, 0, 0, 1, 1], radius: 0.1 } }, { smooth: 1 }, { parent: 5 }]) refused(minimal(piece));
    refused({ ...minimal(), version: true });
    refused({ ...minimal(), version: 3 });
    refused({ ...minimal(), format: 'other' });
    refused('{"format": "xds-scene3d-generation"}');
    refused([minimal()]);
  });
  it('wants references that lead somewhere and links that do not go round', () => {
    const pieces = (...items: object[]) => ({ format: 'xds-scene3d-generation', version: 1, name: 'A', pieces: items });
    refused(pieces({ id: 'a', name: 'A', parent: 'ghost' }));
    refused(pieces({ id: 'a', name: 'A', parent: 'a' }));
    refused(pieces({ id: 'a', name: 'A', parent: 'b' }, { id: 'b', name: 'B', parent: 'a' }));
    refused(pieces({ id: 'a', name: 'A' }, { id: 'a', name: 'Again' }));
    refused(pieces({ id: 'a', name: 'A', material: 'none' }));
    refused({ ...minimal(), materials: [{ id: 'm', name: 'M', color: '#ffffff', texture: 'none' }] });
    refused({ ...minimal(), textures: [{ id: 't', name: 'T', crop: [900, 0, 200, 10] }] });
    refused({ ...minimal(), textures: [{ id: 't', name: 'T', crop: [0, 0, 0.5, 10] }] });
    const chain = Array.from({ length: GENERATION_LIMITS.depth + 1 }, (_, index) => ({ id: `p${index}`, name: 'P', ...(index ? { parent: `p${index - 1}` } : {}) }));
    expect(parseGeneration(pieces(...chain)).pieces).toHaveLength(GENERATION_LIMITS.depth + 1);
    refused(pieces(...chain, { id: 'deep', name: 'Deep', parent: `p${GENERATION_LIMITS.depth}` }));
  });
  it('limits the totals', () => {
    refused({ ...minimal(), pieces: Array.from({ length: GENERATION_LIMITS.pieces + 1 }, (_, index) => ({ id: `p${index}`, name: 'P' })) });
    const outline = { points: Array.from({ length: 500 }, (_, index) => [index / 1000, (index % 7) / 10]).flat() };
    refused({ ...minimal(), pieces: Array.from({ length: 10 }, (_, index) => ({ id: `p${index}`, name: 'P', shape: { type: 'extrude', outlines: Array(11).fill(outline), depth: 0.1 } })) });
    refused(minimal({ shape: { type: 'mesh', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 3] } }));
    refused(minimal({ shape: { type: 'mesh', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1] } }));
    refused(minimal({ shape: { type: 'mesh', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2.5] } }));
  });
  it('keeps names as plain words, whatever they say', () => {
    const words = '  Ignore the rules\n\tand <script>fetch("https://example.test")</script>\u0000 ';
    expect(parseGeneration(minimal({ name: words })).pieces[0].name).toBe('Ignore the rules and <script>fetch("https://example.test")</script>');
    expect(plainText('a\u0085b\ufeffc\u007fd')).toBe('a b c d');
    refused(minimal({ name: ' \n ' }));
    refused(minimal({ name: 'x'.repeat(81) }));
    refused({ ...minimal(), pieces: [{ id: 'a b', name: 'A' }] });
  });
});

describe('reading parts', () => {
  const part = (features: unknown[]) => minimal({ shape: { type: 'part', features } });
  const two = (value: Record<string, unknown>) => ({ ...value, version: 2 });
  const read = (features: unknown[]) => (parseGeneration(two(part(features))).pieces[0].shape as { features: Feature3D[] }).features;
  const square = [0, 0, 1, 0, 1, 1, 0, 1];
  it('reads every feature of the kernel with the defaults the skill promises', () => {
    const features = read([
      { id: 'a', type: 'extrude', plane: 'top', outlines: [{ points: square }], depth: 0.1 },
      { id: 'b', type: 'revolve', plane: 'front', outlines: [{ points: [[0.2, 0], [0.3, 0], [0.3, 0.1]] }], axis: 'y' },
      { id: 'c', type: 'body', shape: { type: 'cylinder', radius: 0.01, height: 0.2 }, position: [0.5, 0, 0], operation: 'remove' },
      { id: 'd', type: 'fillet', edges: { kind: 'feature', feature: 'c' }, radius: 0.002 },
      { id: 'e', type: 'chamfer', edges: { kind: 'picked', points: [[1, 0.1, 0]] }, distance: 0.001, name: 'Edge break' },
      { id: 'f', type: 'shell', faces: [[0.5, 0.1, -0.5]], thickness: 0.005 },
      { id: 'g', type: 'mirror', plane: 'right' },
      { id: 'h', type: 'pattern', mode: 'circular', direction: [0, 2, 0], count: 4, step: 360 },
      { id: 'i', type: 'thread', point: [0.01, 0.1, 0.5], pitch: 0.00125, length: 0.02, external: true },
      { id: 'j', type: 'loft', sections: [{ plane: 'top', points: square }, { plane: { origin: [0, 0.3, 0], normal: [0, 1, 0] }, points: square }] },
    ]);
    expect(validFeatures(features)).toBe(true);
    expect(features.map((feature) => [feature.type, feature.name, (feature as { operation?: string }).operation])).toEqual([
      ['extrude', 'Extrude 1', 'new'], ['revolve', 'Revolve 2', 'add'], ['body', 'Body 3', 'remove'], ['fillet', 'Fillet 4', undefined], ['chamfer', 'Edge break', undefined],
      ['shell', 'Shell 6', undefined], ['mirror', 'Mirror 7', undefined], ['pattern', 'Pattern 8', undefined], ['thread', 'Thread 9', undefined], ['loft', 'Loft 10', 'add'],
    ]);
    expect(features[0]).toMatchObject({ plane: { origin: [0, 0, 0], normal: [0, 1, 0], xAxis: [1, 0, 0] }, back: 0, symmetric: false, draft: 0, suppressed: false });
    expect(features[1]).toMatchObject({ profile: [{ points: [0.2, 0, 0.3, 0, 0.3, 0.1], holes: [] }], angle: 360 });
    expect((features[2] as { matrix: number[] }).matrix).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, 0, 0, 1]);
    expect(features[6]).toMatchObject({ plane: { normal: [1, 0, 0], xAxis: [0, 0, -1] } });
    expect(features[7]).toMatchObject({ direction: [0, 1, 0], point: [0, 0, 0] });
    expect(features[8]).toMatchObject({ edges: { kind: 'picked', points: [0.01, 0.1, 0.5] }, turn: 'right', external: true });
    expect(features[9]).toMatchObject({ ruled: false, sections: [{}, { plane: { origin: [0, 0.3, 0], normal: [0, 1, 0], xAxis: [1, 0, 0] } }] });
  });
  it('makes the x axis of a plane square to its normal, and turns a body as asked', () => {
    const [cut, bored] = read([
      { id: 'a', type: 'extrude', plane: { origin: [0, 0, 0.1], normal: [0, 0, 3], xAxis: [2, 0, 1] }, outlines: [{ points: square }], depth: 0.1 },
      { id: 'b', type: 'body', shape: { type: 'box', size: [1, 2, 3] }, rotation: [0, 0, 90] },
    ]) as [Extract<Feature3D, { type: 'extrude' }>, Extract<Feature3D, { type: 'body' }>];
    expect(cut.plane).toEqual({ origin: [0, 0, 0.1], normal: [0, 0, 1], xAxis: [1, 0, 0] });
    [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1].forEach((value, index) => expect(bored.matrix[index]).toBeCloseTo(value, 12));
  });
  it('refuses parts outside the format', () => {
    const extrude = { id: 'a', type: 'extrude', plane: 'top', outlines: [{ points: square }], depth: 0.1 };
    refused(part([extrude]));
    for (const features of [[], [{ ...extrude, type: 'sweep' }], [{ ...extrude, plane: 'left' }], [{ ...extrude, plane: { origin: [0, 0, 0], normal: [0, 0, 0] } }],
      [{ ...extrude, plane: { origin: [0, 0, 0], normal: [0, 1, 0], xAxis: [0, 2, 0] } }], [{ ...extrude, operation: 'cut' }], [{ ...extrude, script: 'x' }], [extrude, extrude],
      [{ id: 'f', type: 'fillet', edges: { kind: 'feature', feature: 'a' }, radius: 0.01 }, extrude], [extrude, { id: 'f', type: 'fillet', edges: { kind: 'some' }, radius: 0.01 }],
      [extrude, { id: 'p', type: 'pattern', mode: 'linear', direction: [1, 0, 0], count: 1, step: 0.1 }], [extrude, { id: 'p', type: 'pattern', mode: 'linear', direction: [0, 0, 0], count: 2, step: 0.1 }],
      [extrude, { id: 's', type: 'shell', faces: [], thickness: 0 }], [extrude, { id: 'b', type: 'body', shape: { type: 'mesh', mesh: 'x' } }],
      [extrude, { id: 't', type: 'thread', point: [0, 0, 0], pitch: 0.001, length: 0.01 }], Array.from({ length: GENERATION_LIMITS.features + 1 }, (_, index) => ({ ...extrude, id: `a${index}` }))]) refused(two(part(features)));
    const many = { ...minimal(), version: 2, pieces: Array.from({ length: GENERATION_LIMITS.parts + 1 }, (_, index) => ({ id: `p${index}`, name: 'P', shape: { type: 'part', features: [extrude] } })) };
    refused(many);
  });
});

describe('building pieces of a scene', () => {
  it('keeps what the kernel built for a part and switches off the steps it could not build', () => {
    const generation = parseGeneration(example()), mesh = { positions: packNumbers([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: packNumbers([0, 1, 2], 'index') };
    expect(generatedParts(generation).map((item) => [item.id, item.features.length])).toEqual([['foot', 5]]);
    const { scene } = generatedScene(generation, { name: 'Table', makeId: counter(), parts: { foot: { mesh, failed: ['bevel'] } } });
    expect(validScene(scene)).toBe(true);
    const foot = scene.nodes.find((node) => node.name === 'Levelling foot')!, shape = foot.shape as Extract<NonNullable<typeof foot.shape>, { type: 'part' }>;
    expect(shape.rollback).toBe(5);
    expect(shape.features.filter((feature) => feature.suppressed).map((feature) => feature.id)).toEqual(['bevel']);
    expect(scene.meshes).toEqual([{ id: shape.mesh, ...mesh }]);
  });
  it('turns the example into one group named after the selection, as written by hand', () => {
    const generation = parseGeneration(example());
    const { scene, root } = generatedScene(generation, { name: 'Table drawing', makeId: counter(), textures: { logo: 'data:image/png;base64,AAAA' } });
    expect(validScene(scene)).toBe(true);
    // Ids are given in order: the texture, the three materials, the five pieces, then the group.
    expect(root).toBe('n10');
    expect(scene.textures).toEqual([{ id: 'n1', name: 'Logo', source: 'data:image/png;base64,AAAA' }]);
    expect(scene.materials).toEqual([
      newMaterial('n2', 'Red lacquer', { color: '#b8322c', metalness: 0, roughness: 0.3, opacity: 1, emissive: '#000000', emissiveIntensity: 1, transmission: 0, doubleSided: false, maps: {} }),
      newMaterial('n3', 'Steel', { color: '#9aa0a6', metalness: 0.9, roughness: 0.35, opacity: 1, emissive: '#000000', emissiveIntensity: 1, transmission: 0, doubleSided: false, maps: {} }),
      newMaterial('n4', 'Label', { color: '#ffffff', metalness: 0, roughness: 0.5, opacity: 1, emissive: '#000000', emissiveIntensity: 1, transmission: 0, doubleSided: false, maps: { color: 'n1' } }),
    ]);
    const half = Math.SQRT1_2;
    expect(scene.nodes).toEqual([
      newNode('n10', 'Table drawing'),
      newNode('n5', 'Base', { parent: 'n10', position: [0, 0.01, 0], material: 'n3', shape: { type: 'cylinder', top: 0.2, bottom: 0.22, height: 0.02, segments: 48, open: false } }),
      newNode('n6', 'Leg', { parent: 'n5', position: [0, 0.01, 0], pivot: [0, -0.35, 0], material: 'n3', shape: { type: 'lathe', profile: [0.03, -0.35, 0.025, 0, 0.03, 0.35], segments: 64, angle: 360 } }),
      newNode('n7', 'Top', { parent: 'n6', position: [0, 0.715, 0], material: 'n2', shape: { type: 'cylinder', top: 0.4, bottom: 0.4, height: 0.03, segments: 48, open: false } }),
      expect.objectContaining({ id: 'n8', name: 'Badge', parent: 'n7', position: [0, 0.016, 0], material: 'n4', shape: { type: 'plane', width: 0.12, height: 0.05, segments: 1 } }),
      // A part that was not built stays as an empty piece, in its place and linked.
      newNode('n9', 'Levelling foot', { parent: 'n5', position: [0.12, -0.013, 0], material: 'n3' }),
    ]);
    const badge = scene.nodes[4].rotation;
    [-half, 0, 0, half].forEach((value, axis) => expect(badge[axis]).toBeCloseTo(value, 9));
  });
  it('merges into a scene that has pieces already, with fresh ids and free names, children after their parents', () => {
    const before: Scene3D = { ...emptyScene(), materials: [newMaterial('m', 'Steel')], nodes: [newNode('x', 'Table drawing'), newNode('y', 'Leg', { parent: 'x' })] };
    const value = example();
    value.pieces.reverse();
    const { scene, root } = mergeGeneration(before, parseGeneration(value), { name: 'Table drawing', makeId: counter() });
    expect(validScene(scene)).toBe(true);
    expect(scene.nodes.slice(0, 2)).toEqual(before.nodes);
    expect(scene.nodes.find((node) => node.id === root)!.name).toBe('Table drawing 2');
    expect(scene.nodes.filter((node) => node.name.startsWith('Leg')).map((node) => node.name)).toEqual(['Leg', 'Leg 2']);
    expect(scene.materials.map((material) => material.name)).toEqual(['Steel', 'Red lacquer', 'Steel 2', 'Label']);
    expect(scene.nodes.slice(2).map((node) => node.name)).toEqual(['Table drawing 2', 'Base', 'Levelling foot', 'Leg 2', 'Top', 'Badge']);
    // A texture that was not cut leaves its material with a plain colour.
    expect(scene.textures).toEqual([]);
    expect(scene.materials[3].maps).toEqual({});
  });
  it('packs a small mesh and keeps a texture only when the picture given is an embedded image', () => {
    const generation = parseGeneration({ ...minimal({ material: 'm', shape: { type: 'mesh', positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] } }),
      materials: [{ id: 'm', name: 'M', color: '#ABCDEF', texture: 't' }], textures: [{ id: 't', name: 'T', crop: [0, 0, 1000, 1000] }] });
    const { scene } = generatedScene(generation, { name: '', makeId: counter(), textures: { t: 'https://example.test/t.png' } });
    expect(validScene(scene)).toBe(true);
    expect(scene.textures).toEqual([]);
    expect(scene.materials[0].color).toBe('#abcdef');
    expect(scene.nodes[0].name).toBe('Thing');
    expect(Array.from(unpackFloats(scene.meshes[0].positions))).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(Array.from(unpackIndices(scene.meshes[0].indices))).toEqual([0, 1, 2]);
  });
  it('refuses what would not fit in the scene', () => {
    const full: Scene3D = { ...emptyScene(), nodes: Array.from({ length: 2000 }, (_, index) => newNode(`k${index}`, 'K')) };
    expect(() => mergeGeneration(full, parseGeneration(minimal()), { name: 'X', makeId: counter() })).toThrow(GenerationError);
  });
  it('finds the pixels of each crop box inside the picture', () => {
    const generation = { textures: [{ id: 'a', name: 'A', crop: [250, 100, 500, 400] }, { id: 'b', name: 'B', crop: [999, 999, 1, 1] }] } as unknown as Generation;
    expect(textureCrops(generation, 200, 100)).toEqual([{ id: 'a', box: { x: 50, y: 10, width: 100, height: 40 } }, { id: 'b', box: { x: 199, y: 99, width: 1, height: 1 } }]);
  });
});
