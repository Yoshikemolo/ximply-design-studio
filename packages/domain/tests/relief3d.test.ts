import { describe, expect, it, vi } from 'vitest';
import { type Grain, GRAINS, grainHeights } from '../src/grain3d';
import { litBack, litPixels } from '../src/light3d';
import { type Pixels4, SIDE_AXES, axesOf } from '../src/project3d';
import { densify, finerThan, traceRelief } from '../src/relief3d';
import { parseGeneration } from '../src/scene3d-generation';
import type { Vec3 } from '../src/scene3d';
import { type SculptForm, sculptMesh } from '../src/sculpt3d';
import { type ShapeJob, shapeBodies } from '../src/shape3d';
import { makeSkins } from '../src/skin3d';
import { unwrap } from '../src/unwrap3d';

// Each case builds and measures dense bodies, which takes minutes with coverage on a shared runner; what is checked stays the same.
vi.setConfig({ testTimeout: 180_000 });

/** SC-0199: the picture laid from its own angle, small forms traced on it, fine surfaces and straps where they are seen. */
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const ball = (radii: Vec3, extra: Partial<SculptForm> = {}): SculptForm => ({ kind: 'ball', at: [0, 0, 0], radii, rotation: [0, 0, 0], op: 'add', blend: 0, mirror: false, ...extra }) as SculptForm;
/** A picture on white, from what is at each point; x and y run from -1 to 1 and up. */
function draw(size: number, at: (x: number, y: number) => number[] | null): Pixels4 {
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const tone = at((x + 0.5) / (size / 2) - 1, 1 - (y + 0.5) / (size / 2)); if (tone) data.set([...tone, 255], (y * size + x) * 4); }
  return { width: size, height: size, data };
}
/** A flat square of 1 metre on the plane z, facing it, with many corners. */
function sheet(z: number, cells = 40) {
  const positions: number[] = [], normals: number[] = [], indices: number[] = [], row = cells + 1;
  for (let j = 0; j < row; j++) for (let i = 0; i < row; i++) { positions.push(i / cells - 0.5, j / cells - 0.5, z); normals.push(0, 0, 1); }
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) { const a = j * row + i; indices.push(a, a + 1, a + row, a + 1, a + row + 1, a + row); }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) };
}

describe('a view from any angle', () => {
  it('has the axes of the straight sides at their angles, and square axes between them', () => {
    const near = (a: Vec3, b: Vec3) => a.forEach((value, k) => expect(value).toBeCloseTo(b[k], 9));
    for (const [side, turn] of [['front', [0, 0]], ['right', [90, 0]], ['back', [180, 0]], ['left', [-90, 0]]] as const) for (const axis of ['from', 'right', 'up'] as const) near(axesOf({ side: 'view', turn })[axis], SIDE_AXES[side][axis]);
    const { from, right, up } = axesOf({ side: 'view', turn: [-30, 20] });
    for (const [a, b] of [[from, right], [from, up], [right, up]]) expect(dot(a, b)).toBeCloseTo(0, 9);
    // From the side of -X, and from above.
    near(from, [-0.5 * Math.cos(Math.PI / 9), Math.sin(Math.PI / 9), Math.cos(Math.PI / 6) * Math.cos(Math.PI / 9)]);
  });
  it('lays the picture on the skin seen from there', () => {
    const pixels = draw(200, (x, y) => (Math.hypot(x, y) < 0.8 ? (x < 0 ? [200, 40, 40] : [40, 40, 200]) : null)), turn = [90, 0] as const;
    const [skin] = makeSkins([{ id: 'b', sculpt: { color: '#888888', detail: 40, paint: [], forms: [ball([1, 1, 1])] }, matrix: IDENTITY, projected: true, relief: 0 }], [{ side: 'view', turn, pixels, mirrored: false }], 256);
    // Seen from +X, the front of the ball, +Z, is at the left.
    const tone = (z: number) => { let best = 0, far = Infinity; for (let i = 0; i < skin.positions.length; i += 3) { const d = Math.hypot(skin.positions[i] - 0.9, skin.positions[i + 1], skin.positions[i + 2] - z); if (d < far) { far = d; best = i / 3; } } const x = Math.floor(skin.uvs![best * 2] * skin.size!), y = Math.floor((1 - skin.uvs![best * 2 + 1]) * skin.size!), at = (y * skin.size! + x) * 4; return [...skin.color!.subarray(at, at + 3)]; };
    expect(tone(0.4)[0]).toBeGreaterThan(tone(0.4)[2] * 2);
    expect(tone(-0.4)[2]).toBeGreaterThan(tone(-0.4)[0] * 2);
  });
});

