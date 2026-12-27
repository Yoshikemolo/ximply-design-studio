import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { PRIMITIVES, Scene3D, Vec3, View3D, copyNodes, emptyScene, freeName, linkNodes, moveInsertion, newCamera, newLight, newMaterial, newNode, removeNodes, sortNodes, validScene, worldMatrix } from '../src/scene3d';
import { decompose4, degreesFromQuat, invert4, localMatrix, multiply4, packNumbers, quatFromDegrees, unpackFloats, unpackIndices } from '../src/space3d';

const triangle = { id: 'm', positions: packNumbers([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: packNumbers([0, 1, 2], 'index') };
function scene(): Scene3D {
  return { ...emptyScene(), materials: [newMaterial('red', 'Red', { maps: { color: 't' } })], textures: [{ id: 't', name: 'T', source: 'data:image/png;base64,AAAA' }], meshes: [triangle], nodes: [
    newNode('arm', 'Arm', { shape: PRIMITIVES.box, material: 'red', position: [1, 2, 3], rotation: quatFromDegrees([10, 20, 30]), scale: [2, 2, 2] }),
    newNode('hand', 'Hand', { parent: 'arm', shape: { type: 'mesh', mesh: 'm' }, position: [0, 1, 0], rotation: quatFromDegrees([0, 45, 0]) }),
    newNode('lamp', 'Lamp', { light: newLight('spot') }), newNode('eye', 'Eye', { camera: newCamera() }),
  ] };
}
/** Three.js is the independent oracle for the arithmetic of places. */
const three = (position: Vec3, degrees: Vec3, scale: Vec3) => new THREE.Matrix4().compose(new THREE.Vector3(...position),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(...degrees.map((d) => (d * Math.PI) / 180) as Vec3, 'ZYX')), new THREE.Vector3(...scale));
const close = (a: ArrayLike<number>, b: ArrayLike<number>, digits = 9) => { expect(a.length).toBe(b.length); for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i], digits); };

describe('places in space', () => {
  it('agree with Three.js for turns, products, inverses and parts', () => {
    const a = three([1, -2, 3], [25, -40, 70], [1, 2, 0.5]), b = three([0.3, 4, -1], [-100, 12, 5], [2, 2, 2]);
    const mine = localMatrix({ position: [1, -2, 3], rotation: quatFromDegrees([25, -40, 70]), scale: [1, 2, 0.5] });
    close(mine, a.elements);
    close(multiply4(mine, b.elements), a.clone().multiply(b).elements);
    close(invert4(mine)!, a.clone().invert().elements);
    const parts = decompose4(mine);
    close(parts.position, [1, -2, 3]); close(parts.scale, [1, 2, 0.5]); close(localMatrix(parts), mine);
    close(degreesFromQuat(quatFromDegrees([25, -40, 70])), [25, -40, 70]);
    expect(invert4(localMatrix({ position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [0, 1, 1] }))).toBeNull();
  });
  it('turn the same when the degrees shown are typed back, also straight along Y', () => {
    for (const degrees of [[0, 90, 0], [30, 90, 10], [-20, -90, 5], [180, 0, 0], [170, 80, -170]] as Vec3[]) {
      const q = quatFromDegrees(degrees), place = (rotation: typeof q) => localMatrix({ position: [0, 0, 0], rotation, scale: [1, 1, 1] });
      close(place(quatFromDegrees(degreesFromQuat(q))), place(q), 6);
    }
  });
  it('keep a mirrored piece mirrored', () => {
    const mirrored = localMatrix({ position: [0, 0, 0], rotation: quatFromDegrees([10, 0, 0]), scale: [-1, 1, 1] });
    close(localMatrix(decompose4(mirrored)), mirrored);
  });
});

