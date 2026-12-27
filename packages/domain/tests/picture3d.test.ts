import { describe, expect, it, vi } from 'vitest';
import { type Eye3D, corneaMesh, eyeMesh, glintPicture } from '../src/eye3d';
import { meet, stationOf, trueView } from '../src/fit3d';
import { beforeFilm, SCENE_GIVES } from '../src/light3d';
import { axesOf, type Pixels4, type SidePicture, sightOf, toLight, viewFrom } from '../src/project3d';
import { evenOut } from '../src/relief3d';
import { parseGeneration } from '../src/scene3d-generation';
import type { Vec3 } from '../src/scene3d';
import { type SculptForm, sculptMesh } from '../src/sculpt3d';
import { type ShapeJob, shapeBodies } from '../src/shape3d';
import { across, balance, halvesOf } from '../src/symmetry3d';
import { unlight } from '../src/unlight3d';

// Each case builds and measures dense bodies, which takes minutes with coverage on a shared runner; what is checked stays the same.
vi.setConfig({ testTimeout: 180_000 });

/** SC-0200: the camera, the light and the symmetry of a picture, and eyes made as in films. */
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const ball = (radii: Vec3, extra: Record<string, unknown> = {}): SculptForm => ({ kind: 'ball', at: [0, 0, 0], radii, rotation: [0, 0, 0], op: 'add', blend: 0, mirror: false, ...extra }) as SculptForm;
function paint(size: number, at: (x: number, y: number) => number[] | null): Pixels4 {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const tone = at((x + 0.5) / (size / 2) - 1, 1 - (y + 0.5) / (size / 2)); if (tone) data.set([...tone, 255], (y * size + x) * 4); }
  return { width: size, height: size, data };
}
/** A box from corner to corner, each face of its own. */
function box([a, b, c]: Vec3, [d, e, f]: Vec3) {
  const p = [[a, b, c], [d, b, c], [d, e, c], [a, e, c], [a, b, f], [d, b, f], [d, e, f], [a, e, f]], faces = [[4, 5, 6, 7], [1, 0, 3, 2], [5, 1, 2, 6], [0, 4, 7, 3], [7, 6, 2, 3], [0, 1, 5, 4]];
  return { positions: new Float32Array(faces.flatMap((face) => face.flatMap((i) => p[i]))), indices: new Uint32Array(faces.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k))) };
}

