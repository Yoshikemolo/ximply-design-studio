// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { HOLE, RIB, RING } from '../../domain/tests/fixtures/drawn-outlines';
import { fromTriangles, isClosed } from '../../domain/src/polymesh3d';
import { closedSurfaces } from '../../domain/src/solid-mesh3d';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PRIMITIVES, Scene3D, Shape3D, emptyScene, newCamera, newLight, newMaterial, newNode, validMesh, validScene } from '../../domain/src/scene3d';
import { quatFromDegrees } from '../../domain/src/space3d';
import { buildShape, nodeGeometry, storedMesh } from '../src/geometry';
import { EXPORTS, exportScene, importFormat, importModel } from '../src/exchange';

/** The volume a closed surface holds by the divergence theorem; it is negative when its faces look inwards. */
function volume(geometry: THREE.BufferGeometry): number {
  const at = geometry.getAttribute('position'), index = geometry.index, count = index ? index.count : at.count, corner = (i: number) => new THREE.Vector3().fromBufferAttribute(at, index ? index.getX(i) : i);
  let sum = 0;
  for (let i = 0; i < count; i += 3) sum += corner(i).dot(corner(i + 1).cross(corner(i + 2))) / 6;
  return sum;
}
const size = (geometry: THREE.BufferGeometry) => { geometry.computeBoundingBox(); return geometry.boundingBox!.getSize(new THREE.Vector3()).toArray(); };
const square = [-1, -1, 1, -1, 1, 1, -1, 1];

