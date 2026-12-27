// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { READY_MATERIALS } from '../../domain/src/material-library';
import { type Scene3D, PRIMITIVES, emptyScene, newMaterial, newNode } from '../../domain/src/scene3d';
import { freeGeometry, sharedGeometries, takeGeometry } from '../src/shared-geometry';
import { Stage } from '../src/stage';
import { Swatches, stampOf } from '../src/swatch';
import { SceneCamera } from '../src/stage';

/** SC-0195: what is slow to make is made once. */
const box = (id: string, more: object = {}) => newNode(id, id, { shape: { ...PRIMITIVES.box }, ...more });
const mesh = (stage: Stage, id: string) => stage.object(id) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
afterEach(() => vi.restoreAllMocks());

describe('shared geometry', () => {
  it('is one for the views and for equal pieces, and another for any difference', () => {
    const scene = { ...emptyScene(), nodes: [box('a'), box('b', { position: [2, 0, 0] }), box('c', { pivot: [0, 0.5, 0] }), box('d', { smooth: false })] }, one = new Stage(), two = new Stage();
    one.update(scene); two.update(scene);
    expect(mesh(one, 'a').geometry).toBe(mesh(two, 'a').geometry);
    expect(mesh(one, 'a').geometry).toBe(mesh(one, 'b').geometry);
    expect(new Set(['a', 'c', 'd'].map((id) => mesh(one, id).geometry)).size).toBe(3);
    one.dispose(); two.dispose();
  });
  it('is not freed while a view shows it, and comes back after an undo', () => {
    const one = new Stage(), two = new Stage(), before = { ...emptyScene(), nodes: [box('a', { pivot: [0.1, 0, 0] })] };
    one.update(before); two.update(before);
    const geometry = mesh(one, 'a').geometry, freed = vi.spyOn(geometry, 'dispose');
    one.dispose();
    two.update({ ...before, nodes: [] });
    two.update(before);
    expect([freed.mock.calls.length, mesh(two, 'a').geometry === geometry]).toEqual([0, true]);
    two.dispose();
  });
  it('keeps a limited number that nobody shows', () => {
    const freed = vi.fn();
    for (let i = 0; i < 60; i++) { const geometry = takeGeometry(box('a', { pivot: [i, 7, 7] }), []); geometry.addEventListener('dispose', freed); freeGeometry(geometry); }
    expect(sharedGeometries().idle).toBeLessThanOrEqual(32);
    expect(freed.mock.calls.length).toBeGreaterThanOrEqual(28);
  });
});
describe('patterns that compile', () => {
  const scene = (id: string): Scene3D => { const { name, look, graph } = READY_MATERIALS.find((item) => item.id === id)!; return { ...emptyScene(), materials: [newMaterial('m', name, { ...look, graph })], nodes: [box('a', { material: 'm' })] }; };
  it('show their middle tone in a view until they are ready, once for each pattern', async () => {
    const drawn = vi.fn(), stage = new Stage(drawn), camera = new THREE.PerspectiveCamera(), compileAsync = vi.fn(async (item: THREE.Object3D) => item), renderer = { compileAsync } as unknown as THREE.WebGLRenderer;
    stage.patient = true;
    stage.update(scene('oak'));
    const waiting = mesh(stage, 'a').material;
    expect([waiting === stage.material('m'), waiting.color.getHexString()]).toEqual([false, 'b98a52']);
    const first = stage.compile(renderer, camera);
    void stage.compile(renderer, camera);
    await first;
    expect([mesh(stage, 'a').material === stage.material('m'), drawn.mock.calls.length, compileAsync.mock.calls.length]).toEqual([true, 1, 1]);
    // Another wood draws with the same shader: nothing to wait for.
    stage.update(scene('walnut'));
    await stage.compile(renderer, camera);
    expect([mesh(stage, 'a').material === stage.material('m'), compileAsync.mock.calls.length]).toEqual([true, 1]);
    stage.dispose();
  });
  it('are never replaced where nobody waits, as in files', () => {
    const stage = new Stage();
    stage.update(scene('oak'));
    expect(mesh(stage, 'a').material).toBe(stage.material('m'));
    stage.dispose();
  });
});
describe('pictures of the collection', () => {
  it('are drawn once, kept by name and drawn again when the material looks different', async () => {
    const draw = vi.spyOn(SceneCamera.prototype, 'picture').mockResolvedValue('data:image/webp;base64,AA'), shelf = new Map<string, { stamp: string; source: string }>();
    const store = { read: async (name: string, stamp: string) => (shelf.get(name)?.stamp === stamp ? shelf.get(name)!.source : null), write: async (name: string, stamp: string, source: string) => { shelf.set(name, { stamp, source }); } };
    const red = newMaterial('m', 'M', { color: '#ff0000' }), blue = { ...red, color: '#0000ff' };
    const visit = () => new Swatches(16, store);
    await visit().picture(red, [], 'one');
    await visit().picture(red, [], 'one');
    expect(draw).toHaveBeenCalledTimes(1);
    await visit().picture(blue, [], 'one');
    expect([draw.mock.calls.length, shelf.size]).toEqual([2, 1]);
    // A material of a document has no name to be kept by.
    await visit().picture(red);
    expect([draw.mock.calls.length, shelf.size]).toEqual([3, 1]);
  });
  it('are drawn without storage, and their stamps differ', async () => {
    vi.spyOn(SceneCamera.prototype, 'picture').mockResolvedValue('data:image/webp;base64,AA');
    expect(await new Swatches(16).picture(newMaterial('m', 'M'), [], 'one')).toContain('data:image');
    expect(stampOf('ab')).not.toBe(stampOf('ba'));
  });
});