describe('colours under the light of the scene', () => {
  /** The film curve as published (ACES, fitted by S. Hill) at an exposure of 1, written here on its own. */
  const film = (light: number[]) => {
    const [r, g, b] = light.map((value) => value / 0.6), a = [0.59719 * r + 0.35458 * g + 0.04823 * b, 0.076 * r + 0.90834 * g + 0.01566 * b, 0.0284 * r + 0.13383 * g + 0.83777 * b].map((v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081));
    return [1.60475 * a[0] - 0.53108 * a[1] - 0.07367 * a[2], -0.10208 * a[0] + 1.10813 * a[1] - 0.00605 * a[2], -0.00327 * a[0] - 0.07276 * a[1] + 1.07602 * a[2]].map((v) => Math.max(0, Math.min(1, v)));
  };
  const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4), shown = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const seen = (rgb: ArrayLike<number>) => film([0, 1, 2].map((k) => linear(rgb[k]) * 1.3 + 0.01)).map(shown);
  it('come out as they were given', () => {
    for (const rgb of [[186, 135, 97], [120, 60, 30], [60, 55, 58], [150, 150, 150]]) seen(litPixels(new Uint8ClampedArray([...rgb, 255]))).forEach((value, k) => expect(Math.abs(value - rgb[k])).toBeLessThan(3));
    expect(litBack('#ba8761')).toMatch(/^#[0-9a-f]{6}$/);
  });
  it('keep their hue when no skin can be so bright', () => {
    const [r, g, b] = seen(litPixels(new Uint8ClampedArray([252, 232, 205, 255])));
    expect(r / b).toBeCloseTo(252 / 205, 1);
    expect(g / b).toBeCloseTo(232 / 205, 1);
  });
});

describe('small forms traced on a picture', () => {
  it('sink or raise the skin under them, and nothing that lies behind', () => {
    const near = sheet(0.2), far = sheet(0), stroke = { path: [[-0.2, 0], [0.2, 0]] as [number, number][], width: 0.2, depth: -0.03 };
    traceRelief([near, far], { side: 'front' }, [stroke]);
    const z = (body: { positions: Float32Array }, x: number, y: number) => { for (let i = 0; i < body.positions.length; i += 3) if (Math.abs(body.positions[i] - x) < 1e-6 && Math.abs(body.positions[i + 1] - y) < 1e-6) return body.positions[i + 2]; throw new Error('None'); };
    expect(z(near, 0, 0)).toBeCloseTo(0.17, 5);
    // A fold ends in nothing: half way to its end it is as deep as in the middle, and at the end there is none.
    expect(z(near, 0.05, 0)).toBeCloseTo(0.17, 5);
    expect(z(near, 0.2, 0)).toBeCloseTo(0.2, 6);
    expect(z(near, 0.15, 0)).toBeGreaterThan(z(near, 0.1, 0));
    // Half way to its edge: (1 - 1/4) squared of the depth.
    expect(z(near, 0, 0.05)).toBeCloseTo(0.2 - 0.03 * 0.5625, 5);
    expect(z(near, 0, 0.1)).toBeCloseTo(0.2, 6);
    expect(z(near, 0.4, 0)).toBeCloseTo(0.2, 6);
    expect(far.positions.every((value, i) => i % 3 !== 2 || value === 0)).toBe(true);
  });
  it('get points enough, only where they are, and the skin stays closed', () => {
    const made = sculptMesh({ color: '#888888', detail: 30, paint: [], forms: [ball([1, 1, 1])] }), body = { ...made }, before = made.indices.length;
    densify(body, finerThan({ side: 'front' }, [{ path: [[0, 0.3], [0, -0.3]], width: 0.05, depth: 0.01 }]));
    expect(body.indices.length).toBeGreaterThan(before * 1.05);
    expect(body.indices.length).toBeLessThan(before * 3);
    const edges = new Map<string, number>();
    for (let i = 0; i < body.indices.length; i += 3) for (let k = 0; k < 3; k++) { const key = `${body.indices[i + k]} ${body.indices[i + ((k + 1) % 3)]}`; edges.set(key, (edges.get(key) ?? 0) + 1); }
    // Each edge is walked once in each direction.
    for (const [key, times] of edges) { expect(times).toBe(1); expect(edges.has(key.split(' ').reverse().join(' '))).toBe(true); }
    expect(body.positions.length).toBe(body.normals.length);
    const reach = Array.from({ length: (body.positions.length - made.positions.length) / 3 }, (_, i) => Math.abs(body.positions[made.positions.length + i * 3]));
    expect(Math.max(...reach)).toBeLessThan(0.3);
  });
});

