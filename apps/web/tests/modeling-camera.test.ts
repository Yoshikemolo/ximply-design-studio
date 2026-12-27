// @vitest-environment happy-dom
import '@angular/compiler';
import { Injector, runInInjectionContext, ɵChangeDetectionScheduler as Scheduler, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { EditorService } from '../src/app/editor.service';
import { ModelingService } from '../src/app/modeling.service';
import { PRIMITIVES, emptyScene, newCamera, newNode } from '../../../packages/domain/src/scene3d';

/** Views that look through a camera of the scene when that camera is deleted. */
function workspace() {
  const editor = new EditorService(), modeling = runInInjectionContext(Injector.create({ providers: [{ provide: SCOPE, useValue: 'root' }, { provide: Scheduler, useValue: { notify() {}, runningTick: false } }] }), () => new ModelingService(editor));
  modeling.commit({ ...emptyScene(), nodes: [newNode('box', 'Box', { shape: PRIMITIVES.box }), newNode('arm', 'Arm'), newNode('eye', 'Eye', { parent: 'arm', camera: newCamera() })] });
  return { editor, modeling };
}
/** What each view shows: its name and the camera it looks through. */
const shown = (modeling: ModelingService) => modeling.layout().panes.map((pane, index) => [pane.name, (index === modeling.layout().main ? modeling.scene().view : pane.view).camera]);
beforeEach(() => localStorage.clear());

describe('deleting the camera of a view', () => {
  it('leaves a corner view in every view that had it, in one step that undo takes back', () => {
    const { editor, modeling } = workspace();
    modeling.split('quad');
    modeling.paneView(1, { camera: 'eye' });
    modeling.renamePane(1, 'Eye');
    modeling.lookThrough('eye');
    modeling.renamePane(3, 'Eye');
    const before = shown(modeling);
    expect(before).toEqual([['Top', null], ['Eye', 'eye'], ['Right', null], ['Eye', 'eye']]);
    modeling.pick('eye');
    modeling.remove();
    expect(modeling.message()).toBe('');
    expect(modeling.scene().nodes.map((node) => node.id)).toEqual(['box', 'arm']);
    expect(shown(modeling)).toEqual([['Top', null], ['Perspective', null], ['Right', null], ['Perspective', null]]);
    editor.undo();
    expect(shown(modeling)).toEqual(before);
    editor.redo();
    expect(shown(modeling)[1]).toEqual(['Perspective', null]);
  });
  it('does the same in one view when the piece it hangs from goes, framed as the open view says', () => {
    const { editor, modeling } = workspace();
    modeling.cornerFraming = (pane, ids) => ({ position: [pane, ids.length, 7], target: [0, 0, 0] });
    modeling.lookThrough('eye');
    modeling.renamePane(0, 'Eye');
    modeling.pick('arm');
    modeling.remove();
    expect(modeling.scene().nodes.map((node) => node.id)).toEqual(['box']);
    expect(shown(modeling)).toEqual([['Perspective', null]]);
    expect(modeling.scene().view).toMatchObject({ position: [0, 1, 7], orthographic: false });
    editor.undo();
    expect(shown(modeling)).toEqual([['Eye', 'eye']]);
  });
});
