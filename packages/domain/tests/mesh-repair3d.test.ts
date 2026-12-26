import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { describe, expect, it } from 'vitest';
import { mendCaps } from '../src/cap-repair3d';
import { settleScale } from '../src/even-scale3d';
import { roundBar } from '../src/round-mesh3d';
import { PRIMITIVES, Vec3, emptyScene, newNode, worldMatrix } from '../src/scene3d';
import { multiply4 } from '../src/space3d';

/**
 * SC-0175: meshes of extruded drawings and cylinders taken as solids. The outlines come from a
 * drawing whose rounded corners and tips are smaller than its bevel. Volumes are measured here.
 */
const RIB = [-0.499135, 0.230589, -0.5, 0.233413, -0.444684, 0.174895, -0.38837, 0.121475, -0.331354, 0.072921, -0.273935, 0.029001, -0.216412, -0.010516, -0.159081, -0.045864, -0.102242, -0.077273, -0.046193, -0.104975, 0.008769, -0.129202, 0.062346, -0.150186, 0.114239, -0.168158, 0.16415, -0.183352, 0.211781, -0.195997, 0.256834, -0.206327, 0.299012, -0.214573, 0.338015, -0.220966, 0.373546, -0.225739, 0.405306, -0.229124, 0.432998, -0.231352, 0.456324, -0.232655, 0.474985, -0.233264, 0.488684, -0.233413, 0.497121, -0.233332, 0.5, -0.233254, 0.496287, -0.233254, 0.485571, -0.233254, 0.46849, -0.233254, 0.445679, -0.233254, 0.417776, -0.233254, 0.385417, -0.233254, 0.349238, -0.233254, 0.309877, -0.233254, 0.267969, -0.233254, 0.224151, -0.233254, 0.179061, -0.233254, 0.133333, -0.233254, 0.087606, -0.233254, 0.042515, -0.233254, -0.001302, -0.233254, -0.04321, -0.233254, -0.082571, -0.233254, -0.11875, -0.233254, -0.151109, -0.233254, -0.179012, -0.233254, -0.201823, -0.233254, -0.218904, -0.233254, -0.22962, -0.233254, -0.233333, -0.233254, -0.234705, -0.230911, -0.238661, -0.224148, -0.244965, -0.213366, -0.25338, -0.198965, -0.263669, -0.181343, -0.275594, -0.160902, -0.28892, -0.13804, -0.303408, -0.113158, -0.318823, -0.086656, -0.334926, -0.058933, -0.351481, -0.03039, -0.368251, -0.001426, -0.385, 0.027559, -0.401489, 0.056165, -0.417482, 0.083993, -0.432742, 0.110641, -0.447033, 0.135711, -0.460116, 0.158803, -0.471756, 0.179516, -0.481714, 0.197451, -0.489755, 0.212208, -0.495641, 0.223388];
const RING = [0.337702, -0.496646, 0.337702, -0.5, 0.334282, -0.5, 0.324413, -0.5, 0.308681, -0.5, 0.287672, -0.5, 0.261973, -0.5, 0.23217, -0.5, 0.19885, -0.5, 0.162597, -0.5, 0.124, -0.5, 0.083644, -0.5, 0.042115, -0.5, 0.0, -0.5, -0.042115, -0.5, -0.083644, -0.5, -0.124, -0.5, -0.162597, -0.5, -0.19885, -0.5, -0.23217, -0.5, -0.261973, -0.5, -0.287672, -0.5, -0.308681, -0.5, -0.324413, -0.5, -0.334282, -0.5, -0.337702, -0.5, -0.337702, -0.496646, -0.337702, -0.486969, -0.337702, -0.471542, -0.337702, -0.450941, -0.337702, -0.425741, -0.337702, -0.396516, -0.337702, -0.363842, -0.337702, -0.328293, -0.337702, -0.290445, -0.337702, -0.250872, -0.337702, -0.210149, -0.337702, -0.168851, -0.337702, -0.127553, -0.337702, -0.08683, -0.337702, -0.047257, -0.337702, -0.009409, -0.337702, 0.02614, -0.337702, 0.058814, -0.337702, 0.088038, -0.337702, 0.113239, -0.337702, 0.13384, -0.337702, 0.149267, -0.337702, 0.158944, -0.337702, 0.162298, -0.336915, 0.185344, -0.334557, 0.208282, -0.330639, 0.231006, -0.325179, 0.253409, -0.318203, 0.275388, -0.309744, 0.296839, -0.299841, 0.317663, -0.288539, 0.337763, -0.275892, 0.357044, -0.261959, 0.375418, -0.246805, 0.392798, -0.2305, 0.409103, -0.21312, 0.424257, -0.194746, 0.43819, -0.175465, 0.450837, -0.155365, 0.462139, -0.134541, 0.472042, -0.11309, 0.480501, -0.091111, 0.487477, -0.068708, 0.492937, -0.045984, 0.496855, -0.023046, 0.499213, 0.0, 0.5, 0.023046, 0.499213, 0.045984, 0.496855, 0.068708, 0.492937, 0.091111, 0.487477, 0.11309, 0.480501, 0.134541, 0.472042, 0.155365, 0.462139, 0.175465, 0.450837, 0.194746, 0.43819, 0.21312, 0.424257, 0.2305, 0.409103, 0.246805, 0.392798, 0.261959, 0.375418, 0.275892, 0.357044, 0.288539, 0.337763, 0.299841, 0.317663, 0.309744, 0.296839, 0.318203, 0.275388, 0.325179, 0.253409, 0.330639, 0.231006, 0.334557, 0.208282, 0.336915, 0.185344, 0.337702, 0.162298, 0.337702, 0.158944, 0.337702, 0.149267, 0.337702, 0.13384, 0.337702, 0.113239, 0.337702, 0.088038, 0.337702, 0.058814, 0.337702, 0.02614, 0.337702, -0.009409, 0.337702, -0.047257, 0.337702, -0.08683, 0.337702, -0.127553, 0.337702, -0.168851, 0.337702, -0.210149, 0.337702, -0.250872, 0.337702, -0.290445, 0.337702, -0.328293, 0.337702, -0.363842, 0.337702, -0.396516, 0.337702, -0.425741, 0.337702, -0.450941, 0.337702, -0.471542, 0.337702, -0.486969];
const HOLE = Array.from({ length: 96 }, (_, i) => [0.214901 * Math.cos(i * Math.PI / 48), 0.162298 + 0.214901 * Math.sin(i * Math.PI / 48)]).flat();
const pairs = (flat: number[]) => Array.from({ length: flat.length / 2 }, (_, i) => new THREE.Vector2(flat[i * 2], flat[i * 2 + 1]));
function extruded(points: number[], holes: number[][], bevel: number, turn = new THREE.Matrix4()) {
  const shape = new THREE.Shape(pairs(points)); shape.holes = holes.map((hole) => new THREE.Path(pairs(hole)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.2 - bevel * 2, steps: 1, curveSegments: 1, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3 }).applyMatrix4(turn), positions = geometry.getAttribute('position').array;
  return { positions, indices: Array.from({ length: positions.length / 3 }, (_, i) => i) };
}
const area = (p: number[]) => { let sum = 0; for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; sum += p[i] * p[j + 1] - p[i + 1] * p[j]; } return Math.abs(sum / 2); };
function measure(p: ArrayLike<number>, t: ArrayLike<number>) {
  const sides = new Map<string, number>(), at = (i: number) => new THREE.Vector3(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]), name = (i: number) => at(i).toArray().map((v) => Math.round(v * 5e5)).join();
  let volume = 0;
  for (let i = 0; i < t.length; i += 3) {
    volume += at(t[i]).dot(at(t[i + 1]).cross(at(t[i + 2]))) / 6;
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const key = `${name(t[i + a])}>${name(t[i + b])}`; sides.set(key, (sides.get(key) ?? 0) + 1); }
  }
  return { volume, closed: [...sides].every(([key, count]) => sides.get(key.split('>').reverse().join('>')) === count) };
}

