// @vitest-environment happy-dom
import '@angular/compiler';
import { Injector, runInInjectionContext, ɵChangeDetectionScheduler as Scheduler, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { EditorService } from '../src/app/editor.service';
import { ModelingService } from '../src/app/modeling.service';
import { controlValue } from '../../../packages/domain/src/material-graph';
import { MATERIAL_FAMILIES, READY_MATERIALS } from '../../../packages/domain/src/material-library';
import { PRIMITIVES, emptyScene, newMaterial, newNode, validScene } from '../../../packages/domain/src/scene3d';
import { translate } from '../src/app/i18n';

/** SC-0195: materials of the collection on the pieces of a scene. */
const ready = (id: string) => READY_MATERIALS.find((item) => item.id === id)!;
function workspace(size = 0.2) {
  const editor = new EditorService(), injector = Injector.create({ providers: [{ provide: SCOPE, useValue: 'root' }, { provide: Scheduler, useValue: { notify() {}, runningTick: false } }] }), modeling = runInInjectionContext(injector, () => new ModelingService(editor));
  const box = newNode('box', 'Box', { shape: { ...PRIMITIVES.box, size: [size, size / 2, size / 4] } as never });
  modeling.commit({ ...emptyScene(), nodes: [box, { ...box, id: 'other', name: 'Other' }] }, ['box']);
  return { editor, modeling, node: (id = 'box') => modeling.scene().nodes.find((item) => item.id === id)!, materials: () => modeling.scene().materials };
}
beforeEach(() => localStorage.clear());

describe('materials of the collection', () => {
  it('fit the piece they are given to, in one step', async () => {
    const { editor, modeling, node, materials } = workspace();
    await modeling.addMaterial(ready('oak'));
    const [oak] = materials();
    expect([oak.name, node().material, node('other').material]).toEqual(['Oak', oak.id, undefined]);
    expect(controlValue(oak.graph!, oak.graph!.controls.find((item) => item.name === 'Size')!)).toBeCloseTo(0.2, 6);
    expect(validScene(modeling.scene())).toBe(true);
    editor.undo();
    expect([materials().length, node().material]).toEqual([0, undefined]);
  });
  it('take the place of the last one tried, and leave those in use or changed', async () => {
    const { modeling, materials } = workspace();
    await modeling.addMaterial(ready('oak'));
    await modeling.addMaterial(ready('pine'));
    expect(materials().map((item) => item.name)).toEqual(['Pine']);
    modeling.patchMaterial(materials()[0].id, { clearcoat: 1 });
    await modeling.addMaterial(ready('gold'));
    expect(materials().map((item) => item.name)).toEqual(['Pine', 'Gold']);
    modeling.pick('other');
    await modeling.addMaterial(ready('copper'));
    expect(materials().map((item) => item.name)).toEqual(['Pine', 'Gold', 'Copper']);
  });
  it('ask for a piece when none is chosen', async () => {
    const { modeling, materials } = workspace();
    modeling.pick(null);
    await modeling.addMaterial(ready('oak'));
    expect([materials().length, modeling.message()]).toEqual([0, 'Choose a piece to give it a material.']);
  });
  it('show a value while it moves and keep it once, and refuse one outside its limits', async () => {
    const { editor, modeling, materials } = workspace();
    await modeling.addMaterial(ready('granite-pink'));
    const { id, graph } = materials()[0], size = graph!.controls.find((item) => item.name === 'Size')!, tone = graph!.controls.find((item) => item.name === 'Light grain')!, stored = () => controlValue(modeling.layer()!.scene3d!.materials[0].graph!, size);
    modeling.setMaterialControl(id, size, 2, true);
    modeling.setMaterialControl(id, size, 3, true);
    expect([controlValue(modeling.scene().materials[0].graph!, size), stored()]).toEqual([3, 0.2]);
    modeling.setMaterialControl(id, size, 3);
    modeling.setMaterialControl(id, tone, '#abcdef');
    expect([stored(), controlValue(materials()[0].graph!, tone)]).toEqual([3, '#abcdef']);
    modeling.setMaterialControl(id, size, -1);
    expect(stored()).toBe(3);
    editor.undo(); editor.undo();
    expect(stored()).toBeCloseTo(0.2, 6);
  });
  it('have their names and values in Spanish', () => {
    const words = new Set(READY_MATERIALS.flatMap((item) => [item.name, ...(item.graph?.controls.map((control) => control.name) ?? [])])), same = ['Terracota'];
    expect(MATERIAL_FAMILIES.length).toBe(12);
    expect([...words].filter((word) => translate(word, 'es') === word && !same.includes(word))).toEqual([]);
  });
  it('are part of a document like any other', () => {
    const { modeling } = workspace(), all = { ...modeling.scene(), materials: READY_MATERIALS.map(({ id, name, look, graph }) => newMaterial(id, name, { ...look, ...(graph ? { graph } : {}) })) };
    expect([modeling.commit(all), validScene(JSON.parse(JSON.stringify(modeling.scene())))]).toEqual([true, true]);
  });
});