describe('fine surfaces', () => {
  const flat = sheet(0, 4), side = 256, laid = unwrap(flat.positions, flat.normals, flat.indices, side);
  const grain = (kind: Grain['kind']) => grainHeights(laid, { kind, size: 0.02, depth: 0.5 }, side);
  it('are different, bounded and not flat', () => {
    const made = GRAINS.map(grain);
    for (const heights of made) {
      const used = heights.filter((value) => value > 0), mean = used.reduce((a, b) => a + b, 0) / used.length;
      expect(Math.min(...used)).toBeGreaterThanOrEqual(0); expect(Math.max(...used)).toBeLessThanOrEqual(1);
      expect(Math.sqrt(used.reduce((sum, value) => sum + (value - mean) ** 2, 0) / used.length)).toBeGreaterThan(0.03);
    }
    expect(new Set(made.map((heights) => heights.reduce((a, b) => a + b, 0).toFixed(1))).size).toBe(4);
  });
  it('have hair that hangs: it changes across it far more than along it', () => {
    const heights = grain('fur');
    let across = 0, along = 0;
    for (let y = 60; y < 190; y++) for (let x = 60; x < 190; x++) { const at = y * side + x; if (!heights[at] || !heights[at + 2] || !heights[at + side * 2]) continue; across += Math.abs(heights[at + 2] - heights[at]); along += Math.abs(heights[at + side * 2] - heights[at]); }
    expect(across).toBeGreaterThan(along * 1.5);
  });
});

describe('what is seen on the picture', () => {
  const disc = draw(200, (x, y) => (Math.hypot(x, y) < 0.8 ? [120, 80, 50] : null));
  const body = (forms: SculptForm[]) => ({ id: 'b', sculpt: { color: '#888888', detail: 48, paint: [], forms }, matrix: IDENTITY, along: true });
  it('lays the visible run of a strap there and keeps what is hidden', { timeout: 180_000 }, () => {
    const ring = Float32Array.from(Array.from({ length: 16 }, (_, i) => [Math.sin((i * Math.PI) / 8), 0, Math.cos((i * Math.PI) / 8)]).flat());
    // Drawn at a quarter of the radius above the middle: 20 of 80 pixels.
    const job: ShapeJob = { bodies: [body([ball([1, 1, 1])])], sources: [{ side: 'front', pixels: disc, mirrored: false, close: false }], loose: [{ id: 'c path', points: ring, along: true }], seen: [], lines: [{ id: 'c', side: 'front', close: false, sink: 0, closed: true, path: [[40, 80], [70, 80], [100, 80], [130, 80], [160, 80]] }] };
    const points = shapeBodies(job).loose[0].points, list = Array.from({ length: points.length / 3 }, (_, i) => [...points.subarray(i * 3, i * 3 + 3)]), front = list.filter(([, , z]) => z > 0.6), back = list.filter(([, , z]) => z < 0);
    // All of what was traced, with points enough to lie on the skin between them.
    expect(front.length).toBeGreaterThan(12);
    for (const [x, y, z] of front) { expect(y).toBeCloseTo(0.25, 1); expect(Math.hypot(x, y, z)).toBeCloseTo(1, 1); }
    expect(back.length).toBeGreaterThan(5);
    for (const [, y] of back) expect(Math.abs(y)).toBeLessThan(0.1);
    // It goes round once: no two neighbours are far apart.
    list.forEach((p, i) => { const next = list[(i + 1) % list.length]; expect(Math.hypot(p[0] - next[0], p[1] - next[1], p[2] - next[2])).toBeLessThan(0.9); });
  });
  it('gives an eye the round socket seen nearest to it, and not a dip that is long or only near in depth', { timeout: 180_000 }, () => {
    const forms = [ball([1, 1, 1]), ball([0.12, 0.1, 0.12], { at: [0.35, 0.2, 0.9], op: 'carve' }), ball([0.06, 0.12, 0.05], { at: [0.2, 0.2, 0.97], op: 'carve' })];
    const job: ShapeJob = { bodies: [body(forms)], sources: [{ side: 'front', pixels: disc, mirrored: false, close: false }], loose: [{ id: 'eye', points: new Float32Array([0.3, 0.2, 1.05]), along: true }], seen: [{ id: 'eye', side: 'front', close: false, at: [128, 84], sink: 0.05, around: 0.1 }] };
    const { bodies: [{ positions: p }], loose: [{ points: eye }] } = shapeBodies(job);
    expect(eye[0]).toBeCloseTo(0.35, 1);
    // The socket did not move away: the skin beside the eye still reaches the ball.
    const beside = Array.from({ length: p.length / 3 }, (_, i) => ({ r: Math.hypot(p[i * 3] - eye[0], p[i * 3 + 1] - eye[1]) / 0.1, deep: (p[i * 3 + 2] - eye[2]) / 0.1 })).filter(({ r, deep }) => r > 0.85 && r < 1.05 && deep > -2.5);
    expect(beside.length).toBeGreaterThan(4);
    for (const { deep } of beside) expect(deep).toBeGreaterThan(-0.4);
  });
});