describe('the camera of a picture', () => {
  const station = { mid: [0, 1, 0] as Vec3, far: 4, reach: 2 };
  it('sees what is nearer larger, by the ratio of the distances, and nothing changes at the depth it looks at', () => {
    const sight = sightOf({ side: 'view', turn: [0, 0], station }), out = [0, 0, 0, 0];
    sight.see(0.5, 1.5, 0, out);
    expect(out.map((v) => Number(v.toFixed(9)))).toEqual([0.5, 1.5, 0, 1]);
    // A metre nearer: 4 / 3 as large about the middle of the view.
    sight.see(0.5, 1.5, 1, out);
    expect(out[0]).toBeCloseTo(0.5 * (4 / 3), 9); expect(out[1]).toBeCloseTo(1 + 0.5 * (4 / 3), 9); expect(out[3]).toBeCloseTo(4 / 3, 9);
    const toward = sight.toward(3, 1, 0);
    [-0.6, 0, 0.8].forEach((value, axis) => expect(toward[axis]).toBeCloseTo(value, 9));
  });
  it('is put in the scene at the same place', () => {
    const { from } = axesOf({ side: 'view', turn: [90, 0] }), view = viewFrom(station, from, 2);
    [4, 1, 0].forEach((value, axis) => expect(view.position[axis]).toBeCloseTo(value, 9));
    expect(view.target).toEqual([0, 1, 0]);
    // Two metres seen whole from four away: twice the angle whose tangent is a quarter.
    expect(view.fov).toBeCloseTo((2 * Math.atan(0.25) * 180) / Math.PI, 9);
  });
  it('is as far as its lens says, and there is none without it', () => {
    const side = { side: 'view', turn: [0, 0], pixels: paint(8, () => null), box: { x: 0, y: 0, width: 8, height: 8 } } as SidePicture, body = box([-1, -0.5, -0.5], [1, 0.5, 0.5]);
    expect(stationOf(side, [body], 0)).toBeUndefined();
    expect(stationOf(side, [body], 30)!.far).toBeCloseTo(1 / Math.tan(Math.PI / 12), 6);
  });
  it('is found near the angle said, from how the object looks', () => {
    // A long box turned 60 degrees shows as wide as 2 cos 60 + 0.6 sin 60, and as tall as 1. Its width changes fast there.
    const body = box([-1, -0.5, -0.3], [1, 0.5, 0.3]), wide = 2 * Math.cos(Math.PI / 3) + 0.6 * Math.sin(Math.PI / 3), pixels = paint(300, (x, y) => (Math.abs(x) < 0.9 && Math.abs(y) < 0.9 / wide ? [90, 90, 90] : null));
    const side = { side: 'view', turn: [52, 0], pixels, box: { x: 15, y: Math.round(150 - 135 / wide), width: 270, height: Math.round(270 / wide) }, mask: Uint8Array.from({ length: 90000 }, (_, i) => (pixels.data[i * 4 + 3] ? 1 : 0)) } as SidePicture, found = trueView(side, [body]);
    expect(Math.abs(found.turn[0] - 60)).toBeLessThan(4);
    expect(found.station).toBeUndefined();
  });
  it('and another one tell together where a point is', () => {
    const point: Vec3 = [0.3, 0.8, 0.5], sights = [sightOf({ side: 'view', turn: [-20, 5], station }), sightOf({ side: 'right' })];
    const seen = sights.map((sight) => { const out = [0, 0, 0, 0]; sight.see(...point, out); return { sight, spot: [out[0], out[1]] as [number, number] }; });
    meet([0.1, 0.7, 0.1], seen).forEach((value, axis) => expect(value).toBeCloseTo(point[axis], 2));
    // One alone settles what it shows; the depth stays as it was thought.
    const alone = meet([0, 0, 0.4], [{ sight: sightOf({ side: 'front' }), spot: [0.2, 0.3] }]);
    [0.2, 0.3, 0.4].forEach((value, axis) => expect(alone[axis]).toBeCloseTo(value, 2));
  });
});

describe('the light of a picture', () => {
  const made = sculptMesh({ color: '#888888', detail: 60, paint: [], forms: [ball([1, 1, 1])] }), unit = Math.hypot(1, 1.2, 1.6), way: Vec3 = [1 / unit, 1.2 / unit, 1.6 / unit];
  // A ball of one colour under one lamp and an even sky.
  const pixels = paint(240, (x, y) => { const r = Math.hypot(x, y); if (r > 0.95) return null; const p = [x / 0.95, y / 0.95], z = Math.sqrt(1 - p[0] ** 2 - p[1] ** 2), light = 0.35 + 0.75 * Math.max(0, p[0] * way[0] + p[1] * way[1] + z * way[2]); return [0.45, 0.28, 0.16].map((v) => 255 * (v * light) ** (1 / 2.2)); });
  const side = { side: 'front', pixels, box: { x: 6, y: 6, width: 228, height: 228 } } as SidePicture;
  const bright = ({ data }: Pixels4, x: number, y: number) => { const o = (Math.round(120 - y * 114) * 240 + Math.round(120 + x * 114)) * 4; return beforeFilm([toLight[data[o]], toLight[data[o + 1]], toLight[data[o + 2]]]).reduce((a, b) => a + b, 0); };
  it('is parted from its colours: a ball of one colour comes out of one colour', () => {
    const { side: bare, lights } = unlight(side, [made], [{ from: way, color: [1, 1, 1], strength: 1 }]), spots = [[0, 0], [0.4, 0.45], [-0.45, -0.35], [0.5, -0.3], [-0.4, 0.4]], ratio = (from: Pixels4) => { const all = spots.map(([x, y]) => bright(from, x, y)); return Math.max(...all) / Math.min(...all); };
    expect(ratio(pixels)).toBeGreaterThan(1.8);
    expect(ratio(bare.pixels)).toBeLessThan(1.35);
    expect(lights.suns).toHaveLength(1);
    expect(lights.suns[0].intensity).toBeGreaterThan(0.2);
    expect(lights.suns[0].from.reduce((sum, value, axis) => sum + value * way[axis], 0)).toBeGreaterThan(0.85);
    expect(lights.around).toBeGreaterThan(0);
    // All together it lights the object about as every colour of the scene is made for.
    expect(lights.around * 0.75 + lights.suns[0].intensity / Math.PI).toBeGreaterThan(SCENE_GIVES * 0.6);
  });
  it('leaves the picture given as it was', () => {
    const before = pixels.data.slice();
    unlight(side, [made], [{ from: way, color: [1, 1, 1], strength: 1 }]);
    expect(pixels.data).toEqual(before);
  });
});

