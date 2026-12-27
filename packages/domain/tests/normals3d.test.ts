import { describe, expect, it, vi } from 'vitest';
import type { FitBody } from '../src/fit3d';
import { followNormals, slopeOf } from '../src/normals3d';
import type { SidePicture } from '../src/project3d';
import { parseGeneration } from '../src/scene3d-generation';
import type { Vec3 } from '../src/scene3d';
import { type SculptForm, sculptMesh, shade } from '../src/sculpt3d';

// Each case builds and measures dense bodies, which takes minutes with coverage on a shared runner; what is checked stays the same.
vi.setConfig({ testTimeout: 180_000 });

/** SC-0200: the skin takes its small forms from a picture of its normals. */
const ball = (radii: Vec3, at: Vec3 = [0, 0, 0]): SculptForm => ({ kind: 'ball', at, radii, rotation: [0, 0, 0], op: 'add', blend: 0, mirror: false }) as SculptForm;
const body = (form: SculptForm, way: FitBody['way'] = 'soft', detail = 60): FitBody => ({ ...sculptMesh({ color: '#888888', detail, paint: [], forms: [form] }), way });
const SIZE = 400;
/** The normals of a ball of 1 metre whose front stands out by `fold`, worked out from its slopes and not by the code under test. */
function layer(fold: (x: number, y: number) => number, turned = false): SidePicture {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4), mask = new Uint8Array(SIZE * SIZE), high = (x: number, y: number) => Math.sqrt(Math.max(0, 1 - x * x - y * y)) + fold(x, y), e = 1e-4;
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    const x = ((i + 0.5) / SIZE) * 2 - 1, y = 1 - ((j + 0.5) / SIZE) * 2, at = j * SIZE + i;
    data[at * 4 + 3] = 255;
    if (Math.hypot(x, y) > 0.995) continue;
    const a = (high(x + e, y) - high(x - e, y)) / (2 * e), b = (high(x, y + e) - high(x, y - e)) / (2 * e), long = Math.hypot(a, b, 1) * (turned ? -1 : 1);
    mask[at] = 1;
    data.set([(-a / long + 1) * 127.5, (-b / long + 1) * 127.5, (1 / Math.abs(long) + 1) * 127.5], at * 4);
  }
  return { side: 'front', pixels: { width: SIZE, height: SIZE, data }, box: { x: 0, y: 0, width: SIZE, height: SIZE }, mask };
}
const spot = (across: number, down: number): [number, number] => [across * 2 - 1, 1 - down * 2];
const groove = (x: number, y: number) => -0.05 * Math.exp(-((y + 0.2) ** 2) / 0.004) * Math.exp(-(x ** 2) / 0.1);
/** How far the front of a body stands out of the ball near a place. */
function out(one: FitBody, x: number, y: number): number {
  const p = one.positions;
  let near = Infinity, found = 0;
  for (let i = 0; i < p.length; i += 3) if (p[i + 2] > 0) { const far = Math.hypot(p[i] - x, p[i + 1] - y); if (far < near) { near = far; found = p[i + 2] - Math.sqrt(Math.max(0, 1 - p[i] ** 2 - p[i + 1] ** 2)); } }
  return found;
}

