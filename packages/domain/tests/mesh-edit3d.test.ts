import { describe, expect, it } from 'vitest';
import { NO_CHOICE, choiceOn, choose, chooseAll, chosenPoints, convertChoice, editMesh, pulled, settled, startPull } from '../src/mesh-edit3d';
import { packPolyMesh, readPolygons, validPolygons } from '../src/polymesh-store3d';
import { PolyError, PolyMesh, deleteFaces, edgeFaces, isClosed, volume } from '../src/polymesh3d';
import { MAX_VERTICES, Mesh3D, validMesh } from '../src/scene3d';
import { packNumbers, unpackFloats, unpackIndices } from '../src/space3d';

/** SC-0188 and ADR-0045: choosing and editing a polygon mesh, and storing it. */
const cube = (): PolyMesh => ({ points: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], faces: [[3, 2, 1, 0], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]], edges: [] });
const points = (...list: number[]) => ({ ...NO_CHOICE, points: list }), faces = (...list: number[]) => ({ ...NO_CHOICE, faces: list }), edges = (...list: string[]) => ({ ...NO_CHOICE, edges: list });

describe('choosing in Edit mode', () => {
  it('keeps the order of the points and turns them over with Shift', () => {
    const mesh = cube();
    let now = choose(mesh, 'vertex', NO_CHOICE, points(5), 'set');
    now = choose(mesh, 'vertex', now, points(2), 'toggle');
    expect(now.points).toEqual([5, 2]);
    expect(choose(mesh, 'vertex', now, points(5), 'toggle').points).toEqual([2]);
    expect(choose(mesh, 'vertex', now, points(5), 'remove').points).toEqual([2]);
    expect(choose(mesh, 'vertex', now, NO_CHOICE, 'set')).toEqual(NO_CHOICE);
  });
  it('takes the whole rim with one of its edges, and no edge between two faces', () => {
    const open = deleteFaces(cube(), [1]), rim = choose(open, 'border', NO_CHOICE, edges('4,5'), 'set');
    expect([...rim.edges].sort()).toEqual(['4,5', '4,7', '5,6', '6,7']);
    expect(choose(open, 'border', NO_CHOICE, edges('0,1'), 'set').edges).toEqual([]);
    expect(choose(open, 'border', rim, edges('5,6'), 'toggle').edges).toEqual([]);
  });
  it('takes the element of a face, not the one beside it', () => {
    const one = cube(), two: PolyMesh = { points: [...one.points, ...one.points.map(([x, y, z]) => [x + 3, y, z] as [number, number, number])], faces: [...one.faces, ...one.faces.map((face) => face.map((p) => p + 8))], edges: [] };
    expect(choose(two, 'element', NO_CHOICE, faces(8), 'set').faces).toEqual([6, 7, 8, 9, 10, 11]);
  });
  it('carries a choice from one level to another', () => {
    const mesh = cube();
    expect([...convertChoice(mesh, faces(1), 'vertex').points].sort()).toEqual([4, 5, 6, 7]);
    expect(convertChoice(mesh, faces(1), 'edge').edges).toHaveLength(4);
    expect(convertChoice(mesh, points(4, 5, 6, 7), 'face').faces).toEqual([1]);
    expect(convertChoice(mesh, points(4, 5, 6), 'edge').edges.length).toBe(2);
    expect(convertChoice(mesh, faces(1), 'element').faces).toHaveLength(6);
    expect(chooseAll(mesh, 'edge').edges).toHaveLength(12);
    expect(chooseAll(mesh, 'border').edges).toHaveLength(0);
  });
  it('forgets what the mesh no longer has', () => {
    expect(settled(cube(), { points: [1, 90], edges: ['0,1', '0,6'], faces: [2, 9] })).toEqual({ points: [1], edges: ['0,1'], faces: [2] });
  });
});
describe('tools of Edit mode', () => {
  it('pulls a face out along its normal, with the volume of what was added', () => {
    const mesh = cube(), pull = startPull(mesh, 'face', faces(1), 'extrude');
    expect(pull.along).toEqual([0, 0, 1]);
    const next = pulled(pull, [0, 0, 2], 0)!;
    expect([next.faces.length, isClosed(next)]).toEqual([10, true]);
    expect(volume(next)).toBeCloseTo(3);
    expect(chosenPoints(next, pull.start.choice).every((i) => next.points[i][2] === 3)).toBe(true);
    // Its first mesh is not touched: leaving it with Escape loses nothing.
    expect(volume(mesh)).toBeCloseTo(1);
  });
  it('insets by a distance, and stops where a face has no more room', () => {
    const pull = startPull(cube(), 'face', faces(1), 'inset');
    expect(pulled(pull, [0, 0, 0], 0.25)!.faces).toHaveLength(10);
    expect(pulled(pull, [0, 0, 0], 0.6)).toBeNull();
    expect(() => startPull(cube(), 'vertex', points(1), 'inset')).toThrow(PolyError);
  });
  it('draws on from a point and an edge', () => {
    const line = startPull({ points: [[0, 0, 0]], faces: [], edges: [] }, 'vertex', points(0), 'extrude'), drawn = pulled(line, [1, 0, 0], 0)!;
    expect(drawn).toEqual({ points: [[0, 0, 0], [1, 0, 0]], faces: [], edges: [[0, 1]] });
    const wall = startPull(drawn, 'edge', edges('0,1'), 'extrude');
    expect([wall.start.mesh.faces.length, wall.start.choice.edges.length]).toEqual([1, 1]);
  });
  it('closes a hole, sews two points and connects two corners', () => {
    const open = deleteFaces(cube(), [1]), closed = editMesh(open, 'border', edges('4,5', '5,6', '6,7', '4,7'), 'fill').mesh;
    expect(volume(closed)).toBeCloseTo(1);
    const sewn = editMesh(cube(), 'vertex', points(4, 5), 'merge-last');
    expect([sewn.mesh.points.length, sewn.mesh.points[sewn.choice.points[0]]]).toEqual([7, [1, 0, 1]]);
    expect(editMesh(cube(), 'vertex', points(4, 5), 'merge-first').mesh.points).toContainEqual([0, 0, 1]);
    expect(editMesh(cube(), 'vertex', points(4, 5), 'merge-centre').mesh.points).toContainEqual([0.5, 0, 1]);
    expect(editMesh(cube(), 'vertex', points(4, 6), 'connect').mesh.faces).toHaveLength(7);
    expect(() => editMesh(cube(), 'vertex', points(1, 2, 3), 'connect')).toThrow(PolyError);
  });
  it('sews nearby points everywhere when none is chosen', () => {
    const one = cube(), twice: PolyMesh = { points: [...one.points, ...one.points.map((p) => [...p] as [number, number, number])], faces: one.faces.map((face, i) => (i % 2 ? face.map((p) => p + 8) : face)), edges: [] };
    const sewn = editMesh(twice, 'vertex', NO_CHOICE, 'merge-near', 0.001).mesh;
    expect([sewn.points.length, isClosed(sewn)]).toEqual([8, true]);
  });
  it('subdivides, dissolves several edges and deletes at each level', () => {
    const fine = editMesh(cube(), 'face', faces(0, 1, 2, 3, 4, 5), 'subdivide');
    expect([fine.mesh.faces.length, fine.choice.faces.length, isClosed(fine.mesh)]).toEqual([24, 24, true]);
    expect(editMesh(cube(), 'edge', edges('4,5'), 'subdivide').mesh.points).toHaveLength(9);
    const plate: PolyMesh = { points: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [0, 1, 0], [1, 1, 0], [2, 1, 0], [3, 1, 0]], faces: [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6]], edges: [] };
    expect(editMesh(plate, 'edge', edges('1,5', '2,6'), 'dissolve').mesh.faces).toHaveLength(1);
    expect(editMesh(cube(), 'vertex', points(0), 'delete').mesh.faces).toHaveLength(3);
    expect(editMesh(cube(), 'edge', edges('0,1'), 'delete').mesh.faces).toHaveLength(4);
    expect(editMesh(cube(), 'face', faces(0), 'delete').mesh.faces).toHaveLength(5);
  });
  it('turns faces over and back outwards', () => {
    const over = editMesh(cube(), 'face', faces(0), 'flip').mesh;
    expect(isClosed(over)).toBe(false);
    expect(volume(editMesh(over, 'face', NO_CHOICE, 'outwards').mesh)).toBeCloseTo(1);
  });
});
describe('stored polygons', () => {
  it('come back as they were, with triangles that draw them', () => {
    const mesh: PolyMesh = { ...cube(), points: [...cube().points, [2, 2, 2], [3, 3, 3]], edges: [[8, 9]] }, stored = packPolyMesh('m', mesh);
    expect(validMesh(stored)).toBe(true);
    expect(readPolygons(stored.polygons!)).toEqual(mesh);
    expect([unpackIndices(stored.indices).length / 3, unpackFloats(stored.positions).length / 3]).toEqual([12, 24]);
    expect(edgeFaces(readPolygons(stored.polygons!)).size).toBe(12);
  });
  it('may be a single point with nothing to draw, but only with polygons', () => {
    const stored = packPolyMesh('m', { points: [[1, 2, 3]], faces: [], edges: [] });
    expect(validMesh(stored)).toBe(true);
    const { polygons: _polygons, ...bare } = stored;
    expect(validMesh(bare)).toBe(false);
  });
  const change = (part: object): Mesh3D => { const stored = packPolyMesh('m', cube()); return { ...stored, polygons: { ...stored.polygons!, ...part } }; };
  it.each([
    ['a point that is not there', { corners: packNumbers([3, 2, 1, 0, 4, 5, 6, 99, 0, 1, 5, 4, 2, 3, 7, 6, 1, 2, 6, 5, 3, 0, 4, 7], 'index') }],
    ['a face of two points', { sizes: packNumbers([2, 6, 4, 4, 4, 4], 'index') }],
    ['a face through one point twice', { corners: packNumbers([3, 3, 1, 0, 4, 5, 6, 7, 0, 1, 5, 4, 2, 3, 7, 6, 1, 2, 6, 5, 3, 0, 4, 7], 'index') }],
    ['corners left over', { sizes: packNumbers([4, 4], 'index') }],
    ['corners missing', { sizes: packNumbers([4, 4, 4, 4, 4, 4, 4], 'index') }],
    ['an edge from a point to itself', { edges: packNumbers([1, 1], 'index') }],
    ['half an edge', { edges: packNumbers([1], 'index') }],
    ['an edge to nowhere', { edges: packNumbers([1, 8], 'index') }],
    ['a place that is not a number', { points: packNumbers([NaN, ...Array(23).fill(0)]) }],
    ['no point', { points: '' }],
    ['a size beyond the list', { sizes: packNumbers([4294967295], 'index') }],
  ])('are refused with %s', (_name, part) => { expect(validPolygons(change(part).polygons!, MAX_VERTICES)).toBe(false); expect(validMesh(change(part))).toBe(false); });
});

describe('parts of the surface found on the mesh', () => {
  it('tells a cap whose middle is no point of the mesh from the sides around it', () => {
    const n = 8, ring = (y: number) => Array.from({ length: n }, (_, i): [number, number, number] => [Math.cos((i * Math.PI) / 4), y, -Math.sin((i * Math.PI) / 4)]);
    const mesh: PolyMesh = { points: [...ring(1), ...ring(0)], faces: [Array.from({ length: n }, (_, i) => i), ...Array.from({ length: n }, (_, i) => [i, i + n, ((i + 1) % n) + n, (i + 1) % n])] };
    const fan = Array.from({ length: n }, (_, i) => [...mesh.points[i], ...mesh.points[(i + 1) % n], 0, 1, 0]).flat();
    expect(choiceOn(mesh, 'face', fan).faces).toEqual([0]);
    expect(choiceOn(mesh, 'face', [...mesh.points[0], ...mesh.points[8], ...mesh.points[9]]).faces).toEqual([1]);
    expect(choiceOn(mesh, 'vertex', [5, 5, 5]).points).toEqual([]);
  });
});
