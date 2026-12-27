// @vitest-environment happy-dom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Scene3D, Vec3, emptyScene, newCamera, newNode, patchNode, transformNodes } from '../../domain/src/scene3d';
import { Viewport, type ViewportOptions } from '../src/viewport';

/** A view that looks through a camera of the scene follows it (no picture is drawn here: there is no WebGL). */
vi.mock('../src/stage', async (original) => ({
  ...(await original<typeof import('../src/stage')>()),
  makeRenderer: (canvas: HTMLCanvasElement) => ({ domElement: canvas, setPixelRatio() {}, getPixelRatio: () => 1, setSize() {}, getSize: (size: THREE.Vector2) => size.set(400, 300), dispose() {}, forceContextLoss() {} }),
}));
const options = { shading: 'solid', gizmo: 'move', local: false, grid: false, helpers: true, snap: { move: 0, turn: 0, size: 0 }, accent: '#0d59f2', background: '#ffffff', gridColor: '#888888', plainWires: false } as unknown as ViewportOptions;
interface Inside { camera: THREE.PerspectiveCamera; hold: THREE.Object3D; orbit: { enabled: boolean }; handles: { object?: THREE.Object3D; camera: THREE.Camera; dispatchEvent(event: { type: string }): void } }
const inside = (view: Viewport) => view as unknown as Inside;
const quarter = Math.SQRT1_2;
/** A camera at (0, 1, 5) that hangs from an arm, and a view through it. */
function start(): Scene3D {
  const scene = { ...emptyScene(), nodes: [newNode('arm', 'Arm'), newNode('eye', 'Eye', { parent: 'arm', camera: newCamera({ fov: 50 }), position: [0, 1, 5] }), newNode('box', 'Box', { position: [3, 0, 0] })] };
  return { ...scene, view: { ...scene.view, camera: 'eye' } };
}
const shift = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z).toArray();
const stands = (view: Viewport, at: Vec3) => at.forEach((value, axis) => expect(inside(view).camera.position.getComponent(axis)).toBeCloseTo(value, 9));

describe('a view through a camera of the scene', () => {
  let view: Viewport, moves: [boolean, number[]][];
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    moves = [];
    view = new Viewport(document.body.appendChild(document.createElement('div')), { pick() {}, view() {}, drag: (delta: number[], done: boolean) => { moves.push([done, [...delta]]); } } as unknown as ConstructorParameters<typeof Viewport>[1]);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('follows the camera as it moves and turns, with the same view and the same camera of the screen', () => {
    const scene = start();
    view.show(scene, ['eye'], options);
    stands(view, [0, 1, 5]);
    const own = inside(view).camera;
    view.show(transformNodes(scene, ['eye'], shift(2, 0, 0)), ['eye'], options);
    stands(view, [2, 1, 5]);
    view.show(patchNode(scene, 'eye', { rotation: [0, quarter, 0, quarter] }), ['eye'], options);
    // A quarter turn about Y: what was ahead along -Z is now along -X.
    expect(inside(view).camera.getWorldDirection(new THREE.Vector3()).x).toBeCloseTo(-1, 9);
    expect(inside(view).camera).toBe(own);
  });
  it('follows what the camera hangs from, and keeps a camera turned on its side as it is', () => {
    const scene = start();
    view.show(scene, [], options);
    view.show(patchNode(scene, 'arm', { position: [0, 0, -2], scale: [2, 2, 2] }), [], options);
    stands(view, [0, 2, 8]);
    const rolled = patchNode(scene, 'eye', { rotation: [0, 0, quarter, quarter] });
    for (const next of [rolled, { ...rolled, view: { ...rolled.view } }]) {
      view.show(next, [], options);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(inside(view).camera.quaternion);
      expect(up.x).toBeCloseTo(-1, 9);
    }
  });
  it('takes the lens of the camera when it changes', () => {
    const scene = start();
    view.show(scene, [], options);
    view.show(patchNode(scene, 'eye', { camera: newCamera({ fov: 80 }) }), [], options);
    expect(inside(view).camera.fov).toBe(80);
  });
  it('stays where it is when its own view does not look through the camera that moves', () => {
    const scene = start(), own = { ...scene, view: { ...scene.view, camera: null } };
    view.show(own, ['eye'], options);
    const before = inside(view).camera.position.toArray();
    view.show(transformNodes(own, ['eye'], shift(2, 0, 0)), ['eye'], options);
    stands(view, before);
  });
  it('has no handles at its own eye, and has them for other pieces', () => {
    const scene = start();
    view.show(scene, ['eye'], options);
    expect(inside(view).handles.object).toBeUndefined();
    view.show(scene, ['box'], options);
    expect(inside(view).handles.object).toBe(inside(view).hold);
  });
  it('measures a drag of what it hangs from by where the view was, and does not turn by itself afterwards', () => {
    const scene = start(), { handles, orbit } = inside(view);
    view.show(scene, ['arm'], options);
    handles.dispatchEvent({ type: 'mouseDown' });
    inside(view).hold.position.x += 1;
    handles.dispatchEvent({ type: 'objectChange' });
    expect(moves.at(-1)![1][12]).toBeCloseTo(1, 9);
    view.show(transformNodes(scene, ['arm'], shift(1, 0, 0)), ['arm'], options);
    stands(view, [1, 1, 5]);
    expect(handles.camera.position.x).toBeCloseTo(0, 9);
    handles.dispatchEvent({ type: 'mouseUp' });
    expect(moves.at(-1)![0]).toBe(true);
    expect(handles.camera).toBe(inside(view).camera);
    expect(orbit.enabled).toBe(false);
  });
});