describe('the shapes of a scene', () => {
  it.each<[string, Shape3D, number, number]>([
    ['box', PRIMITIVES.box, 1, 6], ['sphere', PRIMITIVES.sphere, (4 / 3) * Math.PI * 0.125, 1], ['quadSphere', PRIMITIVES.quadSphere, (4 / 3) * Math.PI * 0.125, 1],
    ['cylinder', PRIMITIVES.cylinder, Math.PI * 0.25, 2], ['torus', PRIMITIVES.torus, 2 * Math.PI ** 2 * 0.4 * 0.0225, 1], ['capsule', PRIMITIVES.capsule, Math.PI * 0.09 * 0.6 + (4 / 3) * Math.PI * 0.027, 1],
    ['extrude', { type: 'extrude', outlines: [{ points: square, holes: [] }], depth: 0.5, bevel: 0, bevelSegments: 0 }, 2, 6],
    ['extrude with a hole', { type: 'extrude', outlines: [{ points: square, holes: [square.map((v) => v / 2)] }], depth: 0.5, bevel: 0, bevelSegments: 0 }, 1.5, 6],
    ['a lathe from the bottom up', { type: 'lathe', profile: [0, 0, 0.5, 0, 0.5, 2, 0, 2], segments: 96, angle: 360 }, Math.PI * 0.5, 2],
    ['a lathe from the top down', { type: 'lathe', profile: [0, 2, 0.5, 2, 0.5, 0, 0, 0], segments: 96, angle: 360 }, Math.PI * 0.5, 2],
  ])('%s holds its volume, with its outside out', (_, shape, expected, digits) => {
    const geometry = buildShape(shape, []);
    expect(volume(geometry) / expected).toBeCloseTo(1, digits);
    for (const name of ['position', 'normal', 'uv']) expect(geometry.getAttribute(name), name).toBeTruthy();
  });
  it('keeps a bevelled drawing inside its outline and its thickness, centred on it', () => {
    const geometry = buildShape({ type: 'extrude', outlines: [{ points: square, holes: [] }], depth: 0.5, bevel: 0.1, bevelSegments: 4 }, []);
    expect(size(geometry).map((value) => +value.toFixed(5))).toEqual([2, 2, 0.5]);
    expect(geometry.boundingBox!.min.z).toBeCloseTo(-0.25, 6);
  });
  it('closes the caps of a drawing whose bevel is larger than its corners, with its picture in place', () => {
    const area = (p: number[]) => Math.abs(p.reduce((sum, v, i) => sum + (i % 2 ? 0 : v * p[(i + 3) % p.length] - p[i + 1] * p[(i + 2) % p.length]), 0) / 2);
    for (const [name, outlines] of [['ring', [{ points: RING, holes: [HOLE] }]], ['rib', [{ points: RIB, holes: [] }]], ['both', [{ points: RING, holes: [HOLE] }, { points: RIB.map((v, i) => (i % 2 ? v : v + 9)), holes: [] }]]] as const) {
      const shape = { type: 'extrude' as const, outlines: outlines.map((o) => ({ points: [...o.points], holes: o.holes.map((hole) => [...hole]) })), depth: 0.2, bevel: 0.01, bevelSegments: 3 };
      const geometry = buildShape(shape, []), at = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv'), plain = outlines.reduce((sum, o) => sum + area([...o.points]) - o.holes.reduce((s, h) => s + area([...h]), 0), 0) * 0.2;
      expect(isClosed(fromTriangles(at.array, Array.from({ length: at.count }, (_, i) => i))), name).toBe(true);
      expect(volume(geometry) / plain, name).toBeGreaterThan(0.99);
      expect(volume(geometry) / plain, name).toBeLessThan(1);
      expect([...normal.array, ...uv.array].every(Number.isFinite), name).toBe(true);
      // The picture lies on the front as it was drawn: its place follows from the place of each corner.
      const xs = outlines.flatMap((o) => o.points.filter((_, i) => i % 2 === 0)), ys = outlines.flatMap((o) => o.points.filter((_, i) => i % 2)), left = Math.min(...xs), low = Math.min(...ys), wide = Math.max(...xs) - left, high = Math.max(...ys) - low;
      for (let i = 0; i < at.count; i++) if (normal.getZ(i) > 0.999) { expect(uv.getX(i)).toBeCloseTo((at.getX(i) - left) / wide, 4); expect(uv.getY(i)).toBeCloseTo((at.getY(i) - low) / high, 4); }
    }
  });
  it('lays a picture once over the front of a drawing', () => {
    const geometry = buildShape({ type: 'extrude', outlines: [{ points: square.map((v) => v * 3), holes: [] }], depth: 1, bevel: 0, bevelSegments: 0 }, []), uv = geometry.getAttribute('uv'), normal = geometry.getAttribute('normal');
    const front = Array.from({ length: uv.count }, (_, i) => i).filter((i) => normal.getZ(i) > 0.9).flatMap((i) => [uv.getX(i), uv.getY(i)]);
    expect([Math.min(...front), Math.max(...front)]).toEqual([0, 1]);
  });
  it('carries a round and a drawn section along a path', () => {
    const path = [0, 0, 0, 0, 0, 3], base = { type: 'sweep' as const, path, radius: 0.5, segments: 8, sides: 32, closed: false };
    expect(size(buildShape({ ...base, section: [] }, []))[2]).toBeCloseTo(3, 5);
    expect(Math.abs(volume(buildShape({ ...base, section: square }, [])))).toBeCloseTo(12, 4);
  });
  it('closes the ends of an open tube, facing out, and adds none to one that closes on itself', () => {
    const base = { type: 'sweep' as const, path: [0, 0, 0, 1, 2, 0, 0, 3, 1], radius: 0.2, section: [], segments: 24, sides: 16, closed: false };
    expect(closedSurfaces(buildShape(base, []).getAttribute('position').array, buildShape(base, []).index!.array)?.surfaces).toHaveLength(1);
    expect(closedSurfaces(buildShape({ ...base, closed: true }, []).getAttribute('position').array, buildShape({ ...base, closed: true }, []).index!.array)?.surfaces).toHaveLength(1);
    // A regular prism of 32 sides and length 3, all its faces wound outwards.
    const straight = buildShape({ ...base, path: [0, 0, 0, 0, 0, 3], radius: 0.5, sides: 32 }, []);
    expect(volume(straight)).toBeCloseTo(16 * 0.25 * Math.sin(Math.PI / 16) * 3, 4);
    const normal = straight.getAttribute('normal'), at = straight.getAttribute('position'), last = at.count - 1;
    expect([at.getZ(last), normal.getZ(last)]).toEqual([3, 1]);
  });
  it('places a piece about its insertion point', () => {
    const geometry = nodeGeometry({ shape: PRIMITIVES.box, pivot: [0.5, 0, 0] }, []);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.max.toArray()).toEqual([0, 0.5, 0.5]);
  });
  it('is stored and read back the same', () => {
    const geometry = buildShape(PRIMITIVES.torus, []), mesh = storedMesh('t', geometry), again = buildShape({ type: 'mesh', mesh: 't' }, [mesh]);
    expect(validMesh(mesh)).toBe(true);
    for (const name of ['position', 'normal', 'uv']) expect(again.getAttribute(name).array).toEqual(geometry.getAttribute(name).array);
    expect(volume(again)).toBeCloseTo(volume(geometry), 6);
  });
});

