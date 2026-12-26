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
import { createKernelHandler } from '../../../packages/cad-kernel/src/handler';
import { generatedParts, mergeGeneration, parseGeneration } from '../../../packages/domain/src/scene3d-generation';
import { Mesh3D, PRIMITIVES, Scene3D, Shape3D, emptyScene, newNode, validScene, worldMatrix } from '../../../packages/domain/src/scene3d';
import { packNumbers, unpackFloats, unpackIndices } from '../../../packages/domain/src/space3d';

// The solid kernel takes seconds to load and to build under coverage on a shared runner.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

/** SC-0175: combining pieces never loses one when the solid kernel cannot do it. */
const built = { positions: packNumbers([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: packNumbers([0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: packNumbers([0, 1, 2], 'index'), lines: '' };
function workspace(code?: string) {
  const editor = new EditorService(), injector = Injector.create({ providers: [{ provide: SCOPE, useValue: 'root' }, { provide: Scheduler, useValue: { notify() {}, runningTick: false } }] });
  const modeling = runInInjectionContext(injector, () => new ModelingService(editor));
  modeling.commit({ ...emptyScene(), nodes: ['a', 'b', 'c'].map((id) => newNode(id, id, { shape: PRIMITIVES.box })) });
  // The last piece is the one that fails, when one does.
  (modeling as unknown as { kernel: unknown }).kernel = { buildPart: async (features: Feature3D[]) => ({ ...built, errors: code ? [{ feature: features.at(-1)!.id, code, message: '' }] : [] }) };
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
  it('keeps every piece as it was, chosen, and says why when one fails', async () => {
    for (const code of ['empty-result', 'nothing-to-cut', 'open-mesh', 'mesh-too-large', 'unsupported-placement', 'invalid-result', 'kernel']) {
      const modeling = workspace(code), before = modeling.layer()!.scene3d;
      await modeling.combine('subtract');
      expect(modeling.layer()!.scene3d).toBe(before);
      expect(modeling.selection()).toEqual(['a', 'b', 'c']);
      expect(modeling.message()).not.toBe('');
      const [reason, name] = modeling.message().split('\n').reverse();
      expect(translate(reason, 'es')).not.toBe(reason);
      // A reason that lies in one piece names it.
      expect(name).toBe(['open-mesh', 'mesh-too-large', 'unsupported-placement'].includes(code) ? 'c' : undefined);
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
  return sum / 6;
}
/** A curved rib of the owner's drawing, with tips sharper than its bevel. */
const RIB = [-0.499135, 0.230589, -0.5, 0.233413, -0.444684, 0.174895, -0.38837, 0.121475, -0.331354, 0.072921, -0.273935, 0.029001, -0.216412, -0.010516, -0.159081, -0.045864, -0.102242, -0.077273, -0.046193, -0.104975, 0.008769, -0.129202, 0.062346, -0.150186, 0.114239, -0.168158, 0.16415, -0.183352, 0.211781, -0.195997, 0.256834, -0.206327, 0.299012, -0.214573, 0.338015, -0.220966, 0.373546, -0.225739, 0.405306, -0.229124, 0.432998, -0.231352, 0.456324, -0.232655, 0.474985, -0.233264, 0.488684, -0.233413, 0.497121, -0.233332, 0.5, -0.233254, 0.496287, -0.233254, 0.485571, -0.233254, 0.46849, -0.233254, 0.445679, -0.233254, 0.417776, -0.233254, 0.385417, -0.233254, 0.349238, -0.233254, 0.309877, -0.233254, 0.267969, -0.233254, 0.224151, -0.233254, 0.179061, -0.233254, 0.133333, -0.233254, 0.087606, -0.233254, 0.042515, -0.233254, -0.001302, -0.233254, -0.04321, -0.233254, -0.082571, -0.233254, -0.11875, -0.233254, -0.151109, -0.233254, -0.179012, -0.233254, -0.201823, -0.233254, -0.218904, -0.233254, -0.22962, -0.233254, -0.233333, -0.233254, -0.234705, -0.230911, -0.238661, -0.224148, -0.244965, -0.213366, -0.25338, -0.198965, -0.263669, -0.181343, -0.275594, -0.160902, -0.28892, -0.13804, -0.303408, -0.113158, -0.318823, -0.086656, -0.334926, -0.058933, -0.351481, -0.03039, -0.368251, -0.001426, -0.385, 0.027559, -0.401489, 0.056165, -0.417482, 0.083993, -0.432742, 0.110641, -0.447033, 0.135711, -0.460116, 0.158803, -0.471756, 0.179516, -0.481714, 0.197451, -0.489755, 0.212208, -0.495641, 0.223388];
const area = (p: number[]) => { let sum = 0; for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; sum += p[i] * p[j + 1] - p[i + 1] * p[j]; } return Math.abs(sum / 2); };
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
    }
  });
  it('uses a part made by a boolean as the tool of another, in a stretched target', async () => {
    const modeling = open({ ...emptyScene(), nodes: [newNode('a', 'Slab', { shape: PRIMITIVES.box, scale: [4, 1, 4] }), newNode('b', 'Peg', { shape: { type: 'box', size: [1, 2, 1], segments: [1, 1, 1] } }), newNode('c', 'Bore', { shape: { type: 'cylinder', top: 0.25, bottom: 0.25, height: 3, segments: 48, open: false } })] });
    modeling.pick('b'); modeling.pick('c', true);
    await modeling.combine('subtract');
    modeling.pick('a'); modeling.pick('b', true);
    await modeling.combine('subtract');
    expect(modeling.message()).toBe('');
    // The square hole keeps the round core its own hole left; the slab keeps its size in its shape now.
    expect(modeling.scene().nodes[0].scale).toEqual([1, 1, 1]);
    expect(Math.abs(volume(modeling.scene(), 'a') - (16 - 1 + Math.PI * 0.0625))).toBeLessThan(5e-3);
    expect(validScene(modeling.scene())).toBe(true);
  });
  it('cuts a round hole that takes a thread, from a stretched plate and a cylinder that were turned into meshes', async () => {
    const modeling = open({ ...emptyScene(), nodes: [newNode('p', 'Plate', { shape: PRIMITIVES.box, scale: [1, 0.2, 1.5] }), newNode('c', 'Pin', { shape: { type: 'cylinder', top: 0.06, bottom: 0.06, height: 0.4, segments: 48, open: false }, position: [0.3, 0, 0.5] })] });
    await modeling.convertToMesh(['p', 'c']);
    modeling.pick('p'); modeling.pick('c', true);
    await modeling.combine('subtract');
    expect(modeling.message()).toBe('');
    const drilled = volume(modeling.scene(), 'p');
    expect(Math.abs(drilled - (0.3 - Math.PI * 0.0036 * 0.2))).toBeLessThan(2e-5);
    const thread: Feature3D = { id: 'thread', name: 'Nut thread', suppressed: false, type: 'thread', edges: { kind: 'picked', points: [0.36, 0.1, 0.5] }, pitch: 0.02, length: 0.12, external: false, turn: 'right' };
    expect(await modeling.addFeature('p', thread)).toBe(true);
    expect([modeling.message(), modeling.partErrors()['p']]).toEqual(['', []]);
    // A groove of 5/8 H turned about six times: its section, a triangle of 60 degrees, along the helix.
    const depth = 0.5413 * 0.02, groove = (depth * depth / Math.sqrt(3)) * 2 * Math.PI * (0.06 + depth / 3) * (0.12 / 0.02);
    const cut = drilled - volume(modeling.scene(), 'p');
    expect(cut).toBeGreaterThan(groove * 0.85);
    expect(cut).toBeLessThan(groove * 1.05);
  });
  it('joins ribs whose bevel is larger than their tips allow, drawn or as meshes, with a plate', async () => {
    const rib: Shape3D = { type: 'extrude', outlines: [{ points: RIB, holes: [] }], depth: 0.2, bevel: 0.01, bevelSegments: 3 }, place = { position: [0, 0.25, 0] as [number, number, number] };
    for (const mesh of [false, true]) {
      const modeling = open({ ...emptyScene(), nodes: [newNode('p', 'Plate', { shape: PRIMITIVES.box, scale: [1.5, 0.1, 1] }), newNode('r', 'Rib', { shape: rib, ...place })] });
      if (mesh) await modeling.convertToMesh(['p', 'r']);
      modeling.pick('p'); modeling.pick('r', true);
      await modeling.combine('union');
      expect(modeling.message()).toBe('');
      // The rib stands on the plate, sunk 0.033 into it: it adds less than itself and more than its upper half.
      const whole = 0.2 * area(RIB), added = volume(modeling.scene(), 'p') - 0.15;
      expect(added).toBeGreaterThan(whole * 0.5);
      expect(added).toBeLessThan(whole);
    }
  });
});