describe('bevels larger than a corner', () => {
  for (const [name, points, holes] of [['a ring with small rounded corners', RING, [HOLE]], ['a rib with sharp tips', RIB, []]] as [string, number[], number[][]][]) {
    const plain = (area(points) - holes.reduce((sum, hole) => sum + area(hole), 0)) * 0.2;
    it(`closes ${name} and keeps its volume`, () => {
      const before = extruded(points, holes, 0.01), after = mendCaps(before.positions, before.indices)!;
      expect(measure(before.positions, before.indices).closed).toBe(false);
      const { closed, volume } = measure(after.positions, after.indices);
      expect(closed).toBe(true);
      expect(volume).toBeLessThan(plain);
      expect(volume).toBeGreaterThan(plain * 0.99);
    });
    it(`does the same for ${name} lying along the other axes`, () => {
      for (const turn of [new THREE.Matrix4().makeRotationX(Math.PI / 2), new THREE.Matrix4().makeRotationY(Math.PI / 2)]) {
        const before = extruded(points, holes, 0.01, turn), after = mendCaps(before.positions, before.indices)!;
        expect(measure(after.positions, after.indices).closed).toBe(true);
        expect(measure(after.positions, after.indices).volume).toBeGreaterThan(plain * 0.99);
      }
    });
  }
  it('leaves alone what has nothing to repair, and what is no extrusion', () => {
    const square = extruded([0, 0, 1, 0, 1, 1, 0, 1], [], 0.02), ball = new THREE.SphereGeometry(1, 24, 16);
    expect(mendCaps(square.positions, square.indices)).toBeNull();
    expect(mendCaps(ball.getAttribute('position').array, ball.index!.array)).toBeNull();
    expect(mendCaps([], [])).toBeNull();
  });
  it('does not join the two halves of a drawing with a thin waist', () => {
    const waist = extruded([0, 0, 1, 0, 1, 0.49, 2, 0.49, 2, 0, 3, 0, 3, 1, 2, 1, 2, 0.51, 1, 0.51, 1, 1, 0, 1], [], 0.03);
    expect(mendCaps(waist.positions, waist.indices)).toBeNull();
  });
});