describe('a layer of normals', { timeout: 180_000 }, () => {
  it('says how each place faces, and nothing where there is only ground', () => {
    expect(slopeOf(0, 0, 0)).toBeNull();
    const flat = slopeOf(128, 128, 255)!, right = slopeOf(218, 128, 218)!;
    expect(Math.hypot(...flat)).toBeLessThan(0.01);
    // It faces right, so it goes away from the viewer to the right.
    expect(right[0]).toBeCloseTo(-1, 1);
    expect(right[1]).toBeCloseTo(0, 1);
  });
  it('carves on the body the fold it shows, and leaves its mass', () => {
    const one = body(ball([1, 1, 1])), side = layer(groove);
    expect(followNormals([one], [one], side, side, spot)).toBe(true);
    const deep = out(one, 0, -0.2) - (out(one, 0, 0) + out(one, 0, -0.4)) / 2;
    expect(deep).toBeLessThan(-0.03);
    expect(deep).toBeGreaterThan(-0.065);
    for (const [x, y] of [[0, 0.5], [0.5, 0.3], [-0.5, 0.3]]) expect(Math.abs(out(one, x, y))).toBeLessThan(0.02);
    // What is not seen stays.
    const p = one.positions;
    for (let i = 0; i < p.length; i += 3) if (p[i + 2] < -0.05) expect(Math.hypot(p[i], p[i + 1], p[i + 2])).toBeCloseTo(1, 1);
  });
  it('lays on only the part of it that is asked for', () => {
    const deep = [1, 0.5].map((share) => { const one = body(ball([1, 1, 1])), side = layer(groove); followNormals([one], [one], side, side, spot, () => false, share); return out(one, 0, -0.2); });
    expect(deep[1] / deep[0]).toBeCloseTo(0.5, 1);
  });
  it('is refused when it faces elsewhere than the body, and moves nothing', () => {
    const one = body(ball([1, 1, 1])), before = one.positions.slice(), side = layer(groove, true);
    expect(followNormals([one], [one], side, side, spot)).toBe(false);
    expect(one.positions).toEqual(before);
  });
  it('never pushes the skin through what lies on it, nor moves what must stay', { timeout: 180_000 }, () => {
    const swelling = (x: number, y: number) => 0.06 * Math.exp(-(x * x + y * y) / 0.01), side = layer(swelling), bare = body(ball([1, 1, 1])), under = body(ball([1, 1, 1])), kept = body(ball([1, 1, 1])), plate = body(ball([0.25, 0.25, 0.04], [0, 0, 1]), 'still', 40);
    followNormals([bare], [bare], side, side, spot);
    followNormals([under], [under, plate], side, side, spot);
    followNormals([kept], [kept], side, side, spot, (x, y) => Math.hypot(x, y) < 0.3);
    expect(out(bare, 0, 0)).toBeGreaterThan(0.025);
    expect(Math.abs(out(under, 0, 0))).toBeLessThan(0.005);
    expect(Math.abs(out(kept, 0, 0))).toBeLessThan(0.005);
  });
  it('leaves a closed skin', () => {
    const one = body(ball([1, 1, 1])), side = layer(groove), edges = new Map<string, number>();
    followNormals([one], [one], side, side, spot);
    shade(one.positions, one.indices, one.normals);
    for (let i = 0; i < one.indices.length; i += 3) for (let k = 0; k < 3; k++) { const a = one.indices[i + k], b = one.indices[i + ((k + 1) % 3)], key = a < b ? `${a} ${b}` : `${b} ${a}`; edges.set(key, (edges.get(key) ?? 0) + 1); }
    expect([...edges.values()].every((count) => count === 2)).toBe(true);
  });
  it('has its amount in the answer, from 0 to 1', () => {
    const answer = (extra: object, version = 4) => ({ format: 'xds-scene3d-generation', version, name: 'A', pieces: [{ id: 'a', name: 'A', shape: { type: 'box', size: [1, 1, 1] } }], ...extra });
    expect(parseGeneration(answer({})).relief).toBe(1);
    expect(parseGeneration(answer({ relief: 0.2 })).relief).toBe(0.2);
    for (const [extra, version] of [[{ relief: 2 }, 4], [{ relief: '1' }, 4], [{ relief: 0.5 }, 3]] as const) expect(() => parseGeneration(answer(extra, version))).toThrow();
  });
});
describe('a thin sculpted form', () => {
  it('gets a finer skin than a thick one, still closed', () => {
    const forms = [ball([1, 1, 1]), ball([0.5, 0.5, 0.04], [1.3, 0, 0])], made = sculptMesh({ color: '#888888', detail: 60, paint: [], forms }), thick = sculptMesh({ color: '#888888', detail: 60, paint: [], forms: [ball([1, 1, 1]), ball([0.5, 0.5, 0.5], [1.3, 0, 0])] }), edges = new Map<string, number>();
    const near = (one: typeof made) => { let count = 0; for (let i = 0; i < one.positions.length; i += 3) if (one.positions[i] > 1.2) count++; return count; };
    expect(near(made)).toBeGreaterThan(near(thick));
    for (let i = 0; i < made.indices.length; i += 3) for (let k = 0; k < 3; k++) { const a = made.indices[i + k], b = made.indices[i + ((k + 1) % 3)], key = a < b ? `${a} ${b}` : `${b} ${a}`; edges.set(key, (edges.get(key) ?? 0) + 1); }
    expect([...edges.values()].every((count) => count === 2)).toBe(true);
  });
});