function arm(): Scene3D {
  return { ...emptyScene(), materials: [newMaterial('red', 'Red', { color: '#ff0000', metalness: 0.25, roughness: 0.75 })], nodes: [
    newNode('a', 'Arm', { shape: PRIMITIVES.box, material: 'red', position: [0, 1, 0], rotation: quatFromDegrees([0, 0, 90]) }),
    newNode('b', 'Hand', { parent: 'a', shape: PRIMITIVES.box, position: [0, 2, 0], pivot: [0, -0.5, 0], scale: [-1, 1, 1] }),
    newNode('c', 'Hidden', { shape: PRIMITIVES.box, position: [9, 9, 9], visible: false }),
    newNode('l', 'Lamp', { light: newLight('spot', { angle: 20 }) }), newNode('e', 'Eye', { camera: newCamera({ fov: 50 }) }),
  ] };
}
let next = 0;
const makeId = () => `i${next++}`;

describe('files of other programs', () => {
  it('writes a GLB that another reader opens with its pieces linked and placed', async () => {
    const data = await (await exportScene(arm(), 'glb', { name: 'Robot' })).arrayBuffer(), { scene } = await new GLTFLoader().parseAsync(data, '');
    const hand = scene.getObjectByName('Hand') as THREE.Mesh, parent = scene.getObjectByName('Arm') as THREE.Mesh;
    expect(hand.parent).toBe(parent);
    expect(hand.getWorldPosition(new THREE.Vector3()).toArray().map((v) => +v.toFixed(5))).toEqual([-2, 1, 0]);
    expect((parent.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('ff0000');
    expect(scene.getObjectByName('Lamp')).toBeTruthy();
    expect(new TextDecoder().decode(data)).not.toContain('"piece"');
  });
  it('reads back what it wrote: pieces, links, materials, light and camera', async () => {
    const data = await (await exportScene(arm(), 'glb')).arrayBuffer(), read = await importModel('robot.glb', data, makeId, [{ name: 'Arm' }]);
    const named = (name: string) => read.nodes.find((node) => node.name === name)!;
    expect(named('Hand').parent).toBe(named('Arm 2').id);
    expect([read.materials.some((m) => m.name === 'Red' && m.color === '#ff0000' && m.roughness === 0.75), !!read.nodes.find((n) => n.light), !!read.nodes.find((n) => n.camera)]).toEqual([true, true, true]);
    expect(validScene({ ...emptyScene(), ...read })).toBe(true);
  });
  it('writes an STL in millimetres, standing on Z, without what is hidden and with mirrored pieces outside out', async () => {
    const geometry = new STLLoader().parse(await (await exportScene(arm(), 'stl')).arrayBuffer());
    expect(volume(geometry) / 1e9).toBeCloseTo(2, 4);
    expect(size(geometry).map(Math.round)).toEqual([3500, 1000, 1000]);
  });
  it('writes the others, and refuses a scene with nothing to see', async () => {
    for (const { id } of EXPORTS) expect((await exportScene(arm(), id, { name: 'Robot arm' })).size, id).toBeGreaterThan(500);
    await expect(exportScene(emptyScene(), 'stl')).rejects.toThrow('nothing visible');
  });
  it('reads OBJ and STL, and says no to the rest', async () => {
    const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
    const read = await importModel('tri.OBJ', bytes('o Tri\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'), makeId);
    expect([read.nodes[0].name, read.nodes[0].parent, read.meshes.length]).toEqual(['Tri', null, 1]);
    const solid = await importModel('a.stl', await (await exportScene(arm(), 'stl')).arrayBuffer(), makeId);
    expect(volume(buildShape(solid.nodes[0].shape!, solid.meshes))).toBeCloseTo(2, 3);
    expect([importFormat('a.blend'), importFormat('a.FBX')]).toEqual([null, 'fbx']);
    await expect(importModel('a.blend', bytes('x'), makeId)).rejects.toThrow('cannot be read');
    await expect(importModel('a.glb', bytes('not a file'), makeId)).rejects.toThrow('cannot be read');
  });
});

describe('the kinds of sphere', () => {
  it('builds an ico sphere of equal triangles on its radius, sharing its corners', () => {
    for (const detail of [0, 1, 3]) {
      const geometry = buildShape({ type: 'icoSphere', radius: 0.7, detail }, []), position = geometry.getAttribute('position');
      // Each face of the icosahedron splits into (detail + 1)² triangles; corners are shared.
      expect(geometry.index!.count / 3).toBe(20 * (detail + 1) ** 2);
      expect(position.count).toBe(10 * (detail + 1) ** 2 + 2);
      for (let i = 0; i < position.count; i++) expect(Math.hypot(position.getX(i), position.getY(i), position.getZ(i))).toBeCloseTo(0.7, 6);
    }
  });
});