describe('what is alike on both sides', () => {
  it('has its pair across the plane', () => {
    expect(across({ way: [1, 0, 0], at: 0.5 }, [2, 3, 4])).toEqual([-1, 3, 4]);
    expect(across({ way: [1, 0, 0], at: 0.5 }, [2, 3, 4], true)).toEqual([-2, 3, 4]);
  });
  const read = (forms: object[], detail = 40) => { const shape = parseGeneration({ format: 'xds-scene3d-generation', version: 4, name: 'A', pieces: [{ id: 'a', name: 'A', shape: { type: 'sculpt', color: '#888888', detail, forms } }] }).pieces[0].shape!; return shape as Extract<typeof shape, { type: 'sculpt' }>; };
  const pair = { kind: 'ball', at: [0.6, 0, 0], radii: [0.4, 0.4, 0.4], blend: 0.1, mirror: true }, middle = { kind: 'ball', at: [0, 0, 0], radii: [0.5, 0.5, 0.5] };
  it('is told by the parts written once for both, and nothing is if none is', () => {
    const sculpt = read([middle, pair]), mesh = sculptMesh(sculpt), [half] = halvesOf(sculpt, IDENTITY, mesh, mesh.positions);
    expect(half.plane.way.map(Math.abs)).toEqual([1, 0, 0]);
    expect(half.plane.at).toBeCloseTo(0, 9);
    expect(half.alike.filter((value) => value > 0.5).length).toBeGreaterThan(half.alike.length * 0.7);
    const alone = read([middle, { ...pair, mirror: false }]), other = sculptMesh(alone);
    expect(halvesOf(alone, IDENTITY, other, other.positions).every(({ alike }) => alike.every((value, i) => value < 0.5 || Math.abs(other.positions[i * 3]) < 0.6))).toBe(true);
  });
  it('is made alike again after only one half was changed', () => {
    const sculpt = read([middle, pair], 100), mesh = sculptMesh(sculpt), halves = halvesOf(sculpt, IDENTITY, mesh, mesh.positions), body = { ...mesh, positions: mesh.positions.slice(), way: 'soft' as const }, p = body.positions;
    const bump = (x: number) => { let most = 0; for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i] - x) < 0.12 && Math.abs(p[i + 1]) < 0.12) most = Math.max(most, p[i + 2]); return most; };
    // One side is pulled 0.1 forward, as a picture would.
    for (let i = 0; i < p.length; i += 3) if (p[i + 2] > 0) p[i + 2] += 0.1 * Math.exp(-(((p[i] - 0.6) ** 2 + p[i + 1] ** 2) / 0.05));
    const before = bump(0.6) - bump(-0.6);
    balance(body, halves, [body], null);
    expect(before).toBeGreaterThan(0.08);
    expect(Math.abs(bump(0.6) - bump(-0.6))).toBeLessThan(before * 0.35);
  });
});

