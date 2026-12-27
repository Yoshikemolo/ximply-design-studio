// @vitest-environment happy-dom
import '@angular/compiler';
import { Injector, runInInjectionContext, ɵChangeDetectionScheduler as Scheduler, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { EditorService } from '../src/app/editor.service';
import { translate } from '../src/app/i18n';
import { MeshEditService } from '../src/app/mesh-edit.service';
import { menuActions, modelingMenu } from '../src/app/modeling-menu';
import { ModelingService } from '../src/app/modeling.service';
import { REMESH_TOOLS, RemeshService } from '../src/app/remesh.service';
import { PolyError, type PolyMesh } from '../../../packages/domain/src/polymesh3d';
import { remesh, type RemeshOptions } from '../../../packages/domain/src/remesh3d';
import { PRIMITIVES, emptyScene, newNode, validScene } from '../../../packages/domain/src/scene3d';

/** SC-0192: the Remesh tools of the 3D workspace, from what they show to the document. */
function workspace(extra: object = {}) {
  const editor = new EditorService(), injector = Injector.create({ providers: [{ provide: SCOPE, useValue: 'root' }, { provide: Scheduler, useValue: { notify() {}, runningTick: false } }] });
  const modeling = runInInjectionContext(injector, () => new ModelingService(editor)), edit = runInInjectionContext(injector, () => new MeshEditService(modeling)), again = runInInjectionContext(injector, () => new RemeshService(modeling, edit));
  const jobs: { options: RemeshOptions; stopped: boolean }[] = [];
  // The same work without a worker, which this environment does not have.
  again.rest = 0;
  again.start = (mesh: PolyMesh, options: RemeshOptions) => { const job = { options, stopped: false }; jobs.push(job); return { stop: () => { job.stopped = true; }, done: Promise.resolve().then(() => { try { return { mesh: remesh(mesh, options) }; } catch (error) { return { why: error instanceof PolyError ? error.message : '' }; } }) }; };
  modeling.commit({ ...emptyScene(), nodes: [newNode('cube', 'Cube', { shape: { ...PRIMITIVES.box, size: [1, 1, 1] } as never, ...extra })] }, ['cube']);
  return { editor, modeling, edit, again, jobs };
}
const shape = (modeling: ModelingService) => modeling.scene().nodes[0].shape!;
const rest = () => new Promise((done) => setTimeout(done, 15));
beforeEach(() => localStorage.clear());

describe('Remesh tools', () => {
  it('show what they give without touching the document, and apply it as one step', async () => {
    const { editor, modeling, again } = workspace();
    expect(await again.open('subdivide')).toBe(true);
    await rest();
    expect([again.tool()?.result?.faces.length, shape(modeling).type, modeling.layer()!.scene3d!.nodes[0].shape!.type]).toEqual([24, 'mesh', 'box']);
    again.patch({ levels: 2 });
    await rest();
    expect(again.apply()).toBe(true);
    expect([again.tool(), again.view(), shape(modeling).type, validScene(modeling.scene()), modeling.scene().meshes.length]).toEqual([null, null, 'mesh', true, 1]);
    editor.undo();
    expect(shape(modeling).type).toBe('box');
  });
  it('leave the piece as it was when they are cancelled', async () => {
    const { modeling, again } = workspace();
    await again.open('voxel');
    await rest();
    again.cancel();
    expect([again.tool(), shape(modeling).type]).toEqual([null, 'box']);
  });
  it('stop work that is no longer wanted and show only the last', async () => {
    const { again, jobs } = workspace();
    await again.open('subdivide');
    again.patch({ levels: 2 });
    again.patch({ levels: 3 });
    expect(again.apply()).toBe(false);
    await rest();
    expect([jobs.length, jobs[0].stopped, again.tool()?.result?.faces.length]).toEqual([2, true, 384]);
  });
  it('say why nothing can be made, and go back to the piece', async () => {
    const { modeling, again } = workspace();
    await again.open('voxel');
    await rest();
    again.patch({ size: 0 });
    await rest();
    expect([again.tool()?.why, again.tool()?.result, shape(modeling).type, again.apply()]).toEqual(['The size must be more than zero.', null, 'box', false]);
    again.simplifyBy('planar');
  });
  it('stay as modifiers that are adjusted, turned off, moved, applied and removed', async () => {
    const { editor, modeling, edit, again } = workspace(), node = () => modeling.layer()!.scene3d!.nodes[0];
    await again.open('subdivide');
    await rest();
    again.setRender(3);
    expect(again.keep()).toBe(true);
    expect([node().shape!.type, node().modifiers, validScene(modeling.scene())]).toMatchObject(['box', [{ on: true, render: 3, options: { how: 'subdivide', levels: 1 } }], true]);
    // Adjusting begins from the shape, not from what the modifier made of it.
    const id = node().modifiers![0].id;
    await again.adjust(id);
    await rest();
    expect([again.tool()!.before.faces.length, again.tool()!.result!.faces.length]).toEqual([6, 24]);
    again.patch({ levels: 2 });
    await rest();
    expect(again.keep()).toBe(true);
    expect(node().modifiers).toMatchObject([{ id, options: { levels: 2 } }]);
    // The next one acts on what the first leaves.
    await again.open('simplify');
    await rest();
    expect(again.tool()!.before.faces.length).toBe(96);
    again.keep();
    expect(node().modifiers!.map((item) => item.options.how)).toEqual(['subdivide', 'simplify']);
    modeling.changeModifiers('cube', (list) => [...list].reverse());
    expect(node().modifiers!.map((item) => item.options.how)).toEqual(['simplify', 'subdivide']);
    editor.undo();
    expect(await modeling.applyModifier('cube', id)).toBe(true);
    expect([node().shape!.type, node().modifiers!.length]).toEqual(['mesh', 1]);
    modeling.changeModifiers('cube', () => []);
    expect(node().modifiers).toBeUndefined();
    await edit.enter();
    expect(edit.mesh()!.faces.length).toBe(96);
  });
  it('leave the mesh free to be edited under its modifiers', async () => {
    const { modeling, edit, again } = workspace();
    await again.open('subdivide');
    await rest();
    again.keep();
    await edit.enter();
    edit.setKind('face');
    edit.pickAll();
    expect([edit.mesh()!.faces.length, edit.run('subdivide'), edit.mesh()!.faces.length]).toEqual([6, true, 24]);
    expect(modeling.scene().nodes[0].modifiers).toHaveLength(1);
  });
  it('become part of the mesh when the piece is converted, and refuse booleans until then', async () => {
    const { modeling, again } = workspace();
    await again.open('subdivide');
    await rest();
    again.keep();
    modeling.commit({ ...modeling.scene(), nodes: [...modeling.scene().nodes, newNode('other', 'Other', { shape: PRIMITIVES.sphere })] }, ['cube', 'other']);
    await modeling.combine('union');
    expect(modeling.message()).toBe('Apply or turn off the modifiers of the pieces first.');
    expect(await modeling.convertToMesh(['cube'])).toBe(true);
    expect([modeling.scene().nodes[0].modifiers, modeling.scene().nodes[0].shape!.type, modeling.scene().meshes.length]).toEqual([undefined, 'mesh', 1]);
  });
  it('do not keep levels that would be too many for the render', async () => {
    const { again } = workspace({ shape: { ...PRIMITIVES.torus } });
    await again.open('subdivide');
    await rest();
    again.setRender(6);
    expect([again.keep(), again.tool()!.why]).toEqual([false, 'The levels of the render would make too many faces. Choose fewer.']);
  });
  it('do not open on a locked piece', async () => {
    const { modeling, again } = workspace({ locked: true });
    expect([await again.open('simplify'), again.tool(), modeling.message()]).toEqual([false, null, 'Unlock the piece to edit its mesh.']);
  });
  it('are in the menu of the piece, in both languages', () => {
    const { modeling } = workspace(), ids = menuActions(modelingMenu({ scene: modeling.scene(), chosen: ['cube'], lattice: null, busy: false } as never)).map((entry) => entry.id);
    for (const tool of REMESH_TOOLS) { expect(ids).toContain(`remesh:${tool.id}`); expect(translate(tool.label, 'es')).not.toBe(tool.label); }
  });
});
