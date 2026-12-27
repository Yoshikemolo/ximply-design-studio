import { describe, expect, it } from 'vitest';
import { type PolyMesh, borders, fromTriangles, isClosed, validPolyMesh, volume } from '../src/polymesh3d';
import { type RemeshOptions, facesAfter, remesh } from '../src/remesh3d';
import type { Vec3 } from '../src/scene3d';
import { Surface, trianglesOf } from '../src/tri-mesh3d';

/** SC-0192: remesh, retopology, subdivision and simplification, against shapes whose measures are known. */
const cube = (at = 0): PolyMesh => ({ points: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [(i & 1) - 0.5 + at, ((i >> 1) & 1) - 0.5, (i >> 2) - 0.5] as Vec3), faces: [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]], edges: [] });
/** A grid of quads on a ring of radius 1 and 0.4. */
function ring(m = 36, n = 16): PolyMesh {
  const points: Vec3[] = [], faces: number[][] = [], at = (i: number, j: number) => (i % m) * n + (j % n);
  for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) { const a = (2 * Math.PI * i) / m, b = (2 * Math.PI * j) / n, r = 1 + 0.4 * Math.cos(b); points.push([r * Math.cos(a), 0.4 * Math.sin(b), -r * Math.sin(a)]); faces.push([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]); }
  return { points, faces, edges: [] };
}
const sheet: PolyMesh = { points: [[0, 0, 0], [2, 0, 0], [2, 1, 0], [0, 1, 0]], faces: [[0, 1, 2, 3]], edges: [] };
const both = (a: PolyMesh, b: PolyMesh): PolyMesh => ({ points: [...a.points, ...b.points], faces: [...a.faces, ...b.faces.map((face) => face.map((p) => p + a.points.length))], edges: [] });
const quads = (mesh: PolyMesh) => mesh.faces.every((face) => face.length === 4);
const has = (mesh: PolyMesh, point: Vec3) => mesh.points.some((p) => Math.hypot(p[0] - point[0], p[1] - point[1], p[2] - point[2]) < 1e-3);
const furthest = (mesh: PolyMesh, from: PolyMesh) => { const surface = new Surface(from.points, trianglesOf(from)); return Math.max(...mesh.points.map((p) => { const q = surface.nearest(p).place; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); })); };
const simplify = (more: object) => ({ how: 'simplify', by: 'collapse', ratio: 0.5, symmetry: null, triangulate: false, ...more }) as RemeshOptions;
const divided = (more: object = {}) => ({ how: 'subdivide', levels: 1, smooth: true, angle: null, corners: false, limit: false, ...more }) as RemeshOptions;

describe('remesh by voxels', () => {
  it('gives even quads that keep the corners and the volume of a cube', () => {
    const mesh = remesh(cube(), { how: 'voxel', size: 0.1 });
    expect([quads(mesh), isClosed(mesh), validPolyMesh(mesh)]).toEqual([true, true, true]);
    expect(volume(mesh)).toBeCloseTo(1, 3);
    for (const corner of cube().points) expect(has(mesh, corner)).toBe(true);
  });
  it('makes one piece of two that overlap, and keeps the hole of a ring', () => {
    const joined = remesh(both(cube(), cube(0.5)), { how: 'voxel', size: 0.08 });
    expect(isClosed(joined)).toBe(true);
    expect(volume(joined)).toBeCloseTo(1.5, 2);
    const round = remesh(ring(), { how: 'voxel', size: 0.08 }), edges = round.faces.length * 2;
    expect([isClosed(round), round.points.length - edges + round.faces.length]).toEqual([true, 0]);
    expect(Math.abs(volume(round) - volume(ring()))).toBeLessThan(0.02);
  });
  it('closes cubes that touch by an edge or by a point without edges of four faces', () => {
    for (const gap of [0.98, 1, 1.02]) for (const lift of [0, 1]) {
      const other = { ...cube(), points: cube().points.map((p): Vec3 => [p[0] + gap, p[1] + gap, p[2] + lift * gap]) };
      expect(isClosed(remesh(both(cube(), other), { how: 'voxel', size: 0.13 }))).toBe(true);
    }
  });
  it('says why when a piece is open or the size does not serve', () => {
    expect(() => remesh(sheet, { how: 'voxel', size: 0.1 })).toThrow('gaps');
    expect(() => remesh(cube(), { how: 'voxel', size: 0 })).toThrow('more than zero');
    expect(() => remesh(cube(), { how: 'voxel', size: 0.001 })).toThrow('too many faces');
  });
});