describe('eyes made as in films', () => {
  const eye: Eye3D = { radius: 0.05, white: '#ffffff', iris: { size: 0.6, color: '#7a4a20', inner: '#c08040', ring: '#201008' }, pupil: { size: 0.45, color: '#000000', shape: 'round' }, lights: [{ at: [0.35, 0.4], size: 0.18 }], gaze: [0, 0], threads: 0, shade: 0, depth: 0.5 };
  /** How far forward the mesh is at a distance from its axis, on the right. */
  const front = ({ positions: p }: { positions: Float32Array }, far: number) => { let best = 0, near = Infinity; for (let i = 0; i < p.length; i += 3) if (p[i + 2] > 0) { const off = Math.abs(Math.hypot(p[i], p[i + 1]) - far); if (off < near - 1e-7) { near = off; best = p[i + 2]; } } return best; };
  it('sink the iris as a dish and the pupil deeper, and leave the ball round', () => {
    const made = eyeMesh(eye), rim = 0.05 * 0.6, edge = Math.sqrt(0.05 ** 2 - rim ** 2);
    expect(front(made, rim)).toBeCloseTo(edge, 3);
    const iris = front(made, rim * 0.6), pupil = front(made, 0);
    expect(iris).toBeLessThan(edge - 0.001);
    expect(pupil).toBeLessThan(iris - 0.005);
    expect(pupil).toBeGreaterThan(0);
    // The deeper it is asked, the deeper it is.
    expect(front(eyeMesh({ ...eye, depth: 1 }), rim * 0.6)).toBeLessThan(iris);
    expect(Math.max(...made.positions.map((_, i) => (i % 3 ? 0 : Math.hypot(...made.positions.subarray(i, i + 3)))))).toBeCloseTo(0.05, 5);
  });
  it('have a clear dome that covers the iris, stands out over it and ends in the ball', () => {
    const dome = corneaMesh(eye), p = dome.positions, far = Array.from({ length: p.length / 3 }, (_, i) => [Math.hypot(p[i * 3], p[i * 3 + 1]), Math.hypot(...p.subarray(i * 3, i * 3 + 3))]);
    expect(front(dome, 0)).toBeGreaterThan(0.05 * 1.05);
    expect(Math.max(...far.map(([out]) => out))).toBeGreaterThan(0.05 * 0.6);
    const outermost = far.reduce((a, b) => (b[0] > a[0] ? b : a));
    expect(outermost[1]).toBeLessThan(0.05);
  });
  it('carry their lights on the dome, where they are told', () => {
    const size = 256, data = glintPicture(eye, size), lit: number[][] = [];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[(y * size + x) * 4] > 200) lit.push([x - size / 2, size / 2 - y]);
    const [x, y] = [0, 1].map((axis) => lit.reduce((sum, at) => sum + at[axis], 0) / lit.length);
    expect(lit.length).toBeGreaterThan(10);
    expect(Math.atan2(y, x)).toBeCloseTo(Math.atan2(0.4, 0.35), 1);
    expect(glintPicture({ ...eye, lights: [] }, 32).every((value, i) => (i % 4 === 3 ? value === 255 : value === 0))).toBe(true);
  });
});

describe('the skin', () => {
  it('is evened without shrinking', () => {
    const made = sculptMesh({ color: '#888888', detail: 40, paint: [], forms: [ball([1, 1, 1])] }), p = made.positions, wave = (i: number) => Math.hypot(p[i], p[i + 1], p[i + 2]);
    for (let i = 0; i < p.length; i += 3) { const by = 1 + 0.02 * ((i / 3) % 2 ? 1 : -1); for (let k = 0; k < 3; k++) p[i + k] *= by; }
    const off = () => { const all = Array.from({ length: p.length / 3 }, (_, i) => wave(i * 3)), mean = all.reduce((a, b) => a + b, 0) / all.length; return [mean, Math.sqrt(all.reduce((sum, value) => sum + (value - mean) ** 2, 0) / all.length)]; }, [size, rough] = off();
    evenOut(made, 10);
    const [now, left] = off();
    expect(left).toBeLessThan(rough * 0.5);
    expect(Math.abs(now - size)).toBeLessThan(0.01);
  });
  it('is closed over an eye along the edge of its lids, and an eye looks where its pupil is seen', { timeout: 180_000 }, () => {
    const pixels = paint(400, (x, y) => (Math.hypot(x, y) < 0.8 ? [200, 160, 110] : null)), edge = Array.from({ length: 16 }, (_, i) => [260 + 18 * Math.cos((i / 8) * Math.PI), 140 + 10 * Math.sin((i / 8) * Math.PI)] as [number, number]);
    // 160 pixels are the radius of the ball: the eye is 0.375 to the right and up, and its pupil 0.02 further to the right.
    const job: ShapeJob = { bodies: [{ id: 'b', matrix: IDENTITY, along: true, sculpt: { color: '#888888', detail: 80, paint: [], forms: [ball([1, 1, 1])] } }], sources: [{ side: 'front', close: false, mirrored: false, pixels }],
      loose: [{ id: 'eye', along: true, points: new Float32Array([0.375, 0.375, 0.85]) }], seen: [{ id: 'eye', side: 'front', close: false, at: [260, 140], sink: 0.12, around: 0.12, pupil: [263, 140], opening: edge }] };
    const made = shapeBodies(job), [x, y, z] = made.loose[0].points, p = made.bodies[0].positions;
    expect(x).toBeCloseTo(0.375, 1); expect(y).toBeCloseTo(0.375, 1);
    const look = made.looks.find(({ id }) => id === 'eye')!.way;
    expect(look[0]).toBeGreaterThan(0.05); expect(Math.abs(look[1])).toBeLessThan(0.08); expect(look[2]).toBeGreaterThan(0.9);
    // Inside the edge the front of the ball is free; just above it the lid covers it.
    const skin = (u: number, v: number) => { let near = Infinity, depth = 0; for (let i = 0; i < p.length; i += 3) if (p[i + 2] > 0.3) { const far = Math.hypot(p[i] - u, p[i + 1] - v); if (far < near) { near = far; depth = p[i + 2]; } } return depth; };
    expect(skin(x, y)).toBeLessThan(z + 0.12);
    expect(skin(x, y + 0.09)).toBeGreaterThan(z + Math.sqrt(0.12 ** 2 - 0.09 ** 2) - 0.02);
  });
});

