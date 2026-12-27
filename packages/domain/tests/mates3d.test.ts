import { describe, expect, it } from 'vitest';
import { evenness, held, levelled, mated, matesOn } from '../src/mates3d';
import type { Vec3 } from '../src/scene3d';
import { type Sculpt, SculptField, type SculptForm, sculptMesh } from '../src/sculpt3d';

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const ball = (at: Vec3, radii: Vec3, more: Partial<SculptForm> = {}) => ({ kind: 'ball', at, radii, rotation: [0, 0, 0], op: 'add', blend: 0.01, mirror: false, color: null, ...more }) as SculptForm;
const limb = (path: number[], radii: number[], more: Partial<SculptForm> = {}) => ({ kind: 'limb', path, radii, flat: 1, facing: [0, 0, 1], op: 'add', blend: 0.01, mirror: false, color: null, ...more }) as SculptForm;
const sculpt = (forms: SculptForm[], more: Partial<Sculpt> = {}): Sculpt => ({ color: '#888888', detail: 60, paint: [], forms, ...more });
/** A trunk, a leg to each side that step apart, with a foot and a toe, and a tail to one side. */
const animal = () => sculpt([
  limb([0, 0.5, -0.4, 0, 0.5, 0.4], [0.15, 0.15]),
  limb([-0.12, 0.4, 0.2, -0.12, 0.05, 0.3], [0.07, 0.05]), limb([0.12, 0.4, 0.2, 0.12, 0.05, 0.1], [0.07, 0.05]),
  ball([-0.12, 0.04, 0.33], [0.06, 0.04, 0.08]), ball([0.12, 0.04, 0.13], [0.06, 0.04, 0.08]),
  ball([-0.12, 0.04, 0.4], [0.02, 0.02, 0.03]), ball([0.12, 0.04, 0.2], [0.02, 0.02, 0.03]),
  limb([0, 0.5, -0.4, 0.2, 0.6, -0.6], [0.05, 0.02]),
]);

describe('the two sides of a body', () => {
  it('know each other, however the pose bends them', () => {
    expect(mated(animal()).forms.map(({ mate }) => mate)).toEqual([0, 2, 1, 4, 3, 6, 5, 7]);
    // What was written once for both sides is there twice.
    expect(mated(sculpt([ball([0.3, 0, 0], [0.1, 0.1, 0.1], { mirror: true })])).forms.map((form) => [(form as { at: Vec3 }).at[0], form.mate])).toEqual([[0.3, 1], [-0.3, 0]]);
  });
  it('say what may differ: the end of a leg and of a tail, not a trunk', () => {
    const { even } = evenness(mated(animal()));
    expect(even.share[0]).toEqual([0, 0]);
    expect(even.share[1][0]).toBe(0);
    expect(even.share[1][1]).toBe(1);
    expect(even.share[7]).toEqual([0, 1]);
  });
  it('are alike again after a picture moved one of them, and the pose stays', () => {
    const { sculpt: made, even } = evenness(mated(animal())), forms = made.forms.map((form) => structuredClone(form));
    // The trunk bent to a side, one leg thicker and its root further out.
    (forms[0] as { path: number[] }).path[3] = 0.06;
    (forms[1] as { radii: number[] }).radii[0] = 0.09; (forms[1] as { path: number[] }).path[0] = -0.16;
    const out = levelled({ ...made, forms }, even), [trunk, left, right, , , , , tail] = out.forms as { path: number[]; radii: number[] }[];
    const m = out.planes![made.parts!.indexOf(null)], side = (p: number[]) => m[0] * (p[0] - m[12]) + m[1] * (p[1] - m[13]) + m[2] * (p[2] - m[14]);
    expect(side(trunk.path.slice(0, 3))).toBeCloseTo(0, 6);
    expect(side(trunk.path.slice(3, 6))).toBeCloseTo(0, 6);
    expect(left.radii[0]).toBeCloseTo(right.radii[0], 9);
    expect(side(left.path.slice(0, 3))).toBeCloseTo(-side(right.path.slice(0, 3)), 6);
    // One still steps ahead of the other, and the tail still goes to its side.
    expect(left.path[5] - right.path[5]).toBeCloseTo(0.2, 1);
    expect(tail.path[3]).toBeGreaterThan(0.15);
  });
  it('have toes that go with their foot, and the foot with its leg', () => {
    const forms = mated(animal()).forms, map = held(forms);
    expect(map.get(forms[3])?.limb).toBe(forms[1]);
    expect(map.get(forms[5])?.limb).toBe(forms[1]);
    expect(map.get(forms[6])?.limb).toBe(forms[2]);
    expect(map.has(forms[0])).toBe(false);
  });
  it('lend each other their colours: a point of a leg finds the same one of the other leg', () => {
    const body = mated(animal()), skin = sculptMesh(body), mates = matesOn(body, I, skin, () => true)!;
    let found = 0;
    for (let i = 0; i < skin.positions.length / 3; i++) {
      const [x, y, z] = skin.positions.subarray(i * 3, i * 3 + 3);
      if (Math.abs(x + 0.17) > 0.012 || y < 0.15 || y > 0.25 || mates.alike[i] < 0.9) continue;
      found++;
      // The legs lean opposite ways from the same root: at this height the other one is behind.
      expect(mates.over[i * 6]).toBeCloseTo(-x, 1);
      expect(mates.over[i * 6 + 2]).toBeLessThan(z);
    }
    expect(found).toBeGreaterThan(5);
  });
});

describe('a head on its neck', () => {
  it('grows out of it without a crease, and an ear stays free', () => {
    const forms = [limb([0, 0, 0, 0, 0.4, 0], [0.1, 0.1]), ball([0, 0.52, 0.06], [0.14, 0.14, 0.14], { part: 0 }), ball([0, 0.55, 0.15], [0.05, 0.05, 0.05], { part: 0 })], apart = forms.map((form) => ({ ...form, blend: 0 }) as SculptForm);
    const corner: Vec3 = [0, 0.4, -0.115];
    expect(new SculptField(sculpt(forms)).distance(...corner, 0.05)).toBeLessThan(new SculptField(sculpt(apart)).distance(...corner, 0.05) - 0.002);
    // On the grid as at a point.
    const field = new SculptField(sculpt(forms)), values = new Float32Array(27), step = 0.01, from: Vec3 = [-0.01, 0.39, -0.125];
    field.fill(values, [3, 3, 3], from, step);
    expect(values[13]).toBeCloseTo(field.distance(0, 0.4, -0.115, 0.05), 5);
  });
});