describe('the tree of pieces', () => {
  it('links and unlinks a piece without moving it', () => {
    const start = scene(), before = worldMatrix(start, 'hand'), free = linkNodes(start, ['hand'], null)!;
    expect(free.nodes.find((node) => node.id === 'hand')!.parent).toBeNull();
    close(worldMatrix(free, 'hand'), before);
    close(worldMatrix(linkNodes(free, ['hand'], 'arm')!, 'hand'), before);
    expect(linkNodes(start, ['arm'], 'hand')).toBeNull();
    expect(linkNodes(start, ['arm'], 'arm')).toBeNull();
  });
  it('moves the insertion point and leaves the piece and what hangs from it in place', () => {
    const start = scene(), moved = moveInsertion(start, 'arm', [0.5, 0, -0.5]);
    const corner = (s: Scene3D) => {
      const { pivot } = s.nodes[0];
      return new THREE.Vector3(0.2 - pivot[0], 0.3 - pivot[1], 0.4 - pivot[2]).applyMatrix4(new THREE.Matrix4().fromArray(worldMatrix(s, 'arm'))).toArray();
    };
    close(corner(moved), corner(start));
    close(worldMatrix(moved, 'hand'), worldMatrix(start, 'hand'));
  });
  it('removes a piece with what hangs from it and what nothing uses, and keeps the palette', () => {
    const start = scene(), left = removeNodes({ ...start, view: { ...start.view, camera: 'eye' } }, ['arm', 'eye']);
    expect(left.nodes.map((node) => node.id)).toEqual(['lamp']);
    expect([left.meshes.length, left.materials.length, left.view.camera]).toEqual([0, 1, null]);
  });
  it('turns every view through a camera that goes into a corner view, and leaves the others alone', () => {
    const start = scene(), own = { ...start.view, orthographic: true }, through: View3D = { ...own, target: [1, 0, 0], position: [1, 0, 4], camera: 'eye' };
    const divided: Scene3D = { ...start, view: through, layout: { split: 'quad', main: 3, panes: [{ name: 'Top', view: own }, { name: 'Eye', view: through }, { name: 'Right', view: own }, { name: 'Eye', view: through }] } };
    expect(validScene(divided)).toBe(true);
    const left = removeNodes(divided, ['eye']), panes = left.layout!.panes;
    expect(validScene(left)).toBe(true);
    expect(panes.map((pane) => pane.name)).toEqual(['Top', 'Perspective', 'Right', 'Perspective']);
    expect([panes[0], panes[2]]).toEqual([divided.layout!.panes[0], divided.layout!.panes[2]]);
    expect(left.view).toEqual(panes[3].view);
    // Four metres from the same target, towards (0.76, 0.56, 1), and with perspective.
    for (const { view } of [panes[1], panes[3]]) {
      expect(view).toMatchObject({ camera: null, orthographic: false, target: [1, 0, 0], fov: through.fov });
      const away = new THREE.Vector3(...view.position).sub(new THREE.Vector3(1, 0, 0));
      expect(away.length()).toBeCloseTo(4, 9);
      expect(away.angleTo(new THREE.Vector3(0.76, 0.56, 1))).toBeCloseTo(0, 6);
    }
    // What still has its camera is not touched.
    expect(removeNodes(divided, ['lamp'])).toMatchObject({ view: through, layout: divided.layout });
  });
  it('frames the pieces left in each view that loses its camera, also when it goes with its parent', () => {
    const start = scene(), asked: [number, readonly string[]][] = [];
    start.nodes = sortNodes([...start.nodes.map((node) => (node.id === 'eye' ? { ...node, parent: 'lamp' } : node))]);
    const left = removeNodes({ ...start, view: { ...start.view, camera: 'eye' } }, ['lamp'], (pane, ids) => { asked.push([pane, ids]); return { position: [9, 9, 9], target: [1, 1, 1] }; });
    expect(asked).toEqual([[0, ['arm', 'hand']]]);
    expect(left.view).toMatchObject({ position: [9, 9, 9], target: [1, 1, 1], camera: null });
    expect(left.layout).toEqual({ split: 'single', main: 0, panes: [{ name: 'Perspective', view: left.view }] });
    expect(validScene(left)).toBe(true);
  });
  it('copies a piece with what hangs from it, linked among the copies', () => {
    let next = 0;
    const { scene: copied, ids: [copy] } = copyNodes(scene(), ['arm'], () => `n${next++}`);
    expect([copied.nodes.length, copied.nodes.find((node) => node.parent === copy)!.name, validScene(copied)]).toEqual([6, 'Hand', true]);
  });
  it('sorts parents first, and frees a piece whose parent is missing', () => {
    const [arm, hand] = scene().nodes;
    expect(sortNodes([hand, arm]).map((node) => node.id)).toEqual(['arm', 'hand']);
    expect(sortNodes([hand])[0].parent).toBeNull();
  });
  it('finds a free name', () => {
    expect([freeName([{ name: 'Box' }, { name: 'Box 2' }], 'Box'), freeName([{ name: 'Box 2' }], 'Box 2'), freeName([], 'Box')]).toEqual(['Box 3', 'Box 3', 'Box']);
  });
});

