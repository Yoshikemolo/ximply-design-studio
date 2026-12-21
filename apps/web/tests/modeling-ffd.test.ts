// @vitest-environment happy-dom
import '@angular/compiler';
import { Injector, runInInjectionContext, ɵChangeDetectionScheduler as Scheduler, ɵINJECTOR_SCOPE as SCOPE } from '@angular/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { EditorService } from '../src/app/editor.service';
import { ModelingService } from '../src/app/modeling.service';
import { translate } from '../src/app/i18n';
import { bent, restPoints } from '../../../packages/domain/src/ffd3d';
import { PRIMITIVES, emptyScene, newNode, validScene } from '../../../packages/domain/src/scene3d';
import { unpackFloats } from '../../../packages/domain/src/space3d';

/** SC-0186: free-form deformation through the 3D workspace. */
function workspace() {
  const editor = new EditorService(), injector = Injector.create({ providers: [{ provide: SCOPE, useValue: 'root' }, { provide: Scheduler, useValue: { notify() {}, runningTick: false } }] });
  const modeling = runInInjectionContext(injector, () => new ModelingService(editor));
  modeling.commit({ ...emptyScene(), nodes: [newNode('cube', 'Cube', { shape: PRIMITIVES.box }), newNode('ball', 'Ball', { shape: PRIMITIVES.sphere }), newNode('lamp', 'Lamp')] });
  modeling.pick('cube');
  return modeling;
}
beforeEach(() => localStorage.clear());
const cube = (modeling: ModelingService) => modeling.scene().nodes.find((node) => node.id === 'cube')!;

describe('free-form deformation in the 3D workspace', () => {
  it('puts a box of points at rest around the chosen piece and opens its points', async () => {
    const modeling = workspace();
    await modeling.addLattice('ffd3');
    const deform = cube(modeling).deform!;
    expect(deform.count).toEqual([3, 3, 3]);
    expect(deform.min.every((value) => value < -0.5) && deform.max.every((value) => value > 0.5)).toBe(true);
    expect(bent(deform)).toBe(false);
    expect(modeling.latticeId()).toBe('cube');
    expect(validScene(modeling.scene())).toBe(true);
  });
  it('asks for a piece with a shape', async () => {
    const modeling = workspace();
    modeling.pick('lamp');
    await modeling.addLattice('ffd2');
    expect(modeling.message()).toBe('Choose a piece with a shape to deform.');
  });
  it('chooses points, moves them while dragging and keeps one step when the drag ends', async () => {
    const modeling = workspace();
    await modeling.addLattice('ffd2');
    modeling.pickLattice([7, 6], 'set');
    modeling.pickLattice([6, 99], 'toggle');
    expect(modeling.latticeChosen()).toEqual([7]);
    const stored = modeling.layer()!.scene3d!, points = [...cube(modeling).deform!.points];
    points[22] += 1;
    modeling.moveLattice('cube', points, false);
    expect(cube(modeling).deform!.points[22]).toBe(points[22]);
    expect(modeling.layer()!.scene3d).toBe(stored);
    modeling.moveLattice('cube', points, true);
    expect(modeling.layer()!.scene3d!.nodes[0].deform!.points[22]).toBe(points[22]);
  });
  it('changes kind and counts with the points back at rest, and removes the box', async () => {
    const modeling = workspace();
    await modeling.addLattice('ffd4');
    modeling.changeLattice('cube', (lattice) => ({ ...lattice, kind: 'box', count: [2, 5, 3], points: restPoints(lattice.min, lattice.max, [2, 5, 3]) }));
    expect(cube(modeling).deform!.points.length).toBe(30 * 3);
    modeling.removeLattice('cube');
    expect(cube(modeling).deform).toBeUndefined();
    expect('deform' in cube(modeling)).toBe(false);
    expect(modeling.latticeId()).toBeNull();
  });
  it('applies the bent shape as a mesh of the piece', async () => {
    const modeling = workspace();
    await modeling.addLattice('ffd2');
    const points = [...cube(modeling).deform!.points];
    for (const i of [4, 5, 6, 7]) points[i * 3 + 1] += 1;
    modeling.moveLattice('cube', points, true);
    await modeling.applyLattice('cube');
    const node = cube(modeling), mesh = modeling.scene().meshes.find((item) => node.shape?.type === 'mesh' && item.id === node.shape.mesh)!;
    expect(node.deform).toBeUndefined();
    const heights = unpackFloats(mesh.positions).filter((_, i) => i % 3 === 1);
    expect(Math.max(...heights)).toBeGreaterThan(1.4);
    expect(validScene(modeling.scene())).toBe(true);
  });
  it('keeps the solid kernel from losing a deformation in a boolean', async () => {
    const modeling = workspace();
    await modeling.addLattice('ffd2');
    modeling.pick('cube'); modeling.pick('ball', true);
    await modeling.combine('union');
    expect(modeling.message()).toBe('Apply or turn off the free-form deformation of the pieces first.');
  });
  it('has its words in Spanish', () => {
    for (const text of ['Free-form deformation (FFD)', 'FFD Box', 'Points on each axis', 'Subdivide first', 'Do not subdivide', 'Each triangle in 4', 'Deformation on', 'Edit points', 'Stop editing points', 'Deform', 'The bent shape becomes a mesh; a part leaves its features behind.', 'Press a point, or drag an area with the Select tools; Shift adds. Move the chosen points with the handles: G, R and S. Escape stops.', 'Choose a piece with a shape to deform.', 'This piece has no size to deform.', 'Apply or turn off the free-form deformation of the pieces first.', 'Apply or turn off the free-form deformation of the piece first.'])
      expect(translate(text, 'es'), text).not.toBe(text);
  });
});
