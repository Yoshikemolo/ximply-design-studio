// @vitest-environment happy-dom
import '@angular/compiler';
import { Injector, runInInjectionContext, ɵChangeDetectionScheduler as Scheduler, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { readFileSync } from 'node:fs';
import opencascade from 'replicad-opencascadejs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorService } from '../src/app/editor.service';
import { ModelingService } from '../src/app/modeling.service';
import { translate } from '../src/app/i18n';
import type { Feature3D } from '../../../packages/domain/src/part3d';
import { HOLE, RIB, RING } from '../../../packages/domain/tests/fixtures/drawn-outlines';
import { createKernelHandler } from '../../../packages/cad-kernel/src/handler';
import { generatedParts, mergeGeneration, parseGeneration } from '../../../packages/domain/src/scene3d-generation';
import { Mesh3D, PRIMITIVES, Scene3D, Shape3D, emptyScene, newNode, validScene, worldMatrix } from '../../../packages/domain/src/scene3d';
import { packNumbers, unpackFloats, unpackIndices } from '../../../packages/domain/src/space3d';

// The solid kernel takes seconds to load and to build under coverage on a shared runner.
vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

/** SC-0175: combining pieces never loses one when the solid kernel cannot do it. */
const built = { positions: packNumbers([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: packNumbers([0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: packNumbers([0, 1, 2], 'index'), lines: '' };
function workspace(code?: string, at = -1) {
  const editor = new EditorService(), injector = Injector.create({ providers: [{ provide: SCOPE, useValue: 'root' }, { provide: Scheduler, useValue: { notify() {}, runningTick: false } }] });
  const modeling = runInInjectionContext(injector, () => new ModelingService(editor));
  modeling.commit({ ...emptyScene(), nodes: ['a', 'b', 'c'].map((id) => newNode(id, id, { shape: PRIMITIVES.box })) });
  // The last piece is the one that fails, when one does and no other is asked for.
  (modeling as unknown as { kernel: unknown }).kernel = { buildPart: async (features: Feature3D[]) => ({ ...built, errors: code ? [{ feature: features.at(at)!.id, code, message: '' }] : [] }) };
  modeling.pick('a'); modeling.pick('b', true); modeling.pick('c', true);
  return modeling;
}
beforeEach(() => localStorage.clear());

describe('booleans in the 3D workspace', () => {
  it('leaves one part when every piece can be combined', async () => {
    const modeling = workspace();
    await modeling.combine('union');
    expect(modeling.scene().nodes.map((node) => [node.id, node.shape?.type])).toEqual([['a', 'part']]);
  });
  it('keeps the first piece when its own shape is what fails, and names the piece that did', async () => {
    for (const [at, name] of [[0, 'a'], [1, 'b'], [2, 'c']] as const) for (const how of ['union', 'subtract', 'intersect'] as const) {
      const modeling = workspace('open-mesh', at), before = modeling.layer()!.scene3d;
      await modeling.combine(how);
      expect(modeling.layer()!.scene3d).toBe(before);
      expect(translate(modeling.message(), 'en')).toContain(`“${name}” is not closed`);
      expect(translate(modeling.message(), 'es')).toContain(`«${name}» no está cerrada`);
    }
  });
  it('keeps a piece that cannot start a part when a round or a sketch is added to it', async () => {
    const sketch: Feature3D = { id: 'x', name: 'Extrude', suppressed: false, type: 'extrude', plane: { origin: [0, 0, 0], normal: [0, 0, 1], xAxis: [1, 0, 0] }, profile: [{ points: [0, 0, 1, 0, 0, 1], holes: [] }], depth: 1, back: 0, symmetric: false, draft: 0, operation: 'add' };
    for (const change of [(m: ModelingService) => m.edges('fillet', 0.1), (m: ModelingService) => m.addFeature('c', sketch)]) {
      const modeling = workspace('open-mesh', 0), before = modeling.layer()!.scene3d;
      await change(modeling);
      expect(modeling.layer()!.scene3d).toBe(before);
      expect(translate(modeling.message(), 'en')).toContain('“c”');
    }
  });
  it('goes on with a part whose own step was failing already', async () => {
    const modeling = workspace();
    await modeling.combine('union');
    const steps = (modeling.scene().nodes[0].shape as { features: Feature3D[] }).features;
    modeling.commit({ ...modeling.scene(), nodes: [...modeling.scene().nodes, newNode('d', 'd', { shape: PRIMITIVES.box })] });
    (modeling as unknown as { kernel: unknown }).kernel = { buildPart: async () => ({ ...built, errors: [{ feature: steps[1].id, code: 'kernel', message: '' }] }) };
    modeling.pick('a'); modeling.pick('d', true);
    await modeling.combine('union');
    expect(modeling.scene().nodes.map((node) => node.id)).toEqual(['a']);
  });
  it('names the piece that cannot be combined at all, as its name was written', async () => {
    const modeling = workspace();
    modeling.commit({ ...modeling.scene(), nodes: modeling.scene().nodes.map((node) => (node.id === 'b' ? { ...node, name: 'Union $& {name}', shape: PRIMITIVES.plane } : node)) });
    await modeling.combine('union');
    expect(translate(modeling.message(), 'en')).toContain('“Union $& {name}” is a plane');
    expect(translate(modeling.message(), 'es')).toContain('«Union $& {name}» es un plano');
  });
  it('keeps every piece as it was, chosen, and says why when one fails', async () => {
    for (const code of ['empty-result', 'nothing-to-cut', 'open-mesh', 'mesh-too-large', 'unsupported-placement', 'invalid-result', 'kernel']) {
      const modeling = workspace(code), before = modeling.layer()!.scene3d;
      await modeling.combine('subtract');
      expect(modeling.layer()!.scene3d).toBe(before);
      expect(modeling.selection()).toEqual(['a', 'b', 'c']);
      expect(modeling.message()).not.toBe('');
      expect(translate(modeling.message(), 'es')).not.toBe(translate(modeling.message(), 'en'));
      expect(modeling.busy()).toBe('');
      expect(modeling.partErrors()).toEqual({});
    }
  });
});

/** With the real solid kernel, asked as the worker is: complex pieces as the owner has them. */
const answer = createKernelHandler(() => opencascade() as never);
const kernel = { buildPart: async (features: Feature3D[], bodies: Record<string, Mesh3D>) => {
  const { response } = await answer({ id: 1, kind: 'build', features, bodies, options: {} });
  if (response.ok && response.kind === 'build') return response.result;
  throw new Error('refused');
} };
function open(scene: Scene3D) {
  const modeling = workspace();
  (modeling as unknown as { kernel: unknown }).kernel = kernel;
  modeling.commit(scene);
  modeling.pick(null);
  return modeling;
}
function volume(scene: Scene3D, id: string): number {
  const shape = scene.nodes.find((node) => node.id === id)!.shape as { mesh: string }, mesh = scene.meshes.find((item) => item.id === shape.mesh)!, p = unpackFloats(mesh.positions), t = unpackIndices(mesh.indices);
  let sum = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3];
    sum += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  // The volume in the scene: a piece may keep its size in its scale or in its shape.
  return (sum / 6) * Math.abs(scene.nodes.find((node) => node.id === id)!.scale.reduce((all, value) => all * value, 1));
}
const tube: Shape3D = { type: 'sweep', path: [-1, 0, 0, 1, 0, 0], radius: 0.2, section: [], segments: 8, sides: 16, closed: false };
/** The area of the regular polygon of 16 sides a tube has for a section. */
const section = 8 * 0.04 * Math.sin(Math.PI / 8);

describe('booleans of complex pieces with the solid kernel', () => {
  it('combines the pieces of a generated object, linked as they come, into one part', async () => {
    const skill = readFileSync('services/api/src/skills/scene3d-from-drawing.v3.md', 'utf8');
    const generation = parseGeneration(JSON.parse(skill.split('## Example')[1].split('## What to take from the user')[0].replace(/^[^{]*/, '')));
    const [foot] = generatedParts(generation), { errors, ...mesh } = await kernel.buildPart(foot.features, {});
    expect(errors).toEqual([]);
    let count = 0;
    const { scene } = mergeGeneration(emptyScene(), generation, { name: 'Table', makeId: () => `p${++count}`, parts: { [foot.id]: { mesh, failed: [] } } });
    const id = (name: string) => scene.nodes.find((node) => node.name === name)!.id, modeling = open(scene);
    // The foot is a part with a thread, the leg a turned profile that others hang from.
    modeling.pick(id('Base')); for (const name of ['Leg', 'Top', 'Levelling foot']) modeling.pick(id(name), true);
    await modeling.combine('union');
    const next = modeling.scene();
    expect(modeling.message()).toBe('');
    expect(next.nodes.filter((node) => node.shape).map((node) => node.name).sort()).toEqual(['Badge', 'Base']);
    expect(validScene(next)).toBe(true);
    worldMatrix(next, id('Badge')).forEach((value, i) => expect(value).toBeCloseTo(worldMatrix(scene, id('Badge'))[i], 9));
    const frustum = (a: number, b: number, h: number) => (Math.PI * h / 3) * (a * a + a * b + b * b), whole = frustum(0.22, 0.2, 0.02) + 2 * frustum(0.03, 0.025, 0.35) + Math.PI * 0.16 * 0.03;
    // The foot adds a few cubic centimetres at most, and part of it lies inside the base.
    const made = volume(next, id('Base'));
    expect(made).toBeGreaterThan(whole * 0.995);
    expect(made).toBeLessThan(whole * 1.005 + Math.PI * 0.02 ** 2 * 0.006);
  });
  it('cuts with a tube, also once it is a plain mesh, and keeps both when the target is open', async () => {
    const nodes = [newNode('a', 'Block', { shape: PRIMITIVES.box }), newNode('t', 'Tube', { shape: tube })], modeling = open({ ...emptyScene(), nodes });
    await modeling.convertToMesh(['t']);
    modeling.pick('a'); modeling.pick('t', true);
    await modeling.combine('subtract');
    expect(modeling.message()).toBe('');
    expect(volume(modeling.scene(), 'a')).toBeCloseTo(1 - section, 4);
    const corners = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1], walls = [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
    // Without its floor and its lid a box has no inside: neither piece is lost, whichever stays.
    const open2 = { ...emptyScene(), nodes: [newNode('o', 'Open', { shape: { type: 'mesh', mesh: 'm' } }), nodes[0]], meshes: [{ id: 'm', positions: packNumbers(corners), indices: packNumbers(walls, 'index') }] };
    for (const order of [['o', 'a'], ['a', 'o']]) for (const how of ['union', 'subtract', 'intersect'] as const) {
      const other = open(open2), before = other.layer()!.scene3d;
      other.pick(order[0]); other.pick(order[1], true);
      await other.combine(how);
      expect(other.layer()!.scene3d).toBe(before);
      expect(other.message()).toMatch(/not closed/);
      expect(translate(other.message(), 'en')).toContain('“Open”');
    }
  });
  it('uses a part made by a boolean as the tool of another, in a stretched target', async () => {
    const modeling = open({ ...emptyScene(), nodes: [newNode('a', 'Slab', { shape: PRIMITIVES.box, scale: [4, 1, 4] }), newNode('b', 'Peg', { shape: { type: 'box', size: [1, 2, 1], segments: [1, 1, 1] } }), newNode('c', 'Bore', { shape: { type: 'cylinder', top: 0.25, bottom: 0.25, height: 3, segments: 48, open: false } })] });
    modeling.pick('b'); modeling.pick('c', true);
    await modeling.combine('subtract');
    modeling.pick('a'); modeling.pick('b', true);
    await modeling.combine('subtract');
    expect(modeling.message()).toBe('');
    // The square hole keeps the round core its own hole left: measured in the scene.
    expect(Math.abs(volume(modeling.scene(), 'a') - (16 - 1 + Math.PI * 0.0625))).toBeLessThan(5e-3);
    expect(validScene(modeling.scene())).toBe(true);
  });
  it('builds the drawing of the owner: a plate, an arch and two ribs united, bored by four cylinders, and tapped', async () => {
    const area = (p: readonly number[]) => { let sum = 0; for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; sum += p[i] * p[j + 1] - p[i + 1] * p[j]; } return Math.abs(sum / 2); };
    /** The part of an outline below a height. */
    const below = (p: readonly number[], top: number) => {
      const out: number[] = [];
      for (let i = 0; i < p.length; i += 2) {
        const [x, y, u, v] = [p[i], p[i + 1], p[(i + 2) % p.length], p[(i + 3) % p.length]];
        if (y <= top) out.push(x, y);
        if (y <= top !== v <= top) out.push(x + ((u - x) * (top - y)) / (v - y), top);
      }
      return out;
    };
    const plate = 1.4 * 0.2 * 1.8, walls = (area(RING) - area(HOLE) + 2 * area(RIB)) * 0.2, sunk = (area(below(RING, -0.45)) + 2 * area(below(RIB, -0.183254))) * 0.2, bores = 4 * Math.PI * 0.05 ** 2 * 0.2;
    const drawn = (points: number[], holes: number[][], bevel: number): Shape3D => ({ type: 'extrude', outlines: [{ points, holes }], depth: 0.2, bevel, bevelSegments: bevel ? 3 : 0 });
    // The top of the plate lies at zero; the arch and the ribs stand five hundredths deep in it.
    const scene = (bevel: number): Scene3D => ({ ...emptyScene(), nodes: [
      newNode('plate', 'Plate', { shape: PRIMITIVES.box, scale: [1.4, 0.2, 1.8], position: [0, -0.1, 0] }), newNode('ring', 'Ellipse', { shape: drawn(RING, [HOLE], bevel), position: [0, 0.45, 0] }),
      newNode('rib1', 'Rib', { shape: drawn(RIB, [], bevel), position: [0, 0.183254, 0.4] }), newNode('rib2', 'Rib 2', { shape: drawn(RIB, [], bevel), position: [0, 0.183254, -0.4] }),
      ...[[-0.6, -0.8], [0.6, -0.8], [-0.6, 0.8], [0.6, 0.8]].map(([x, z], i) => newNode(`bolt${i}`, `Cylinder ${i}`, { shape: { type: 'cylinder', top: 0.05, bottom: 0.05, height: 0.6, segments: 48, open: false }, position: [x, -0.1, z] })),
    ] });
    for (const [bevel, meshes] of [[0, false], [0.01, false], [0.01, true]] as const) {
      const modeling = open(scene(bevel)), choose = (...ids: string[]) => ids.forEach((id, i) => modeling.pick(id, i > 0)), all = modeling.scene().nodes.map((node) => node.id);
      if (meshes) expect(await modeling.convertToMesh(all)).toBe(true);
      choose('plate', 'ring', 'rib1', 'rib2');
      await modeling.combine('union');
      expect(modeling.message()).toBe('');
      const united = volume(modeling.scene(), 'plate');
      // The bevels take less than a hundredth of the walls.
      expect(Math.abs(united - (plate + walls - sunk))).toBeLessThan(0.01 * walls);
      choose('bolt0', 'bolt1', 'bolt2', 'bolt3');
      await modeling.combine('union');
      choose('plate', 'bolt0');
      await modeling.combine('subtract');
      expect(modeling.message()).toBe('');
      const bored = volume(modeling.scene(), 'plate');
      expect(Math.abs(united - bored - bores)).toBeLessThan(0.01 * bores);
      expect(modeling.scene().nodes.map((node) => node.id)).toEqual(['plate']);
      // A bore is round though the plate was stretched and the cylinder a mesh, so its rim takes a thread.
      const plateNode = modeling.scene().nodes[0], rim = [0.65, 0.1, 0.8].map((value, i) => value / plateNode.scale[i]);
      await modeling.addFeature('plate', { id: 't', name: 'Thread', suppressed: false, type: 'thread', edges: { kind: 'picked', points: rim }, pitch: 0.02, length: 0.1, external: false, turn: 'right' });
      expect(modeling.message()).toBe('');
      expect(modeling.partErrors().plate).toEqual([]);
      const tapped = bored - volume(modeling.scene(), 'plate'), depth = 0.5413 * 0.02;
      // Five turns of a triangular groove of 60 degrees, whose centroid lies a third of its depth into the wall; the runout may take half a turn more or less.
      const groove = (depth * depth / Math.sqrt(3)) * 2 * Math.PI * (0.05 + depth / 3) * 5;
      expect(tapped).toBeGreaterThan(groove * 0.85);
      expect(tapped).toBeLessThan(groove * 1.15);
      expect(validScene(modeling.scene())).toBe(true);
    }
  });
  it('rounds the chosen edge of a stretched piece evenly', async () => {
    const modeling = open({ ...emptyScene(), nodes: [newNode('a', 'Slab', { shape: PRIMITIVES.box, scale: [4, 1, 2], position: [1, 2, 3] })] });
    modeling.pick('a');
    // The edge along X at the top front, picked where the shape has it before its size is settled.
    await modeling.edges('fillet', 0.2, { kind: 'picked', points: [0, 0.5, 0.5] });
    expect(modeling.message()).toBe('');
    expect(Math.abs(volume(modeling.scene(), 'a') - (8 - 4 * 0.04 * (1 - Math.PI / 4)))).toBeLessThan(1e-3);
    expect(modeling.scene().nodes[0]).toMatchObject({ scale: [1, 1, 1], position: [1, 2, 3] });
  });
});