describe('automatic retopology', () => {
  it('gives only quads near the number asked for, on the surface, with the sharp edges of a cube', () => {
    const mesh = remesh(cube(), { how: 'retopology', faces: 600, angle: 30 });
    expect([quads(mesh), isClosed(mesh), validPolyMesh(mesh)]).toEqual([true, true, true]);
    expect(volume(mesh)).toBeCloseTo(1, 4);
    expect(mesh.faces.length).toBeGreaterThan(400);
    expect(mesh.faces.length).toBeLessThan(800);
    for (const corner of cube().points) expect(has(mesh, corner)).toBe(true);
    // The quads run along the edges: hardly any point is not between four of them.
    const count = new Map<number, number>(); mesh.faces.flat().forEach((p) => count.set(p, (count.get(p) ?? 0) + 1));
    expect([...count.values()].filter((n) => n !== 4).length).toBeLessThan(30);
  });
  it('keeps the hole of a ring and the border of an open sheet', () => {
    const round = remesh(ring(), { how: 'retopology', faces: 800, angle: 60 });
    expect([quads(round), isClosed(round), round.points.length - round.faces.length]).toEqual([true, true, 0]);
    expect(furthest(round, ring())).toBeLessThan(1e-6);
    const flat = remesh(sheet, { how: 'retopology', faces: 200, angle: 30 });
    expect([quads(flat), borders(flat).length]).toEqual([true, 1]);
    for (const corner of sheet.points) expect(has(flat, corner)).toBe(true);
  });
});

describe('subdivision surface', () => {
  it('places the points of a cube where Catmull and Clark say', () => {
    const mesh = remesh(cube(), divided());
    expect([mesh.points.length, mesh.faces.length, quads(mesh), isClosed(mesh)]).toEqual([26, 24, true, true]);
    // A corner: the mean of its faces and twice that of its edges, over three; an edge: its ends and the two faces.
    expect(mesh.points[7].map((v) => +v.toFixed(6))).toEqual([0.277778, 0.277778, 0.277778]);
    expect(has(mesh, [0.375, 0.375, 0])).toBe(true);
    expect(has(mesh, [0.5, 0, 0])).toBe(true);
  });
  it('puts points on the limit, where dividing more hardly moves them', () => {
    const near = remesh(cube(), divided({ limit: true })), far = remesh(cube(), divided({ levels: 5 }));
    near.points.slice(0, 26).forEach((p, i) => p.forEach((v, k) => expect(Math.abs(v - far.points[i][k])).toBeLessThan(2e-3)));
  });
  it('divides without rounding, keeps creases, and keeps or rounds the corners of a border', () => {
    for (const more of [{ smooth: false }, { angle: 30 }]) expect(volume(remesh(cube(), divided({ levels: 2, ...more })))).toBeCloseTo(1, 9);
    expect(has(remesh(sheet, divided({ corners: true })), [0, 0, 0])).toBe(true);
    // Rounded, a corner is three quarters of itself and an eighth of each neighbour.
    expect(remesh(sheet, divided()).points[0]).toEqual([0.25, 0.125, 0]);
  });
  it('tells how many faces there will be, and stops before too many', () => {
    expect(facesAfter(cube(), 3)).toBe(remesh(cube(), divided({ levels: 3 })).faces.length);
    expect(() => remesh(ring(200, 60), divided({ levels: 4 }))).toThrow('too many faces');
  });
});

