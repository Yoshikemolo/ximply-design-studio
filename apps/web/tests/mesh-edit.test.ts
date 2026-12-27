// @vitest-environment happy-dom
import '@angular/compiler';
import { Injector, runInInjectionContext, ɵChangeDetectionScheduler as Scheduler, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { EDIT_TOOLS, MeshEditService } from '../src/app/mesh-edit.service';
import { EditorService } from '../src/app/editor.service';
import { ModelingService } from '../src/app/modeling.service';
import { translate } from '../src/app/i18n';
import { NO_CHOICE } from '../../../packages/domain/src/mesh-edit3d';
import { isClosed, volume } from '../../../packages/domain/src/polymesh3d';
import { PRIMITIVES, emptyScene, newMaterial, newNode, validScene } from '../../../packages/domain/src/scene3d';

/** SC-0188: Edit mode of the 3D workspace, from the choice of a piece to the document. */
function workspace(extra: object = {}) {
  const editor = new EditorService(), injector = Injector.create({ providers: [{ provide: SCOPE, useValue: 'root' }, { provide: Scheduler, useValue: { notify() {}, runningTick: false } }] });
  const modeling = runInInjectionContext(injector, () => new ModelingService(editor)), edit = runInInjectionContext(injector, () => new MeshEditService(modeling));
  modeling.commit({ ...emptyScene(), nodes: [newNode('cube', 'Cube', { shape: { ...PRIMITIVES.box, size: [1, 1, 1] } as never }), newNode('other', 'Other', { shape: PRIMITIVES.sphere })], ...extra }, ['cube']);
  return { editor, modeling, edit };
}
const shape = (modeling: ModelingService, id = 'cube') => modeling.scene().nodes.find((node) => node.id === id)!.shape!;
const top = (edit: MeshEditService) => ({ ...NO_CHOICE, faces: [edit.mesh()!.faces.findIndex((face) => face.every((p) => edit.mesh()!.points[p][1] === Math.max(...edit.mesh()!.points.map((at) => at[1]))))] });
const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
beforeEach(() => localStorage.clear());

describe('Delete with parts chosen by Direct selection', () => {
  // The top of a cube of one metre about the origin, as the triangles the view gives.
  const cubeTop = [-.5, .5, .5, .5, .5, .5, .5, .5, -.5, -.5, .5, .5, .5, .5, -.5, -.5, .5, -.5];
  it('takes the face away in one step, which undo gives back with the sizes of the shape', async () => {
    const { editor, modeling, edit } = workspace();
    expect(await edit.removeParts([{ id: 'cube', kind: 'face', values: cubeTop }])).toBe(true);
    await edit.enter();
    expect([edit.mesh()!.points.length, edit.mesh()!.faces.length, isClosed(edit.mesh()!)]).toEqual([8, 5, false]);
    expect(modeling.selection()).toEqual(['cube']);
    editor.undo();
    expect(shape(modeling).type).toBe('box');
  });
  it('takes the faces about an edge or a corner', async () => {
    for (const [kind, values, faces] of [['edge', [-.5, .5, .5, .5, .5, .5], 4], ['vertex', [.5, .5, .5], 3]] as const) {
      const { edit } = workspace();
      expect(await edit.removeParts([{ id: 'cube', kind, values }])).toBe(true);
      await edit.enter();
      expect(edit.mesh()!.faces).toHaveLength(faces);
    }
  });
  it('takes the piece away when nothing of it is left, and leaves a locked one', async () => {
    const { editor, modeling, edit } = workspace();
    await edit.removeParts([{ id: 'cube', kind: 'vertex', values: [-.5, -.5, -.5, .5, .5, .5] }]);
    expect(modeling.scene().nodes.map((node) => node.id)).toEqual(['other']);
    editor.undo();
    expect(modeling.scene().nodes).toHaveLength(2);
    modeling.patch('cube', { locked: true });
    expect(await edit.removeParts([{ id: 'cube', kind: 'face', values: cubeTop }])).toBe(false);
    expect(shape(modeling).type).toBe('box');
  });
});
describe('lines drawn in space', () => {
  const press = (x: number, y: number, z: number, extra: object = {}) => ({ world: [x, y, z] as [number, number, number], at: [x, y, z] as [number, number, number], normal: [0, 1, 0] as [number, number, number], eye: [0, 1, 0] as [number, number, number], ...extra });
  function drawing(faces: boolean) { const made = workspace(); made.edit.drawFaces.set(faces); made.edit.toggleDrawing(); return made; }
  it('begin as a piece of one point where the pen was pressed, which undo takes away', () => {
    const { editor, modeling, edit } = drawing(false);
    expect(edit.draw({ ...press(2, 0, 1), at: [2, 0, 1] })).toBe(true);
    const node = modeling.active()!;
    expect([node.name, node.position, edit.mesh(), edit.pen()?.from]).toEqual(['Polyline', [2, 0, 1], { points: [[0, 0, 0]], faces: [], edges: [] }, [0, 0, 0]]);
    expect(validScene(modeling.scene())).toBe(true);
    editor.undo();
    expect([modeling.scene().nodes.length, edit.editing(), edit.drawing()]).toEqual([2, false, true]);
  });
  it('take a point with each press, go on from the one before after undo, and close into a face', () => {
    const { editor, modeling, edit } = drawing(false);
    for (const p of [press(0, 0, 0), press(0, 0, 2), press(5, 0, 5)]) edit.draw(p);
    editor.undo();
    expect([edit.mesh()!.points.length, edit.pen()?.from]).toEqual([2, [0, 0, 2]]);
    edit.draw(press(2, 0, 2));
    edit.draw({ ...press(0, 0, 0), point: 0 });
    expect(edit.mesh()).toMatchObject({ faces: [[0, 1, 2]], edges: [] });
    expect([edit.lining(), edit.drawing(), edit.count()]).toEqual([false, true, 0]);
    editor.undo();
    expect([edit.lining(), edit.pen()?.from]).toEqual([true, [2, 0, 2]]);
    editor.undo();
    expect(edit.pen()?.from).toEqual([0, 0, 2]);
    editor.redo();
    editor.redo();
    expect(edit.lining()).toBe(false);
    // The next press starts another line in the same mesh.
    edit.draw(press(4, 0, 0));
    expect([edit.mesh()!.points.length, edit.mesh()!.edges.length, modeling.scene().nodes.length]).toEqual([4, 0, 3]);
  });
  it('are a face from the third point when asked, and end with the tool still on', () => {
    const { edit } = drawing(true);
    for (const p of [press(0, 0, 0), press(0, 0, 2), press(2, 0, 2), press(2, 0, 0)]) edit.draw(p);
    expect(edit.mesh()!.faces).toEqual([[0, 1, 2, 3]]);
    edit.endLine();
    expect([edit.lining(), edit.drawing()]).toEqual([false, true]);
    edit.toggleDrawing(false);
    expect(edit.pen()).toBeNull();
  });
  it('make quads side by side when drawn on a surface', () => {
    const { editor, edit } = workspace();
    edit.toggleDrawing(true, true);
    for (const p of [press(0, 0, 0), press(0, 0, 1), press(1, 0, 1), press(1, 0, 0)]) edit.draw(p);
    expect([edit.mesh()!.faces.length, edit.mesh()!.edges.length, edit.lining()]).toEqual([1, 0, false]);
    // The next face takes two corners of the first and its shared edge.
    edit.draw({ ...press(1, 0, 0), point: 3 });
    for (const p of [press(2, 0, 0), press(2, 0, 1)]) edit.draw(p);
    editor.undo();
    edit.draw(press(2, 0, 1));
    edit.draw({ ...press(1, 0, 1), point: 2 });
    expect([edit.mesh()!.points.length, edit.mesh()!.faces.map((face) => face.length), edit.mesh()!.edges.length]).toEqual([6, [4, 4], 0]);
    // A press on the first corner closes a triangle.
    for (const p of [press(5, 0, 0), press(5, 0, 1), press(6, 0, 1)]) edit.draw(p);
    edit.draw({ ...press(5, 0, 0), point: 6 });
    expect(edit.mesh()!.faces.at(-1)).toHaveLength(3);
  });
  it('part at a point into two lines', () => {
    const { edit } = drawing(false);
    for (const p of [press(0, 0, 0), press(1, 0, 0), press(2, 0, 0)]) edit.draw(p);
    edit.pick({ ...NO_CHOICE, points: [1] }, 'set');
    expect([edit.can('split'), edit.run('split')]).toEqual([true, true]);
    expect([edit.mesh()!.points.length, edit.mesh()!.edges.length, edit.count()]).toEqual([4, 2, 2]);
    for (const text of ['Draw a polyline in space', 'Part the mesh at the points or edges', 'Make a face from the third point on', 'Press to place the first point: on the ground, or on a face to draw on it.']) expect(translate(text, 'es')).not.toBe(text);
  });
});
describe('Edit mode', () => {
  it('opens a cube as six faces without changing the document', async () => {
    const { modeling, edit } = workspace(), before = modeling.layer()!.scene3d;
    expect(await edit.enter()).toBe(true);
    expect([edit.mesh()!.points.length, edit.mesh()!.faces.length]).toEqual([8, 6]);
    expect(modeling.layer()!.scene3d).toBe(before);
    expect(modeling.message()).toMatch(/first change/);
    edit.leave();
    expect([edit.editing(), modeling.layer()!.scene3d === before]).toEqual([false, true]);
  });
  it('makes it a mesh with the first change, in one step that undo takes back', async () => {
    const { editor, modeling, edit } = workspace();
    await edit.enter();
    edit.pick({ ...NO_CHOICE, points: [0] }, 'set');
    edit.move([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1], true);
    expect(shape(modeling).type).toBe('mesh');
    expect(modeling.scene().meshes[0].polygons).toBeDefined();
    expect(validScene(modeling.scene())).toBe(true);
    expect(edit.choice().points).toEqual([0]);
    editor.undo();
    expect(shape(modeling).type).toBe('box');
    expect(edit.mesh()!.faces).toHaveLength(6);
  });
  it('pulls a face with the pointer: nothing is kept until a press, and Escape leaves it as it was', async () => {
    const { modeling, edit } = workspace();
    await edit.enter();
    edit.setKind('face');
    edit.pick(top(edit), 'set');
    const before = modeling.layer()!.scene3d, choice = edit.choice();
    expect(edit.run('extrude')).toBe(true);
    edit.pullTo([0, 2, 0], 2, 'no');
    await frame();
    expect(edit.mesh()!.faces).toHaveLength(10);
    expect(modeling.layer()!.scene3d).toBe(before);
    edit.cancelPull();
    expect([edit.mesh()!.faces.length, modeling.layer()!.scene3d === before]).toEqual([6, true]);
    expect(edit.choice()).toEqual(choice);
    edit.run('extrude');
    edit.pullTo([0, 2, 0], 2, 'keep');
    expect([edit.pull(), isClosed(edit.mesh()!)]).toEqual([null, true]);
    expect(volume(edit.mesh()!)).toBeCloseTo(3);
    expect(edit.choice().faces).toHaveLength(1);
  });
  it('keeps nothing of an extrusion that did not move', async () => {
    const { modeling, edit } = workspace(), before = modeling.layer()!.scene3d;
    await edit.enter(); edit.setKind('face'); edit.pick(top(edit), 'set');
    edit.run('extrude'); edit.pullTo([0, 0, 0], 0, 'keep');
    expect([edit.pull(), modeling.layer()!.scene3d === before]).toEqual([null, true]);
  });
  it('insets, and stays at the last distance that fits', async () => {
    const { edit } = workspace();
    await edit.enter(); edit.setKind('face'); edit.pick(top(edit), 'set');
    edit.run('inset'); edit.pullTo([0, 0, 0], 0.2, 'no'); edit.pullTo([0, 0, 0], 5, 'keep');
    expect(edit.mesh()!.faces).toHaveLength(10);
  });
  it('separates faces into a piece of their own', async () => {
    const { modeling, edit } = workspace();
    await edit.enter(); edit.setKind('face'); edit.pick(top(edit), 'set');
    expect(edit.run('separate')).toBe(true);
    expect(modeling.scene().nodes.map((node) => node.name)).toEqual(['Cube', 'Cube 2', 'Other']);
    expect(edit.mesh()!.faces).toHaveLength(5);
    expect(validScene(modeling.scene())).toBe(true);
  });
  it('says why when a tool cannot be used, and does not empty a piece', async () => {
    const { modeling, edit } = workspace();
    await edit.enter();
    edit.run('connect');
    expect(modeling.message()).toBe('Choose two points to connect.');
    edit.pickAll();
    expect(edit.run('delete')).toBe(false);
    expect(modeling.message()).toMatch(/^Nothing would be left/);
    expect(shape(modeling).type).toBe('box');
  });
  it('asks first when a texture would lose its place', async () => {
    const { modeling, edit } = workspace({ textures: [{ id: 't', name: 'T', source: 'data:image/png;base64,AAAA' }], materials: [newMaterial('m', 'M', { maps: { color: 't' } })], nodes: [newNode('cube', 'Cube', { shape: PRIMITIVES.box, material: 'm' })] });
    expect(await edit.enter()).toBe(false);
    expect([edit.asking(), modeling.editId()]).toEqual(['cube', null]);
    expect(await edit.enter(true)).toBe(true);
    expect(edit.asking()).toBeNull();
  });
  it('ends when another piece is chosen, and does not open bent or locked pieces', async () => {
    const { modeling, edit } = workspace();
    await edit.enter();
    modeling.pick('other');
    expect([edit.editing(), modeling.editId()]).toEqual([false, null]);
    await modeling.addLattice('ffd2');
    expect(await edit.enter()).toBe(false);
    expect(modeling.message()).toMatch(/deformation/);
  });
  it('keeps the choice from one level to another and has its texts in Spanish', async () => {
    const { edit } = workspace();
    await edit.enter(); edit.setKind('face'); edit.pick(top(edit), 'set');
    edit.setKind('edge'); expect(edit.choice().edges).toHaveLength(4);
    edit.setKind('vertex'); expect(edit.choice().points).toHaveLength(4);
    for (const { label } of EDIT_TOOLS) expect(translate(label, 'es'), label).not.toBe(label);
  });
});