describe('the format of an answer', () => {
  const eye = { id: 'e', name: 'Eye', shape: { type: 'eye', radius: 0.02, iris: { color: '#6a4020' }, depth: 0.7 } }, seen = { side: 'view', picture: 'selection', at: [400, 300], pupil: [402, 300], opening: [390, 300, 395, 290, 405, 290, 410, 300, 405, 310, 395, 310] };
  const answer = (extra: object, version = 4) => ({ format: 'xds-scene3d-generation', version, name: 'A', pieces: [eye], ...extra });
  const view = { side: 'view', picture: 'selection', crop: [0, 0, 1000, 1000], turn: [-30, 5], lens: 14 }, second = { ...view, side: 'view2', picture: 'side', turn: [-90, 0] }, mark = { at: [0, 1, 0], seen: [{ side: 'view', picture: 'selection', at: [500, 20] }] }, light = { from: [-40, 50] };
  it('takes marks, lights, lenses, more views and the lids and the pupil of an eye', () => {
    const made = parseGeneration(answer({ sides: [view, second], marks: [mark], lights: [light], pieces: [{ ...eye, seen }] }));
    expect(made.sides.map(({ side, picture, lens }) => [side, picture, lens])).toEqual([['view', 'selection', 14], ['view2', 'side', 14]]);
    expect(made.marks).toEqual([mark]);
    expect(made.lights).toEqual([{ from: [-40, 50], color: '#ffffff', strength: 1, softness: 0.6 }]);
    expect([made.pieces[0].seen!.pupil, made.pieces[0].seen!.opening!.length]).toEqual([[402, 300], 12]);
  });
  it('refuses them out of bounds, in the wrong place or before version 4', () => {
    const wrong: object[] = [{ sides: [view, view] }, { sides: [{ ...view, lens: 80 }] }, { sides: [{ side: 'front', picture: 'front', crop: [0, 0, 1000, 1000], lens: 10 }] }, { marks: Array(61).fill(mark) }, { marks: [{ ...mark, seen: [] }] }, { marks: [{ ...mark, url: 'x' }] },
      { lights: Array(5).fill(light) }, { lights: [{ from: [0, 95] }] }, { lights: [{ ...light, strength: 2 }] }, { lights: [{ ...light, color: 'red' }] },
      { pieces: [{ ...eye, seen: { ...seen, opening: seen.opening.slice(0, 10) } }] }, { pieces: [{ ...eye, seen: { ...seen, opening: [...seen.opening, 5] } }] }, { pieces: [{ ...eye, seen: { ...seen, pupil: [1200, 0] } }] }, { pieces: [{ id: 'b', name: 'B', shape: { type: 'sphere', radius: 1 }, seen }] }, { pieces: [{ ...eye, shape: { ...eye.shape, depth: 2 } }] }];
    for (const extra of wrong) expect(() => parseGeneration(answer(extra)), JSON.stringify(extra).slice(0, 120)).toThrow();
    for (const extra of [{ marks: [mark] }, { lights: [light] }]) expect(() => parseGeneration({ ...answer(extra, 3), pieces: [{ id: 'b', name: 'B' }] })).toThrow();
  });
});
