import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type MaterialGraph, changeNode, compileGraph, controlValue, fitGraph, graphLinks, orderedNodes, plainColor, setControl, validGraph } from '../src/material-graph';
import { MATERIAL_FAMILIES, READY_MATERIALS } from '../src/material-library';
import { emptyScene, newMaterial, validScene } from '../src/scene3d';

const { valid, invalid } = JSON.parse(readFileSync('packages/domain/tests/fixtures/material-graphs.json', 'utf-8')) as { valid: Record<string, unknown>; invalid: Record<string, unknown> };
const speckled = valid['speckled'] as MaterialGraph;

/** SC-0195: graphs of materials, their check, their shader text and the collection. */
describe('material graphs', () => {
  it('are checked with the cases the API shares', () => {
    for (const [name, graph] of Object.entries(valid)) expect(validGraph(graph), name).toBe(true);
    for (const [name, graph] of Object.entries(invalid)) expect(validGraph(graph), name).toBe(false);
  });
  it('use the same table of nodes as the API', () => {
    expect(JSON.parse(readFileSync('services/api/src/material_nodes.json', 'utf-8'))).toEqual(JSON.parse(readFileSync('packages/domain/src/material-nodes.json', 'utf-8')));
  });
  it('put each node after those it needs, and find circles', () => {
    expect(orderedNodes(speckled)!.map((node) => node.id)).toEqual(['p', 'n', 'r', 's']);
    expect(orderedNodes({ ...speckled, links: [...speckled.links, { from: ['r', 'color'], to: ['p', 'offset'] }] })).toBeNull();
  });
  it('become text that keeps its numbers apart', () => {
    const one = compileGraph(speckled), other = compileGraph(changeNode(speckled, 'n', { scale: 42 }));
    expect(other.code).toBe(one.code);
    expect(other.values.flat().filter((value, i) => value !== one.values.flat()[i])).toEqual([42]);
    expect(one.outputs).toEqual(['color']);
    // White is one in linear light, and half grey of the screen is 0.2159.
    expect(one.values.some((four) => Math.abs(four[0] - 0.21586) < 1e-4)).toBe(true);
    expect(one.code.includes('xds_noise(') && !one.code.includes('xds_cells(') && one.code.includes('return 0.0;')).toBe(true);
    // Nothing is written twice, not even what the colour and the height share.
    const both = compileGraph({ ...speckled, links: [...speckled.links, { from: ['n', 'value'], to: ['s', 'height'] }] });
    expect([both.outputs, both.code.split('= xds_noise(').length - 1]).toEqual([['color', 'height'], 1]);
    // An option is part of how it is built.
    expect(compileGraph(changeNode(speckled, 'r', { blend: 'smooth' })).code).not.toBe(one.code);
  });
  it('never carry names or text of the document into the shader', () => {
    const odd = JSON.parse(JSON.stringify(speckled).replaceAll('"n"', '"; discard; //"')) as MaterialGraph;
    expect(validGraph(odd)).toBe(true);
    expect(compileGraph(odd).code).toBe(compileGraph(speckled).code);
  });
  it('offer values by name', () => {
    const [size, dark] = speckled.controls;
    expect([controlValue(speckled, size), controlValue(speckled, dark)]).toEqual([1, '#808080']);
    const changed = setControl(setControl(speckled, size, 3), dark, '#123456');
    expect([controlValue(changed, size), controlValue(changed, dark), validGraph(changed), controlValue(speckled, size)]).toEqual([3, '#123456', true, 1]);
    expect([graphLinks(speckled, 'color'), graphLinks(speckled, 'height'), graphLinks(undefined, 'color')]).toEqual([true, false, false]);
  });
  it('leave one colour for those who cannot draw them', () => {
    const tone = (id: string) => plainColor(READY_MATERIALS.find((item) => item.id === id)!.graph!);
    expect([plainColor(speckled), tone('oak'), tone('marble-black'), tone('glass-frosted')]).toEqual(['#ffffff', '#b98a52', '#16181c', null]);
  });
  it('fit another size with their relief', () => {
    const small = fitGraph(speckled, 0.05), of = (id: string) => small.nodes.find((node) => node.id === id)!.values;
    expect([of('p')['size'], of('s')['relief'], of('n')['scale']]).toEqual([0.05, 0.001, 8]);
  });
});

describe('the collection of materials', () => {
  it('has valid materials with names of their own in every family', () => {
    expect(new Set(READY_MATERIALS.map((item) => item.id)).size).toBe(READY_MATERIALS.length);
    expect(new Set(READY_MATERIALS.map((item) => item.name)).size).toBe(READY_MATERIALS.length);
    for (const family of MATERIAL_FAMILIES) expect(READY_MATERIALS.filter((item) => item.family === family).length, family).toBeGreaterThanOrEqual(3);
    for (const { id, name, look, graph } of READY_MATERIALS) expect(validScene({ ...emptyScene(), materials: [newMaterial(id, name, { ...look, ...(graph ? { graph } : {}) })] }), id).toBe(true);
  });
  it('offers what can be changed inside its limits', () => {
    for (const { id, graph } of READY_MATERIALS) for (const control of graph?.controls ?? []) {
      const value = controlValue(graph!, control);
      if (typeof value === 'number' && control.max !== undefined) expect([id, control.name, value >= control.min! && value <= control.max]).toEqual([id, control.name, true]);
      expect(validGraph(setControl(graph!, control, value))).toBe(true);
    }
  });
});
