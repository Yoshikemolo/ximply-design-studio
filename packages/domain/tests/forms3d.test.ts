import { describe, expect, it, vi } from 'vitest';
import { calm, type FormBody, moved, settleForms, type Sighting } from '../src/forms3d';
import { blankDocument, parseDocument } from '../src/document';
import { posed } from '../src/pose3d';
import { sightOf, type Pixels4, type SidePicture, type SideName, type Turn } from '../src/project3d';
import type { Vec3 } from '../src/scene3d';
import { type Sculpt, type SculptForm, sculptMesh } from '../src/sculpt3d';
import { shapeBodies } from '../src/shape3d';

// Each case builds and measures dense bodies, which takes minutes with coverage on a shared runner; what is checked stays the same.
vi.setConfig({ testTimeout: 180_000 });

/** SC-0201: forms go where the pictures show them, with their volume, before the skin is made. */
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], SIZE = 220;
const limb = (path: number[], radius: number, extra: object = {}): SculptForm => ({ kind: 'limb', path, radii: Array.from({ length: path.length / 3 }, () => radius), flat: 1, facing: [0, 0, 1], op: 'add', blend: 0.02, mirror: false, ...extra }) as SculptForm;
const ball = (at: Vec3, radius: number, extra: object = {}): SculptForm => ({ kind: 'ball', at, radii: [radius, radius, radius], rotation: [0, 0, 0], op: 'add', blend: 0, mirror: false, ...extra }) as SculptForm;
const sculpt = (forms: SculptForm[]): Sculpt => ({ forms, paint: [], color: '#aa8866', detail: 64 });
/** A trunk on four legs, each foot at a place of its own. */
const FEET: Vec3[] = [[-0.12, 0, 0.3], [0.12, 0, 0.3], [-0.12, 0, -0.3], [0.12, 0, -0.3]];
const beast = (shift: (p: Vec3) => Vec3 = (p) => p) => sculpt([limb([0, 0.45, -0.35, 0, 0.45, 0.35], 0.12), ...FEET.map(([x, y, z]) => limb([...shift([x, 0.4, z]), ...shift([x, 0.2, z]), ...shift([x, y, z])], 0.045)), ball(shift([0, 0.62, 0.45]), 0.13)]);
const MARKS: Vec3[] = [...FEET, [0, 0.62, 0.45], [0, 0.45, -0.47]];
/** What a far camera sees of the true body, and where it sees a point, worked out here and not by the code under test. */
function photo(body: Sculpt, side: SideName, turn?: Turn): { picture: SidePicture; spot(p: Vec3): [number, number]; pixels: Pixels4 } {
  const { positions: p, indices } = sculptMesh(body), [yaw, pitch] = (turn ?? (side === 'front' ? [0, 0] : [90, 0])).map((value) => (value * Math.PI) / 180);
  const flat = (x: number, y: number, z: number): [number, number] => [x * Math.cos(yaw) - z * Math.sin(yaw), y * Math.cos(pitch) - (x * Math.sin(yaw) + z * Math.cos(yaw)) * Math.sin(pitch)];
  const seen = Array.from({ length: p.length / 3 }, (_, i) => flat(p[i * 3], p[i * 3 + 1], p[i * 3 + 2])), low = [0, 1].map((k) => Math.min(...seen.map((one) => one[k]))), high = [0, 1].map((k) => Math.max(...seen.map((one) => one[k]))), unit = Math.max(high[0] - low[0], high[1] - low[1]) / (SIZE - 20);
  const at = ([a, b]: [number, number]): [number, number] => [10 + (a - low[0]) / unit, 10 + (high[1] - b) / unit], data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => at(seen[indices[i + k]])), area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (!area) continue;
    for (let y = Math.floor(Math.min(a[1], b[1], c[1])); y <= Math.max(a[1], b[1], c[1]); y++) for (let x = Math.floor(Math.min(a[0], b[0], c[0])); x <= Math.max(a[0], b[0], c[0]); x++) {
      const u = ((x + 0.5 - a[0]) * (c[1] - a[1]) - (y + 0.5 - a[1]) * (c[0] - a[0])) / area, v = ((b[0] - a[0]) * (y + 0.5 - a[1]) - (b[1] - a[1]) * (x + 0.5 - a[0])) / area;
      if (u >= -0.01 && v >= -0.01 && u + v <= 1.01) data.set([170, 130, 90, 255], (y * SIZE + x) * 4);
    }
  }
  const pixels = { width: SIZE, height: SIZE, data }, box = { x: 10, y: 10, width: (high[0] - low[0]) / unit, height: (high[1] - low[1]) / unit };
  const picture = { side, ...(turn ? { turn } : {}), pixels, box, mask: Uint8Array.from({ length: SIZE * SIZE }, (_, i) => (data[i * 4 + 3] ? 1 : 0)) } as SidePicture;
  return { picture, pixels, spot: (q) => { const [x, y] = at(flat(...q)); return [(x - box.x) / box.width, (y - box.y) / box.height]; } };
}
const far = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('the forms of a body', () => {
  // Legs too wide, too far forward and one of them crossed: as far off as live answers were.
  const wrong = ([x, y, z]: Vec3): Vec3 => [x * 1.35 + 0.02, y, z * 1.12 + (y < 0.3 ? 0.05 : 0.02)];
  const settle = () => {
    const shots = [photo(beast(), 'view', [-20, 0]), photo(beast(), 'view2', [-75, 0])], bodies: FormBody[] = [{ sculpt: beast(wrong), matrix: IDENTITY, way: 'soft' }];
    const sightings: Sighting[] = MARKS.map((mark) => ({ point: Float32Array.from(wrong(mark)), seen: shots.map(({ picture, spot }) => ({ side: picture, at: spot(mark) })) }));
    settleForms(bodies, shots.map(({ picture }) => picture), [], sightings);
    return { bodies, sightings };
  };
  it('go where two pictures show them, and keep their thickness', () => {
    const { bodies: [{ sculpt: made }] } = settle(), legs = made!.forms.slice(1, 5) as Extract<SculptForm, { kind: 'limb' }>[], feet = legs.map(({ path }) => path.slice(6));
    // Pictures do not say how large a thing is, so the distances between the feet are compared but for one size for all.
    const pairs = [[1, 0], [2, 0], [2, 1], [3, 0], [3, 1], [3, 2]], off = (list: ArrayLike<number>[]) => { const is = pairs.map(([a, b]) => far(list[a], list[b])), was = pairs.map(([a, b]) => far(FEET[a], FEET[b])), size = is.reduce((sum, d, k) => sum + d * was[k], 0) / is.reduce((sum, d) => sum + d * d, 0); return Math.max(...is.map((d, k) => Math.abs(d * size - was[k]))); };
    expect(off(FEET.map(wrong))).toBeGreaterThan(0.035);
    expect(off(feet)).toBeLessThan(0.015);
    for (const { radii } of legs) for (const radius of radii) { expect(radius).toBeGreaterThan(0.045 * 0.75); expect(radius).toBeLessThan(0.045 * 1.25); }
  }, 180_000);
  it('stay where they are when they already are in their place', () => {
    const shots = [photo(beast(), 'view', [-20, 0]), photo(beast(), 'view2', [-75, 0])], bodies: FormBody[] = [{ sculpt: beast(), matrix: IDENTITY, way: 'soft' }];
    settleForms(bodies, shots.map(({ picture }) => picture), [], MARKS.map((mark) => ({ point: Float32Array.from(mark), seen: shots.map(({ picture, spot }) => ({ side: picture, at: spot(mark) })) })));
    const feet = (bodies[0].sculpt!.forms.slice(1, 5) as Extract<SculptForm, { kind: 'limb' }>[]).map(({ path }) => path.slice(6));
    for (let a = 0; a < 4; a++) for (let b = 0; b < a; b++) expect(Math.abs(far(feet[a], feet[b]) - far(FEET[a], FEET[b]))).toBeLessThan(0.02);
  }, 180_000);
  it('do nothing without a picture', () => {
    const bodies: FormBody[] = [{ sculpt: beast(), matrix: IDENTITY, way: 'soft' }];
    settleForms(bodies, [], [], []);
    expect(bodies[0].sculpt).toEqual(beast());
  });
  it('of one joint move, grow and turn together', () => {
    const { forms } = posed([{ id: 'head', at: [0, 0.6, 0.4], rotation: [0, 20, 0], on: null }], [{ ...ball([0, 0, 0], 0.1), joint: 'head' }, { ...ball([0.05, 0.03, 0.08], 0.02, { mirror: true }), joint: 'head' }, limb([0, 0.3, 0.2, 0, 0.6, 0.4], 0.06)], []);
    expect(forms.map(({ part }) => part)).toEqual([0, 0, 0, undefined]);
    const go: Vec3 = [0.03, -0.01, 0.02], whole = { size: 1.1, turn: [0, 0, 0] as Vec3, step: () => go, holds: (p: readonly number[]) => p[1] > 0.5 };
    const after = moved(sculpt(forms), IDENTITY, () => [9, 9, 9], () => 1, [whole]).forms as { at: Vec3; radii: number[]; path: number[] }[];
    for (const [k, form] of (forms.slice(0, 3) as { at: Vec3; radii: number[] }[]).entries()) { form.at.forEach((value, axis) => expect(after[k].at[axis]).toBeCloseTo(value + go[axis], 6)); expect(after[k].radii[0]).toBeCloseTo(form.radii[0] * 1.1, 6); }
    // The end of the neck lies in the head and goes with it; the other end goes its own way.
    expect(after[3].path[3]).toBeCloseTo(0.03, 6); expect(after[3].path[0]).toBeCloseTo(9, 6);
  });
});