describe('cylinders found again in meshes', () => {
  /** Corners are shared, as the closed surfaces of the kernel have them. */
  const bar = (made: THREE.BufferGeometry) => { made.deleteAttribute('normal'); made.deleteAttribute('uv'); const geometry = mergeVertices(made, 1e-5), p = geometry.getAttribute('position'); return roundBar(Array.from({ length: p.count }, (_, i): Vec3 => [p.getX(i), p.getY(i), p.getZ(i)]), geometry.index!.array); };
  it('gives the axis, radius and height of a placed cylinder', () => {
    const found = bar(new THREE.CylinderGeometry(0.3, 0.3, 2, 48).rotateX(0.7).rotateZ(0.4).translate(5, -2, 1))!, axis = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(0.7, 0, 0)).applyEuler(new THREE.Euler(0, 0, 0.4));
    expect(found.radius).toBeCloseTo(0.3, 5);
    expect(found.height).toBeCloseTo(2, 5);
    expect(Math.abs(axis.dot(new THREE.Vector3(...found.axis)))).toBeCloseTo(1, 6);
    expect(new THREE.Vector3(...found.base).addScaledVector(new THREE.Vector3(...found.axis), found.height / 2).distanceTo(new THREE.Vector3(5, -2, 1))).toBeLessThan(1e-5);
  });
  it('takes nothing else for one', () => {
    for (const other of [new THREE.CylinderGeometry(1, 1, 1, 8), new THREE.CylinderGeometry(0.5, 1, 1, 48), new THREE.CylinderGeometry(1, 1, 1, 48).scale(1, 1, 1.1), new THREE.CylinderGeometry(1, 1, 1, 48, 1, false, 0, Math.PI), new THREE.SphereGeometry(1, 48, 24), new THREE.BoxGeometry(1, 1, 1), new THREE.TorusGeometry(1, 0.2, 12, 48)]) expect(bar(other)).toBeNull();
  });
});

describe('pieces stretched unevenly', () => {
  const scene = { ...emptyScene(), nodes: [newNode('a', 'Plate', { shape: PRIMITIVES.box, scale: [1, 0.2, 1.5], pivot: [0.1, 0.2, 0.3], position: [1, 2, 3], rotation: [0, 0.6, 0, 0.8] }), newNode('b', 'Even', { shape: PRIMITIVES.box, scale: [2, 2, 2] })] };
  it('keep their size in the shape, in the same place', () => {
    const next = settleScale(scene, 'a', () => 'f', () => ''), node = next.nodes[0], shift = (p: readonly number[]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1];
    expect(node.scale).toEqual([1, 1, 1]);
    const feature = (node.shape as { features: { matrix: number[] }[] }).features[0], before = multiply4(worldMatrix(scene, 'a'), shift(scene.nodes[0].pivot)), after = multiply4(multiply4(worldMatrix(next, 'a'), shift(node.pivot)), feature.matrix);
    after.forEach((value, i) => expect(value).toBeCloseTo(before[i], 9));
  });
  it('stay as they are when even, or when others hang from them', () => {
    expect(settleScale(scene, 'b', () => 'f', () => '')).toBe(scene);
    const linked = { ...scene, nodes: [scene.nodes[0], { ...scene.nodes[1], parent: 'a' }] };
    expect(settleScale(linked, 'a', () => 'f', () => '')).toBe(linked);
  });
});
