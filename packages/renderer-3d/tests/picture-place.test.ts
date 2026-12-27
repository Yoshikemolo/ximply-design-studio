import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { placePicture, roundSize } from '../src/picture-place';

/** SC-0194: where a picture dropped or pasted in the 3D view goes. */
const from = (eye: number[], target = [0, 0, 0], through = target, tall = 4) => {
  const e = new THREE.Vector3(...eye), t = new THREE.Vector3(...target);
  return placePicture(new THREE.Ray(e.clone(), new THREE.Vector3(...through).sub(e).normalize()), t, t.clone().sub(e).normalize(), e.distanceTo(t), tall);
};
const front = (rotation: number[]) => new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(...rotation)).toArray().map((v) => Math.round(v) + 0);
const top = (rotation: number[]) => new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(...rotation)).toArray().map((v) => Math.round(v) + 0);

describe('place of a picture', () => {
  it('looks at the side it is seen from', () => {
    expect([[3, 1, 5], [5, 1, 3], [-5, 1, 3], [1, 1, -5], [3, 3, 3]].map((eye) => front(from(eye).rotation))).toEqual([[0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 0, -1], [0, 0, 1]]);
  });
  it('stands on the ground under the pointer', () => {
    expect(from([0, 2, 5], [0, 0, 0], [1, 0, 0.5])).toMatchObject({ point: [1, 0, 0.5], stands: true, right: [1, 0, 0] });
  });
  it('goes to the plane of the middle of the view when the ground is not seen or is far', () => {
    expect(from([0, 1, 5], [0, 1, 0])).toMatchObject({ point: [0, 1, 0], stands: false });
    expect(from([0, 1, 5], [0, 1, 0], [0, 0.99, 0])).toMatchObject({ point: [0, 0.99, 0], stands: false });
  });
  it('lies on the ground, the right way up, from above and from below', () => {
    const above = from([0, 5, 0], [0, 0, 0], [1, 0, 2]), below = from([0, -5, 0]);
    expect([above.point, above.stands, front(above.rotation), top(above.rotation)]).toEqual([[1, 0, 2], false, [0, 1, 0], [0, 0, -1]]);
    expect(front(below.rotation)).toEqual([0, -1, 0]);
  });
  it('takes a round size that fits the view', () => {
    expect([4.2, 0.09, 1, 12, 70, 0].map(roundSize)).toEqual([2, 0.05, 1, 10, 50, 0.000001]);
    expect(from([0, 2, 5], undefined, undefined, 0.3).size).toBe(0.1);
  });
});
