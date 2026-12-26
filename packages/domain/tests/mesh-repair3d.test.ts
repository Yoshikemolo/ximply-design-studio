import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { describe, expect, it } from 'vitest';
import { HOLE, RIB, RING } from './fixtures/drawn-outlines';
import { mendCaps, untangled } from '../src/cap-repair3d';
import { settleScale } from '../src/even-scale3d';
import { roundBar } from '../src/round-mesh3d';
import { PRIMITIVES, Vec3, emptyScene, newNode, worldMatrix } from '../src/scene3d';
import { multiply4 } from '../src/space3d';

/**
 * SC-0175: meshes of extruded drawings and cylinders taken as solids. The outlines come from a
 * drawing whose rounded corners and tips are smaller than its bevel. Volumes are measured here.
 */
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
describe('outlines that cross themselves', () => {
  const area = (p: readonly number[]) => { let sum = 0; for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; sum += p[i] * p[j + 1] - p[i + 1] * p[j]; } return Math.abs(sum / 2); };
  it('draws the loop at the tip of a rib together, and keeps its area', () => {
    const clean = untangled(RIB)!;
    expect(clean).toHaveLength(RIB.length);
    expect(Math.abs(area(clean) - area(RIB))).toBeLessThan(area(RIB) * 1e-3);
    expect(untangled(clean)).toBeNull();
  });
  it('leaves a clean outline, and one that crosses in its middle, as they are', () => {
    expect(untangled([0, 0, 2, 0, 2, 1, 0, 1])).toBeNull();
    expect(untangled([0, 0, 2, 2, 2, 0, 0, 2.5])).toBeNull();
  });
});