describe('stored geometry', () => {
  it('keeps its numbers through base64', () => {
    close(unpackFloats(packNumbers([0.5, -1.25, 1e6, 0])), [0.5, -1.25, 1e6, 0]);
    expect([...unpackIndices(packNumbers([0, 70000, 4294967295], 'index'))]).toEqual([0, 70000, 4294967295]);
    const many = Float32Array.from({ length: 50000 }, (_, i) => i / 3);
    expect(unpackFloats(packNumbers(many))).toEqual(many);
  });
});

describe('the check of a stored scene', () => {
  it('accepts an empty one, every primitive and a full one, also after saving it', () => {
    for (const good of [emptyScene(), scene(), { ...emptyScene(), nodes: Object.entries(PRIMITIVES).map(([key, shape]) => newNode(key, key, { shape })) }]) {
      expect(validScene(good)).toBe(true);
      expect(validScene(JSON.parse(JSON.stringify(good)))).toBe(true);
    }
  });
  it.each<[string, (s: any) => void]>([
    ['an unknown field', (s) => { s.script = 'x'; }],
    ['an unknown field of a piece', (s) => { s.nodes[0].onclick = 'x'; }],
    ['a piece before its parent', (s) => { s.nodes.reverse(); }],
    ['two pieces with one identity', (s) => { s.nodes[2].id = 'arm'; }],
    ['a material that is not there', (s) => { s.nodes[0].material = 'blue'; }],
    ['a mesh that is not there', (s) => { s.meshes = []; }],
    ['a texture that is not there', (s) => { s.textures = []; }],
    ['a texture from an address', (s) => { s.textures[0].source = 'https://example.test/a.png'; }],
    ['a drawing as a texture', (s) => { s.textures[0].source = 'data:image/svg+xml;base64,AAAA'; }],
    ['a colour that is not one', (s) => { s.materials[0].color = 'url(#x)'; }],
    ['a number that is not finite', (s) => { s.nodes[0].position[0] = Infinity; }],
    ['a face without its corner', (s) => { s.meshes[0].indices = packNumbers([0, 1, 3], 'index'); }],
    ['half a corner', (s) => { s.meshes[0].positions = packNumbers([0, 0, 0, 1]); }],
    ['normals for other corners', (s) => { s.meshes[0].normals = packNumbers([0, 0, 1]); }],
    ['a corner that is not a number', (s) => { s.meshes[0].positions = packNumbers([0, 0, 0, 1, 0, 0, 0, NaN, 0]); }],
    ['a shape nobody knows', (s) => { s.nodes[0].shape = { type: 'constructor' }; }],
    ['a piece that is also a light', (s) => { s.nodes[0].light = newLight('sun'); }],
    ['a view through something else', (s) => { s.view.camera = 'lamp'; }],
    ['too many segments', (s) => { s.nodes[0].shape = { ...PRIMITIVES.sphere, segments: 100000 }; }],
  ])('refuses %s', (_, change) => {
    const broken = structuredClone(scene());
    change(broken);
    expect(validScene(broken)).toBe(false);
  });
});

describe('the kinds of sphere', () => {
  it('turns one ball into another of the same radius', async () => {
    const { asSphere } = await import('../src/scene3d');
    const ball = { type: 'sphere' as const, radius: 1.25, segments: 32, rings: 16 };
    expect(asSphere(ball, 'icoSphere')).toEqual({ type: 'icoSphere', radius: 1.25, detail: 3 });
    expect(asSphere(ball, 'quadSphere')).toEqual({ type: 'quadSphere', radius: 1.25, segments: 16 });
    expect(asSphere(PRIMITIVES.box, 'sphere')).toEqual({ ...PRIMITIVES.sphere, radius: 0.5 });
  });
  it('stores an ico sphere only with a detail from 0 to 6', () => {
    const withShape = (shape: unknown) => validScene({ ...emptyScene(), nodes: [newNode('a', 'A', { shape: shape as never })] });
    expect(withShape({ type: 'icoSphere', radius: 1, detail: 6 })).toBe(true);
    expect(withShape({ type: 'icoSphere', radius: 1, detail: 7 })).toBe(false);
    expect(withShape({ type: 'icoSphere', radius: 1, detail: 1.5 })).toBe(false);
  });
});
