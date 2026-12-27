import { describe, expect, it, vi } from 'vitest';
import { eyeMesh, eyePicture, type Eye3D } from '../src/eye3d';
import { findPart, joinPart } from '../src/detail3d';
import { fitToSides, nearestOf } from '../src/fit3d';
import type { Pixels4, SideName, SidePicture } from '../src/project3d';
import { bandMesh } from '../src/band3d';
import { cleanSide } from '../src/skin3d';
import { posed } from '../src/pose3d';
import { type ShapeJob, shapeBodies } from '../src/shape3d';
import { localMatrix, quatFromDegrees } from '../src/space3d';
import { type SculptForm, sculptMesh } from '../src/sculpt3d';

// Each case builds and measures dense bodies, which takes minutes with coverage on a shared runner; what is checked stays the same.
vi.setConfig({ testTimeout: 180_000 });

/** SC-0198: bodies that take the outline drawn of them, close pictures joined to the whole, and eyes of one piece. */
type Tone = (x: number, y: number) => number[] | null;
/** A drawing on white, from what is at each point; x and y run from -1 to 1 and up. */
function draw(size: number, at: Tone): Pixels4 {
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const tone = at((x + 0.5) / (size / 2) - 1, 1 - (y + 0.5) / (size / 2)); if (tone) data.set([...tone, 255], (y * size + x) * 4); }
  return { width: size, height: size, data };
}
const picture = (side: SideName, at: Tone, size = 300): SidePicture => cleanSide({ side, pixels: draw(size, at), mirrored: false })!;
const round = (radii: [number, number, number]): SculptForm => ({ kind: 'ball', at: [0, 0, 0], radii, rotation: [0, 0, 0], op: 'add', blend: 0, mirror: false });

describe('taking the outline of the drawings', () => {
  // The body drawn is wider, with two ears; the body made is a plain ball of the same height.
  const front: Tone = (x, y) => ((x / 0.62) ** 2 + (y / 0.6) ** 2 < 1 || ((Math.abs(x) - 0.42) / 0.16) ** 2 + ((y - 0.38) / 0.22) ** 2 < 1 ? [90, 60, 40] : null);
  const side: Tone = (x, y) => ((x / 0.5) ** 2 + (y / 0.6) ** 2 < 1 ? [90, 60, 40] : null);
  const made = () => ({ ...sculptMesh({ color: '#888888', detail: 56, paint: [], forms: [round([0.5, 0.6, 0.6])] }), way: 'soft' as const });
  it('widens, narrows and grows the body as drawn, from every side at once', () => {
    const body = made(), eye = new Float32Array([0.2, 0, 0.55]), { before, after } = fitToSides([body], [picture('front', front), picture('right', side)], [eye]);
    expect(before[0]).toBeLessThan(0.88);
    expect(after[0]).toBeGreaterThan(0.955);
    expect(after[1]).toBeGreaterThan(0.955);
    const most = [0, 0, 0];
    for (let i = 0; i < body.positions.length; i++) most[i % 3] = Math.max(most[i % 3], Math.abs(body.positions[i]));
    expect(most[0]).toBeCloseTo(0.62, 1);
    expect(most[2]).toBeCloseTo(0.5, 1);
    // What lies on it goes along: the front came in from 0.6 to 0.5.
    expect(eye[2]).toBeLessThan(0.52);
    expect(eye[2]).toBeGreaterThan(0.4);
  });
  it('leaves the faces looking out, without folds', () => {
    const body = made();
    fitToSides([body], [picture('front', front), picture('right', side)]);
    let volume = 0;
    const p = body.positions;
    for (let i = 0; i < body.indices.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => body.indices[i + k] * 3); volume += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6; }
    expect(volume).toBeGreaterThan(0.6);
    let inward = 0;
    for (let i = 0; i < p.length; i += 3) if (p[i] * body.normals[i] + p[i + 1] * body.normals[i + 1] + p[i + 2] * body.normals[i + 2] < -0.02) inward++;
    expect(inward).toBeLessThan(p.length / 3 / 100);
  });
  it('does not follow a drawing of something else', () => {
    const body = made(), was = body.positions.slice();
    fitToSides([body], [picture('front', (x, y) => (Math.abs(x) < 0.08 && Math.abs(y) < 0.9 ? [0, 0, 0] : null))]);
    expect(body.positions).toEqual(was);
  });
  it('knows the nearest cell of a set', () => {
    const wide = 17, tall = 13, set = new Uint8Array(wide * tall), ones = [20, 77, 150, 200];
    for (const at of ones) set[at] = 1;
    const near = nearestOf(set, wide, tall), far = (a: number, b: number) => Math.hypot((a % wide) - (b % wide), Math.floor(a / wide) - Math.floor(b / wide));
    for (let at = 0; at < set.length; at++) expect(far(at, near[at])).toBeLessThanOrEqual(Math.min(...ones.map((one) => far(at, one))) + 0.5);
  });
});

