// @vitest-environment happy-dom
import '@angular/compiler';
import { Injector, runInInjectionContext, ɵChangeDetectionScheduler as Scheduler, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { EditorService } from '../src/app/editor.service';
import { ModelingService, SETTINGS_3D, validSettings3D } from '../src/app/modeling.service';
import { erases, writes } from '../src/app/typing';
import { translate } from '../src/app/i18n';
import { emptyScene, newNode } from '../../../packages/domain/src/scene3d';

/** SC-0185: the ways of choosing in the header of the 3D workspace. */
function workspace() {
  const editor = new EditorService(), modeling = runInInjectionContext(Injector.create({ providers: [{ provide: SCOPE, useValue: 'root' }, { provide: Scheduler, useValue: { notify() {}, runningTick: false } }] }), () => new ModelingService(editor));
  modeling.commit({ ...emptyScene(), nodes: [newNode('arm', 'Arm'), newNode('hand', 'Hand', { parent: 'arm' }), newNode('ball', 'Ball')] });
  return modeling;
}
beforeEach(() => localStorage.clear());

describe('ways of choosing in the 3D workspace', () => {
  it('start on whole objects, by presses, with nothing hidden reached', () => {
    expect(SETTINGS_3D).toMatchObject({ pickWhat: 'object', pickArea: 'click', partKind: 'face' });
    expect(validSettings3D({ pickWhat: 'bones', pickArea: 'star', partKind: 'edge' })).toMatchObject({ pickWhat: 'object', pickArea: 'click', partKind: 'edge' });
  });
  it('are kept with the other settings of the view', () => {
    const modeling = workspace();
    modeling.set({ pickWhat: 'group', pickArea: 'lasso' });
    expect(JSON.parse(localStorage.getItem('xds-3d-settings') ?? '{}')).toMatchObject({ pickWhat: 'group', pickArea: 'lasso' });
  });
  it('take the whole linked set with Object, and climb a level per press with Group', () => {
    const modeling = workspace();
    modeling.pickAt('hand');
    expect(modeling.selection()).toEqual(['arm']);
    // The press starts from the piece itself even when its group is chosen, as on the page.
    modeling.set({ pickWhat: 'group' });
    modeling.pickAt('hand');
    expect(modeling.selection()).toEqual(['hand']);
    modeling.pickAt('hand');
    expect(modeling.selection()).toEqual(['arm']);
    modeling.pickAt('ball');
    modeling.pickAt('hand');
    expect(modeling.selection()).toEqual(['hand']);
  });
  it('tell beforehand what a press or an area would take, without taking it (SC-0189)', () => {
    const modeling = workspace();
    expect(modeling.wouldPick(['hand', 'ball'], true)).toEqual(['arm', 'ball']);
    for (const what of ['object', 'group'] as const) {
      modeling.set({ pickWhat: what });
      modeling.pick(null);
      for (const id of ['hand', 'hand', 'hand', 'ball', 'hand', 'arm']) {
        const before = modeling.selection(), told = modeling.wouldPick([id]);
        expect(modeling.selection()).toEqual(before);
        modeling.pickAt(id);
        expect(modeling.selection()).toEqual(told);
      }
    }
    expect(modeling.wouldPick(['hand', 'ball'], true)).toEqual(['hand', 'ball']);
  });
  it('replace, add to and take from what is chosen with an area', () => {
    const modeling = workspace();
    modeling.pickMany(['hand'], 'set');
    expect(modeling.selection()).toEqual(['arm']);
    modeling.pickMany(['ball'], 'add');
    expect(modeling.selection()).toEqual(['arm', 'ball']);
    modeling.pickMany(['hand'], 'remove');
    expect(modeling.selection()).toEqual(['ball']);
  });
  it('choose parts of pieces, which go when the way of choosing changes, and never delete a piece for them', () => {
    const modeling = workspace();
    modeling.set({ pickWhat: 'part', partKind: 'edge' });
    modeling.pickParts([{ id: 'ball', kind: 'edge', points: [0, 1, 0] }, { id: 'ball', kind: 'face', points: [0, 0, 0] }], 'set');
    expect(modeling.parts()).toEqual([{ id: 'ball', kind: 'edge', points: [0, 1, 0] }]);
    expect(modeling.partCount()).toBe(1);
    expect(modeling.selection()).toEqual(['ball']);
    modeling.set({ partKind: 'face' });
    expect(modeling.parts()).toEqual([]);
  });
  it('delete the chosen pieces in one step, except the locked ones', () => {
    const modeling = workspace();
    modeling.patch('ball', { locked: true });
    modeling.pickMany(['arm'], 'set');
    modeling.remove();
    expect(modeling.scene().nodes.map((node) => node.id)).toEqual(['ball']);
    modeling.pick('ball');
    modeling.remove();
    expect(modeling.scene().nodes).toHaveLength(1);
    expect(modeling.message()).toMatch(/Unlock/);
    for (const text of ['Unlock the piece to delete it.', 'The shape is a mesh now. Undo brings back its sizes and steps.', 'These parts cannot be deleted one by one: open Edit the mesh.']) expect(translate(text, 'es')).not.toBe(text);
  });
  it('take Delete from a list, a switch or a slider, but not from a text being written', () => {
    const made = (html: string) => { const box = document.createElement('div'); box.innerHTML = html; return box.firstElementChild!; };
    for (const html of ['<select></select>', '<input type="checkbox">', '<input type="range">', '<button></button>']) expect(writes(made(html)), html).toBe(false);
    for (const html of ['<input>', '<input type="number">', '<textarea></textarea>', '<div contenteditable="true"></div>']) expect(writes(made(html)), html).toBe(true);
    expect(erases(new KeyboardEvent('keydown', { key: 'Backspace' })) && !erases(new KeyboardEvent('keydown', { key: 'Delete', ctrlKey: true }))).toBe(true);
  });
  it('have their words in Spanish', () => {
    for (const text of ['Select', 'Rectangular selection', 'Circular selection', 'Freehand selection', 'Direct selection', 'Group selection', 'Which parts', 'Corners', 'Edges', 'Faces', 'Intersection', 'Inner', 'Select every object the area touches', 'Select only objects fully inside the area', 'Alt takes away. The middle button turns the view and the right one moves it.', 'Group selection climbs one level of links with each press on the same piece. Direct selection takes faces, edges or corners; the areas of the Select tool work with both.', 'Unlock the piece to delete it.'])
      expect(translate(text, 'es'), text).not.toBe(text);
  });
});