describe('the skin over them', () => {
  it('is not drawn out into threads nor crushed: neighbours share the way', () => {
    const before = Float32Array.from({ length: 33 }, (_, i) => (i % 3 === 0 ? i / 3 : 0)), after = before.slice(), indices = new Uint32Array(Array.from({ length: 9 }, (_, i) => [i, i + 1, i + 2]).flat());
    after[15] += 6;
    calm(before, after, indices);
    for (let i = 0; i < 10; i++) { const long = Math.abs(after[i * 3 + 3] - after[i * 3]); expect(long).toBeGreaterThan(0.4); expect(long).toBeLessThan(2.1); }
  });
  it('is not bent to a drawing of the front that only repeats the angle of the picture', () => {
    const view = photo(beast(), 'view', [-30, 0]), real = photo(beast(), 'front'), job = (front?: Pixels4) => ({ bodies: [{ id: 'b', sculpt: beast(), matrix: IDENTITY, along: true }], loose: [], seen: [], sources: [{ side: 'view' as SideName, turn: [-30, 0] as Turn, pixels: view.pixels, mirrored: false, close: false }, ...(front ? [{ side: 'front' as SideName, pixels: front, mirrored: false, close: false }] : [])] });
    expect(shapeBodies(job(view.pixels)).sides.map(({ side }) => side)).toEqual(['view']);
    expect(shapeBodies(job(real.pixels)).sides.map(({ side }) => side)).toEqual(['view', 'front']);
  }, 180_000);
  it('sees with the camera of this test as the editor does', () => {
    const out = [0, 0, 0, 1], sight = sightOf({ side: 'view', turn: [-20, 0] });
    sight.see(0.3, 0.2, 0.5, out);
    const yaw = (-20 * Math.PI) / 180;
    expect(out[0]).toBeCloseTo(0.3 * Math.cos(yaw) - 0.5 * Math.sin(yaw), 6); expect(out[1]).toBeCloseTo(0.2, 6);
  });
});

describe('a project with large bodies', () => {
  it('opens again when its file passes 35 MB, as saving allows', () => {
    // Spaces between the values make the same document as long as one with a large mesh.
    const text = JSON.stringify(blankDocument());
    expect(() => parseDocument(text + ' '.repeat(40_000_000))).not.toThrow();
    expect(() => parseDocument(text + ' '.repeat(200_000_000))).toThrow('Project exceeds 200 MB.');
  });
});