describe('joining a close picture', () => {
  // A body with a head on top, whose face has two dark marks; the close picture shows the head down to the neck.
  const all: Tone = (x, y) => {
    if (Math.hypot(Math.abs(x) - 0.1, y - 0.56) < 0.035) return [20, 20, 20];
    if ((x / 0.3) ** 2 + ((y - 0.55) / 0.33) ** 2 < 1) return [220, 170, 110];
    return (x / 0.42) ** 2 + ((y + 0.3) / 0.6) ** 2 < 1 ? [150, 90, 50] : null;
  };
  const close: Tone = (x, y) => (y < -0.85 ? null : all(x * 0.4, 0.58 + y * 0.4));
  it('finds where the part is, and puts it there with its finer marks', () => {
    const whole = picture('front', all, 240), part = picture('front', close, 500), place = findPart(whole, part)!;
    expect(place).not.toBeNull();
    // The head is 0.6 wide of 2 in a picture of 240: 72 pixels.
    expect(Math.abs(place.width - 72)).toBeLessThan(4);
    expect(Math.abs(place.x + place.width / 2 - 120)).toBeLessThan(2.5);
    const joined = joinPart(whole, part, place), mark = (x: number, y: number) => Array.from(joined.pixels.data.slice((Math.round(y) * joined.pixels.width + Math.round(x)) * 4, (Math.round(y) * joined.pixels.width + Math.round(x)) * 4 + 3));
    expect(joined.pixels.width).toBeGreaterThan(whole.box.width * 1.8);
    const zoom = joined.pixels.width / whole.box.width, left = (120 - 12 - whole.box.x) * zoom, up = (120 * (1 - 0.56) - whole.box.y) * zoom;
    expect(mark(left, up)[0]).toBeLessThan(60);
    expect(mark(joined.pixels.width / 2, joined.pixels.height * 0.8)[0]).toBeCloseTo(150, -1);
  });
  it('gives nothing for the picture of another thing', () => {
    expect(findPart(picture('front', all, 240), picture('front', (x, y) => (Math.abs(x) + Math.abs(y) < 0.8 ? [20, 60, 220] : null), 300))).toBeNull();
  });
});

describe('eyes of one piece', () => {
  const eye: Eye3D = { radius: 0.05, white: '#ffffff', iris: { size: 0.6, color: '#7a4a20', inner: '#c08040', ring: '#201008' }, pupil: { size: 0.45, color: '#000000', shape: 'round' }, lights: [{ at: [0.35, 0.4], size: 0.18 }], gaze: [0, 0], threads: 0, shade: 0, depth: 0 };
  /** The colour seen from the front at a place given in radii of the iris. */
  const seen = (data: Uint8ClampedArray, x: number, y: number, size = 512) => {
    const far = Math.hypot(x, y) * 0.6, angle = Math.asin(far), r = 0.5 * (angle / Math.PI) ** 0.6, turn = Math.atan2(y, x), at = (Math.floor((0.5 - r * Math.sin(turn)) * size) * size + Math.floor((0.5 + r * Math.cos(turn)) * size)) * 4;
    return Array.from(data.slice(at, at + 3));
  };
  it('paints the pupil, the iris, its ring, the light and the white where they belong', () => {
    const data = eyePicture(eye, 512);
    expect(Math.max(...seen(data, -0.1, 0))).toBeLessThan(10);
    expect(Math.min(...seen(data, 0.35, 0.4))).toBeGreaterThan(240);
    const iris = seen(data, 0, 0.68), ring = seen(data, 0, 0.97), white = seen(data, -1.3, 0);
    expect(iris[0]).toBeGreaterThan(iris[2] + 30);
    expect(ring[0]).toBeLessThan(iris[0]);
    expect(Math.min(...white)).toBeGreaterThan(245);
  });
  it('is one closed ball of its size that looks where it is told', () => {
    const ahead = eyeMesh(eye), aside = eyeMesh({ ...eye, gaze: [30, 0] });
    expect(Math.max(...ahead.positions.filter((_, i) => i % 3 === 0))).toBeCloseTo(0.05, 3);
    // Without depth it is only painted: the first corner, the middle of the pupil, is on the ball. The bulge is the dome of its own.
    expect(Array.from(ahead.positions.slice(0, 3)).map((value) => Number(value.toFixed(4)))).toEqual([0, 0, 0.05]);
    expect(aside.positions[0]).toBeCloseTo(0.05 * 0.5, 4);
    expect(Math.min(...ahead.uvs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ahead.uvs)).toBeLessThanOrEqual(1);
    for (let i = 0; i < ahead.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => Array.from(ahead.positions.slice(ahead.indices[i + k] * 3, ahead.indices[i + k] * 3 + 3))), u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]);
      expect((u[1] * w[2] - u[2] * w[1]) * a[0] + (u[2] * w[0] - u[0] * w[2]) * a[1] + (u[0] * w[1] - u[1] * w[0]) * a[2]).toBeGreaterThan(-1e-9);
    }
  });
});