describe('simplify', () => {
  const count = (mesh: PolyMesh) => trianglesOf(mesh).length;
  it('collapses to the share asked for and stays near the shape', () => {
    const mesh = remesh(ring(), simplify({ ratio: 0.4, triangulate: true }));
    expect([isClosed(mesh), mesh.faces.every((face) => face.length === 3)]).toEqual([true, true]);
    expect(Math.abs(count(mesh) - count(ring()) * 0.4)).toBeLessThanOrEqual(2);
    expect(furthest(mesh, ring())).toBeLessThan(0.03);
    expect(remesh(ring(), simplify({ ratio: 0.4 })).faces.some((face) => face.length === 4)).toBe(true);
  });
  it('takes nothing from the shape of a divided cube, nor from the border of a sheet', () => {
    const mesh = remesh(remesh(cube(), divided({ levels: 3, smooth: false })), simplify({ ratio: 0.05 }));
    expect(volume(mesh)).toBeCloseTo(1, 6);
    const flat = remesh(remesh(sheet, divided({ levels: 3, smooth: false })), simplify({ ratio: 0.1 }));
    for (const corner of sheet.points) expect(has(flat, corner)).toBe(true);
  });
  it('simplifies both halves alike, and refuses halves that are not the same', () => {
    for (const symmetry of ['x', 'y', 'z']) {
      const mesh = remesh(ring(), simplify({ ratio: 0.3, symmetry, triangulate: true })), axis = 'xyz'.indexOf(symmetry);
      expect(isClosed(mesh)).toBe(true);
      for (const p of mesh.points) expect(has(mesh, p.map((v, k) => (k === axis ? -v : v)) as Vec3)).toBe(true);
    }
    const uneven = { ...ring(), points: ring().points.map((p): Vec3 => (p[0] > 1 ? [p[0] + 0.3, p[1], p[2]] : p)) };
    expect(() => remesh(uneven, simplify({ symmetry: 'x' }))).toThrow('not the same');
  });
  it('takes back the levels of a subdivision, two iterations for each', () => {
    const twice = remesh(cube(), divided({ levels: 2, smooth: false })), once = remesh(twice, { how: 'simplify', by: 'unsubdivide', iterations: 2 }), none = remesh(twice, { how: 'simplify', by: 'unsubdivide', iterations: 4 });
    expect([once.faces.length, none.faces.length]).toEqual([24, 6]);
    expect(volume(none)).toBeCloseTo(1, 9);
    const half = remesh(ring(), { how: 'simplify', by: 'unsubdivide', iterations: 1 });
    expect([isClosed(half), quads(half), half.faces.length]).toEqual([true, true, ring().faces.length / 2]);
    expect(() => remesh(sheet, { how: 'simplify', by: 'unsubdivide', iterations: 2 })).toThrow('no subdivision');
  });
  it('joins the faces of one plane, and every point between two faces when asked', () => {
    const planar = (angle: number, all = false): RemeshOptions => ({ how: 'simplify', by: 'planar', angle, all }), fine = remesh(cube(), divided({ levels: 3, smooth: false }));
    const mesh = remesh(fine, planar(5));
    expect([mesh.faces.length, mesh.points.length, isClosed(mesh)]).toEqual([6, 8, true]);
    expect(volume(mesh)).toBeCloseTo(1, 9);
    // A strip whose far side turns by 27 degrees at one point: that point only goes with all boundaries.
    const bent: PolyMesh = { points: [[0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1.25, 0], [0, 1, 0]], faces: [[0, 1, 2, 3, 4]], edges: [] };
    expect([remesh(bent, planar(5)).points.length, remesh(bent, planar(5, true)).points.length < 5]).toEqual([5, true]);
  });
  it('keeps loose lines, and what has no faces is refused', () => {
    const lines: PolyMesh = { points: [...ring().points, [5, 0, 0], [6, 0, 0]], faces: ring().faces, edges: [[576, 577]] };
    for (const options of [simplify({}), { how: 'retopology', faces: 300, angle: 60 } as RemeshOptions, { how: 'voxel', size: 0.15 } as RemeshOptions]) { const mesh = remesh(lines, options); expect([mesh.edges.length, has(mesh, [6, 0, 0]), validPolyMesh(mesh)]).toEqual([1, true, true]); }
    expect(() => remesh({ points: [[0, 0, 0]], faces: [], edges: [] }, simplify({}))).toThrow('no faces');
  });
  it('reads triangles of any order', () => { const soup = trianglesOf(ring()); expect(isClosed(remesh(fromTriangles(ring().points.flat(), soup.reverse().flat()), simplify({ ratio: 0.2 })))).toBe(true); });
});
