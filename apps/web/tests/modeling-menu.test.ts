// @vitest-environment happy-dom
import '@angular/compiler';
import { Injector, runInInjectionContext, ɵChangeDetectionScheduler as Scheduler, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { EditorService } from '../src/app/editor.service';
import { ModelingEntry, menuActions, modelingMenu } from '../src/app/modeling-menu';
import { ModelingService } from '../src/app/modeling.service';
import { translate } from '../src/app/i18n';
import type { Feature3D } from '../../../packages/domain/src/part3d';
import { Mesh3D, PRIMITIVES, emptyScene, newNode, validScene } from '../../../packages/domain/src/scene3d';
import { packNumbers, unpackFloats } from '../../../packages/domain/src/space3d';

/** SC-0187: the menu of the chosen 3D pieces and their conversion to meshes. */
const feature = (id: string, extra: object): Feature3D => ({ id, name: id, suppressed: false, ...extra }) as Feature3D;
const triangle: Mesh3D = { id: 'built', positions: packNumbers([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: packNumbers([0, 1, 2], 'index'), lines: packNumbers([0, 0, 0, 1, 0, 0]) };
const part = { type: 'part' as const, rollback: 2, mesh: 'built', features: [
  feature('Body', { type: 'body', shape: { type: 'box', size: [1, 1, 1] }, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], operation: 'new' }), feature('My fillet', { type: 'fillet', edges: { kind: 'all' }, radius: 0.1 }),
] };
function workspace() {
  const editor = new EditorService(), injector = Injector.create({ providers: [{ provide: SCOPE, useValue: 'root' }, { provide: Scheduler, useValue: { notify() {}, runningTick: false } }] });
  const modeling = runInInjectionContext(injector, () => new ModelingService(editor));
  modeling.commit({ ...emptyScene(), meshes: [triangle], nodes: [newNode('cube', 'Cube', { shape: PRIMITIVES.box, position: [1, 2, 3] }), newNode('part', 'Part', { shape: part }), newNode('plain', 'Plain', { shape: { type: 'mesh', mesh: 'built' } }), newNode('lamp', 'Lamp')] });
  return { modeling, editor };
}
beforeEach(() => localStorage.clear());
const entry = (modeling: ModelingService, id: string) => { const all = (list: readonly ModelingEntry[]): ModelingEntry[] => list.flatMap((item) => [item, ...all(item.children ?? [])]); return all(modeling.menu()).find((item) => item.id === id); };
const shape = (modeling: ModelingService, id: string) => modeling.scene().nodes.find((node) => node.id === id)!;

describe('menu of the chosen 3D pieces', () => {
  it('offers nothing that needs a piece while none is chosen', () => {
    const { modeling } = workspace();
    modeling.pick(null);
    expect(menuActions(modeling.menu()).filter((item) => !item.disabled)).toEqual([]);
    expect(entry(modeling, 'modifiers')).toBeUndefined();
  });
  it('lists the modifiers a part has, by their names, and does not open the base body', () => {
    const { modeling } = workspace();
    modeling.pick('part');
    expect(entry(modeling, 'modifiers')!.children).toMatchObject([{ id: 'feature:0', label: 'Body', disabled: true }, { id: 'feature:1', label: 'My fillet', named: true, disabled: false, checked: true }]);
  });
  it('shows a deformation among the modifiers and stops offering a second one', async () => {
    const { modeling } = workspace();
    modeling.pick('cube');
    expect(entry(modeling, 'modifiers')).toBeUndefined();
    expect(entry(modeling, 'ffd:box')).toBeDefined();
    await modeling.addLattice('ffd2');
    expect(entry(modeling, 'ffd-edit')!.label).toBe('Stop editing points');
    expect(entry(modeling, 'ffd-on')!.checked).toBe(true);
    expect(entry(modeling, 'ffd:box')).toBeUndefined();
  });
  it('enables booleans with two solid pieces and the conversion with one that is not a mesh', () => {
    const { modeling } = workspace();
    modeling.pick('cube');
    expect(entry(modeling, 'boolean')!.disabled).toBe(true);
    modeling.pick('plain', true);
    expect(entry(modeling, 'boolean')!.disabled).toBe(false);
    expect(entry(modeling, 'mesh')!.disabled).toBe(false);
    modeling.pick('plain');
    expect(entry(modeling, 'mesh')!.disabled).toBe(true);
    modeling.pick('lamp');
    expect(entry(modeling, 'mesh')!.disabled).toBe(true);
    expect(entry(modeling, 'add-modifier')!.disabled).toBe(true);
  });
  it('waits while the solid kernel works', () => {
    const { modeling } = workspace();
    const menu = modelingMenu({ scene: modeling.scene(), chosen: ['cube', 'part'], lattice: null, busy: true });
    for (const id of ['add-modifier', 'boolean', 'mesh']) expect(menu.find((item) => item.id === id)!.disabled).toBe(true);
  });
  it('has every label in Spanish', async () => {
    const { modeling } = workspace();
    modeling.pick('cube');
    await modeling.addLattice('ffd2');
    const all = (list: readonly ModelingEntry[]): ModelingEntry[] => list.flatMap((item) => [item, ...all(item.children ?? [])]);
    const same = all(modeling.menu()).filter((item) => !item.named && !item.id.startsWith('ffd:') && translate(item.label, 'es') === item.label).map((item) => item.label);
    expect(same).toEqual([]);
    for (const text of ['Choose a piece that is not a mesh yet.', 'The 3D object is now made of meshes.', 'Object actions', 'Edit in 3D']) expect(translate(text, 'es')).not.toBe(text);
  });
});

describe('conversion of 3D pieces to meshes', () => {
  it('turns a cube into a mesh of the same size and place, in one step that undo takes back', async () => {
    const { modeling, editor } = workspace();
    modeling.pick('cube');
    expect(await modeling.convertToMesh()).toBe(true);
    const node = shape(modeling, 'cube');
    expect(node).toMatchObject({ position: [1, 2, 3], shape: { type: 'mesh' } });
    const mesh = modeling.scene().meshes.find((item) => node.shape?.type === 'mesh' && item.id === node.shape.mesh)!;
    const values = [...unpackFloats(mesh.positions)];
    expect([Math.min(...values), Math.max(...values)]).toEqual([-0.5, 0.5]);
    expect(validScene(modeling.scene())).toBe(true);
    editor.undo();
    expect(shape(modeling, 'cube').shape).toEqual(PRIMITIVES.box);
  });
  it('keeps the mesh a part was built as, with its edges, and drops the features', async () => {
    const { modeling } = workspace();
    modeling.pick('part');
    await modeling.convertToMesh();
    expect(shape(modeling, 'part').shape).toEqual({ type: 'mesh', mesh: 'built' });
    expect(modeling.scene().meshes).toEqual([triangle]);
  });
  it('keeps the bend of a deformation that is on and leaves out one that is off', async () => {
    for (const on of [true, false]) {
      const { modeling } = workspace();
      modeling.pick('cube');
      await modeling.addLattice('ffd2');
      const points = [...shape(modeling, 'cube').deform!.points].map((value, i) => (i % 3 === 1 ? value + 5 : value));
      modeling.moveLattice('cube', points, true);
      modeling.changeLattice('cube', (lattice) => ({ ...lattice, on }));
      await modeling.convertToMesh();
      const node = shape(modeling, 'cube'), mesh = modeling.scene().meshes.find((item) => node.shape?.type === 'mesh' && item.id === node.shape.mesh)!;
      expect('deform' in node).toBe(false);
      expect(Math.max(...unpackFloats(mesh.positions))).toBeCloseTo(on ? 5.5 : 0.5, 5);
      expect(modeling.latticeId()).toBeNull();
    }
  });
  it('says so when there is nothing to convert', async () => {
    const { modeling } = workspace();
    modeling.pick('plain');
    expect(await modeling.convertToMesh()).toBe(false);
    expect(modeling.message()).toBe('Choose a piece that is not a mesh yet.');
  });
  it('converts every piece of an object of the page', async () => {
    const { modeling } = workspace();
    expect(await modeling.convertObject(modeling.layerId()!)).toBe(true);
    expect(modeling.scene().nodes.map((node) => node.shape?.type)).toEqual(['mesh', 'mesh', 'mesh', undefined]);
  });
});