describe('what lies on a body', () => {
  // A ball drawn with an eye higher than it was made: the socket carved for it must go along.
  const ball: Tone = (x, y) => (Math.hypot(x, y) < 0.8 ? (Math.hypot(x - 0.2, y - 0.3) < 0.08 ? [10, 10, 10] : [200, 160, 110]) : null), flat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const carve = { ...round([0.12, 0.12, 0.12]), at: [0.25, 0.2, 0.95] as [number, number, number], op: 'carve' as const };
  const tiny = (x: number, y: number, z: number) => ({ positions: new Float32Array([x, y, z, x + 0.01, y, z, x, y + 0.01, z]), indices: new Uint32Array([0, 1, 2]) });
  const job = (): ShapeJob => ({ bodies: [{ id: 'b', matrix: flat, along: true, sculpt: { color: '#888888', detail: 100, paint: [], forms: [round([1, 1, 1]), carve] } }, { id: 'stud', matrix: flat, along: false, mesh: tiny(0, 1, 0) }, { id: 'lamp', matrix: flat, along: false, mesh: tiny(3, 1, 0) }],
    sources: [{ side: 'front', close: false, mirrored: false, pixels: draw(400, ball) }], loose: [{ id: 'eye', along: true, points: new Float32Array([0.25, 0.2, 0.95]) }, { id: 'stud', along: false, points: new Float32Array([0, 1, 0]) }, { id: 'lamp', along: false, points: new Float32Array([3, 1, 0]) }],
    seen: [{ id: 'eye', side: 'front', close: false, at: [240, 140], sink: 0.03, around: 0.1 }] });
  it('puts an eye where it is drawn, as deep as the skin around it, and takes its socket along', { timeout: 180_000 }, () => {
    // Only what the drawing shows: neither the lamp nor the stud is in it.
    const all = job(), { bodies: [body], loose } = shapeBodies({ ...all, bodies: all.bodies.filter(({ id }) => id === 'b') }), eye = loose.find(({ id }) => id === 'eye')!.points;
    // The pixel is a quarter of the width right of the middle of a ball of radius 1, and three eighths up.
    expect(eye[0]).toBeCloseTo(0.25, 1);
    expect(eye[1]).toBeCloseTo(0.375, 1);
    expect(eye[2]).toBeGreaterThan(0.8);
    let deepest = [0, 0, 0], least = Infinity;
    const p = body.positions;
    for (let i = 0; i < p.length; i += 3) if (p[i + 2] > 0.5 && Math.hypot(p[i] - 0.25, p[i + 1] - 0.3) < 0.3) { const far = Math.hypot(p[i], p[i + 1], p[i + 2]); if (far < least) { least = far; deepest = [p[i], p[i + 1]]; } }
    expect(least).toBeLessThan(0.95);
    expect(deepest[1]).toBeCloseTo(0.35, 1);
  });
  it('fits the skin to an eye as lids do: off its iris, and with no hole beside it', { timeout: 180_000 }, () => {
    const all = job(), { bodies: [body], loose } = shapeBodies({ ...all, bodies: all.bodies.filter(({ id }) => id === 'b') }), eye = loose.find(({ id }) => id === 'eye')!.points, p = body.positions;
    const near = Array.from({ length: p.length / 3 }, (_, i) => ({ r: Math.hypot(p[i * 3] - eye[0], p[i * 3 + 1] - eye[1]) / 0.1, deep: (p[i * 3 + 2] - eye[2]) / 0.1 })).filter(({ deep }) => deep > -2.5), iris = near.filter(({ r }) => r < 0.6), beside = near.filter(({ r }) => r > 0.85 && r < 1.05);
    expect(iris.length).toBeGreaterThan(5);
    expect(beside.length).toBeGreaterThan(5);
    for (const { r, deep } of iris) expect(deep).toBeLessThan(Math.sqrt(1 - r * r));
    for (const { deep } of beside) expect(deep).toBeGreaterThan(-0.3);
  });
  it('knows what is beside a body and leaves alone what is far', () => {
    expect(shapeBodies(job()).loose.map(({ id }) => id)).toEqual(['eye', 'stud']);
  });
});

