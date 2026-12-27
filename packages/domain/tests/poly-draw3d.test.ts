import { describe, expect, it } from 'vitest';
import { DrawTarget, drawTo, splitEdges, splitPoints } from '../src/poly-draw3d';
import { PolyMesh, element, faceNormal, isClosed, validPolyMesh } from '../src/polymesh3d';
import type { Vec3 } from '../src/scene3d';

/** SC-0191: lines drawn point by point. The up of the world looks at the eye. */
const EMPTY: PolyMesh = { points: [], faces: [], edges: [] }, UP: Vec3 = [0, 1, 0];
function draw(targets: (Vec3 | DrawTarget)[], faces: boolean, mesh = EMPTY, from: number | null = null) {
  const trail = from === null ? [] : [from];
  let closed = false;
  for (const target of targets) {
    const step = drawTo(mesh, trail.at(-1) ?? null, trail.at(-2) ?? null, Array.isArray(target) ? { at: target } : target, faces, UP);
    mesh = step.mesh; closed = step.closed;
    if (step.last === null) trail.length = 0; else trail.push(step.last);
    expect(validPolyMesh(mesh)).toBe(true);
  }
  return { mesh, last: trail.at(-1) ?? null, closed };
}
const area = (mesh: PolyMesh, face: number) => { let sum = 0; const f = mesh.faces[face]; f.forEach((a, i) => { const p = mesh.points[a], q = mesh.points[f[(i + 1) % f.length]]; sum += p[2] * q[0] - q[2] * p[0]; }); return sum / 2; };
const cube: PolyMesh = { points: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [0, 4, 7, 3], [1, 2, 6, 5]], edges: [] };
const strip: PolyMesh = { points: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 0, 1], [1, 0, 1], [2, 0, 1]], faces: [[0, 3, 4, 1], [1, 4, 5, 2]], edges: [] };

describe('a line drawn in space', () => {
  it('is loose edges between its points, and ends when its last point is pressed again', () => {
    const { mesh, last } = draw([[0, 0, 0], [1, 0, 0], [1, 2, 1], { point: 2 }], false);
    expect(mesh).toEqual({ points: [[0, 0, 0], [1, 0, 0], [1, 2, 1]], faces: [], edges: [[0, 1], [1, 2]] });
    expect(last).toBeNull();
  });
  it('closes on its first point into one face that looks at the eye, whichever way it was drawn', () => {
    const loop: Vec3[] = [[0, 0, 0], [3, 0, 0], [3, 0, 3], [1, 0, 1], [0, 0, 3]];
    for (const points of [loop, [loop[0], ...loop.slice(1).reverse()]]) {
      const { mesh, last, closed } = draw([...points, { point: 0 }], false);
      expect([mesh.faces.length, mesh.edges.length, last, closed]).toEqual([1, 0, null, true]);
      expect(faceNormal(mesh, 0)[1]).toBeCloseTo(1, 9);
      // The square of side 3 without the triangle of base 3 and height 2 that the corner leaves out.
      expect(area(mesh, 0)).toBeCloseTo(6, 9);
    }
  });
  it('is a face from its third point on, which each new point makes larger', () => {
    const steps = [2, 3, 4, 5].map((count) => draw(([[0, 0, 0], [0, 0, 2], [2, 0, 2], [3, 0, 1], [2, 0, 0]] as Vec3[]).slice(0, count), true).mesh);
    expect(steps.map((mesh) => [mesh.faces.length, mesh.edges.length])).toEqual([[0, 1], [1, 0], [1, 0], [1, 0]]);
    expect(steps.slice(1).map((mesh) => +area(mesh, 0).toFixed(9))).toEqual([2, 4, 5]);
    expect(draw([[0, 0, 0], [0, 0, 2], [2, 0, 2], [2, 0, 0], { point: 0 }], true)).toMatchObject({ last: null, closed: true });
  });
  it('waits for a point out of the line before it makes a face', () => {
    const { mesh } = draw([[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 0, 1]], true);
    expect(draw([[0, 0, 0], [1, 0, 0], [2, 0, 0]], true).mesh.faces).toHaveLength(0);
    expect([mesh.faces.length, mesh.faces[0].length]).toEqual([1, 4]);
  });
  it('adds a corner to a polygon from one of its points, across its nearest open side', () => {
    const { mesh } = draw([[1, 0, -1]], true, { points: [[0, 0, 0], [0, 0, 2], [2, 0, 2], [2, 0, 0]], faces: [[0, 1, 2, 3]], edges: [] }, 0);
    expect(mesh.faces).toEqual([[4, 0, 1, 2, 3]]);
    expect(area(mesh, 0)).toBeCloseTo(5, 9);
  });
  it('divides a face between two of its points, and an edge where it is pressed', () => {
    const { mesh } = draw([{ edge: [0, 1], at: [0.25, 0, 0] }, { edge: [2, 3], at: [0.25, 1, 0] }], false, cube);
    expect([mesh.points.length, mesh.faces.length, isClosed(mesh)]).toEqual([10, 7, true]);
    expect(mesh.points.slice(8)).toEqual([[0.25, 0, 0], [0.25, 1, 0]]);
  });
  it('closes half a hole of a mesh with a face that looks out as its neighbours', () => {
    const half = draw([{ point: 1 }, { point: 6 }], true, { ...cube, faces: cube.faces.slice(0, 5) }).mesh;
    expect(half.faces).toHaveLength(6);
    expect(faceNormal(half, 5)).toEqual([1, 0, 0]);
  });
});

describe('parting', () => {
  it('breaks a line in two at a point, and a corner of a cube in three', () => {
    const line: PolyMesh = { points: [[0, 0, 0], [1, 0, 0], [2, 0, 0]], faces: [], edges: [[0, 1], [1, 2]] }, parted = splitPoints(line, [1]);
    expect([parted.mesh.points.length, element(parted.mesh, [0]).length]).toEqual([4, 2]);
    expect(splitPoints(cube, [0]).mesh.points).toHaveLength(10);
    expect(() => splitPoints(line, [0])).toThrow(/nothing to part/);
  });
  it('parts a mesh along edges, into two pieces or by its open border', () => {
    const parted = splitEdges(strip, [[1, 4]]);
    expect([parted.mesh.points.length, element(parted.mesh, [0]).length]).toEqual([8, 4]);
    const lid = splitEdges(cube, [[4, 5], [5, 6], [6, 7], [7, 4]]);
    expect([lid.mesh.points.length, lid.mesh.faces.length, validPolyMesh(lid.mesh)]).toEqual([12, 6, true]);
    expect(() => splitEdges(cube, [[0, 1]])).toThrow(/do not part/);
  });
});