describe('the answer', () => {
  const box = { id: 'a', name: 'A', shape: { type: 'box', size: [1, 1, 1] } }, answer = (extra: object, version = 4) => ({ format: 'xds-scene3d-generation', version, name: 'T', pieces: [box], ...extra });
  const view = { side: 'view', picture: 'selection', crop: [0, 0, 1000, 1000], turn: [-30, 11] }, stroke = { side: 'front', picture: 'views', path: [10, 10, 20, 30], width: 0.01, depth: -0.002 }, fur = [{ id: 'm', name: 'M', color: '#ffffff', grain: { kind: 'fur', size: 0.002 } }];
  it('may have one view with its angle, strokes and grain, in version 4 only', () => {
    const made = parseGeneration(answer({ sides: [view], strokes: [stroke], materials: fur }));
    expect(made.sides[0].turn).toEqual([-30, 11]);
    expect(made.strokes).toEqual([stroke]);
    expect(made.materials[0].grain).toEqual({ kind: 'fur', size: 0.002, depth: 0.5 });
    for (const extra of [{ sides: [view] }, { strokes: [stroke] }, { materials: fur }]) expect(() => parseGeneration(answer(extra, 3))).toThrow();
    for (const extra of [{ sides: [view, view] }, { sides: [{ ...view, turn: [0, 85] }] }, { sides: [{ ...view, side: 'front' }] }, { sides: [{ ...view, turn: undefined }] }, { strokes: Array(201).fill(stroke) }, { strokes: [{ ...stroke, path: [1, 2, 3] }] }, { strokes: [{ ...stroke, width: 0 }] }, { strokes: [{ ...stroke, path: Array(82).fill(0) }] }, { materials: [{ ...fur[0], grain: { kind: 'lava', size: 1 } }] }]) expect(() => parseGeneration(answer(extra))).toThrow();
  });
  it('has a run of points only for a strap', () => {
    const band = { id: 'a', name: 'A', shape: { type: 'band', path: [0, 0, 0, 1, 0, 0, 1, 0, 1], width: 0.02, thickness: 0.003 } }, seen = { side: 'front', picture: 'views', at: [10, 10, 20, 10, 30, 12] };
    expect(parseGeneration(answer({ pieces: [{ ...band, seen }] })).pieces[0].seen).toEqual(seen);
    for (const piece of [{ ...box, seen }, { ...band, seen: { ...seen, at: [10, 10] } }, { ...band, seen: { ...seen, at: [10, 10, 20] } }]) expect(() => parseGeneration(answer({ pieces: [piece] }))).toThrow();
  });
});