describe('joints', () => {
  it('turn what hangs from them, both halves alike, about the place of the joint', () => {
    const { forms: [left, right, limb] } = posed([{ id: 'neck', at: [0, 1, 0], rotation: [0, 90, 0], on: null }, { id: 'jaw', at: [0, 0, 1], rotation: [0, 0, 0], on: 'neck' }],
      [{ ...round([0.1, 0.2, 0.3]), at: [0.5, 0, 1], rotation: [0, 0, 30], mirror: true, joint: 'neck' }, { kind: 'limb', path: [0, 0, 0, 0, 0, 1], radii: [1, 1], flat: 0.5, facing: [1, 0, 0], op: 'add', blend: 0, mirror: false, joint: 'jaw' }], []);
    const near = (values: readonly number[], wanted: readonly number[]) => values.forEach((value, i) => expect(value).toBeCloseTo(wanted[i], 6));
    // A quarter of a turn about Y takes +Z to +X and +X to -Z.
    near((left as { at: number[] }).at, [1, 1, -0.5]);
    near((right as { at: number[] }).at, [1, 1, 0.5]);
    near((limb as { path: number[] }).path, [1, 1, 0, 2, 1, 0]);
    near((limb as { facing: number[] }).facing, [0, 0, -1]);
    const across = (form: SculptForm) => { const m = localMatrix({ position: [0, 0, 0], rotation: quatFromDegrees((form as { rotation: [number, number, number] }).rotation), scale: [1, 1, 1] }); return [m[0], m[1], m[2]]; };
    near(across(left), [0, 0.5, -Math.sqrt(0.75)]);
    // Its mirror image rises to the other side; an axis of a ball has no sense.
    near(across(right).map((value) => value * Math.sign(across(right)[1])), [0, 0.5, Math.sqrt(0.75)]);
  });
});

describe('the turns the skill promises', () => {
  it('nods down, turns to +X and tilts to -X with positive angles', () => {
    const turned = (rotation: [number, number, number], at: [number, number, number]) => (posed([{ id: 'n', at: [0, 0, 0], rotation, on: null }], [{ ...round([1, 1, 1]), at, joint: 'n' }], []).forms[0] as { at: number[] }).at;
    expect(turned([30, 0, 0], [0, 0, 1])[1]).toBeCloseTo(-0.5);
    expect(turned([0, 30, 0], [0, 0, 1])[0]).toBeCloseTo(0.5);
    expect(turned([0, 0, 30], [0, 1, 0])[0]).toBeCloseTo(-0.5);
  });
});

describe('straps', () => {
  const ring = Array.from({ length: 16 }, (_, i) => [Math.cos((i / 16) * 2 * Math.PI), 0, Math.sin((i / 16) * 2 * Math.PI)]).flat();
  const volume = (p: ArrayLike<number>, indices: ArrayLike<number>) => { let sum = 0; for (let i = 0; i < indices.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => indices[i + k] * 3); sum += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6; } return sum; };
  it('go round flat, with their inner side on the path and faces that look out', () => {
    const { positions: p, normals: n, indices } = bandMesh({ path: ring, width: 0.3, thickness: 0.05, round: 0.2, closed: true }), far = Array.from({ length: p.length / 3 }, (_, i) => Math.hypot(p[i * 3], p[i * 3 + 2]));
    expect(Math.min(...far)).toBeCloseTo(1, 2);
    expect(Math.max(...far)).toBeCloseTo(1.05, 2);
    expect(Math.max(...p.filter((_, i) => i % 3 === 1))).toBeCloseTo(0.15, 3);
    // As much as a ring of that section: its area times the way round its middle.
    expect(volume(p, indices)).toBeCloseTo(0.3 * 0.05 * 2 * Math.PI * 1.025, 2);
    const outer = far.findIndex((value) => value > 1.0499);
    expect(n[outer * 3] * p[outer * 3] + n[outer * 3 + 2] * p[outer * 3 + 2]).toBeGreaterThan(0.99);
  });
  it('lie on the skin as it looks, and are closed at their ends when open', () => {
    const { positions, indices } = bandMesh({ path: [0, 0, 0, 1, 0, 0, 2, 0, 0], width: 0.4, thickness: 0.1, round: 0, closed: false }, [0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(Math.max(...positions.filter((_, i) => i % 3 === 2))).toBeCloseTo(0.1, 5);
    expect(Math.min(...positions.filter((_, i) => i % 3 === 2))).toBeCloseTo(0, 5);
    expect(volume(positions, indices)).toBeCloseTo(0.4 * 0.1 * 2, 3);
  });
});
