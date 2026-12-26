import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PolyMesh, allEdges, borders, connect, deleteEdges, deleteFaces, deletePoints, dissolveEdge, dissolveFaces, dissolvePoint, divideEdges, drawn, element, extrudeEdges, extrudeFaces, extrudePoints, faceNormal, faceOutwards, fill, flip, fromTriangles, inset, isClosed, merge, mergeNear, movePoints, separate, subdivideFaces, triangulate, validPolyMesh, volume } from '../src/polymesh3d';
import type { Vec3 } from '../src/scene3d';

/**
 * SC-0188: polygon meshes. The oracles are Euler's formula, volumes and areas of geometry, and
 * triangles of Three.js, measured here and never by what the module says about itself.
 */
const cube = (): PolyMesh => ({ points: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], edges: [] });
const TOP = 1;
const sheet = (): PolyMesh => ({ points: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], faces: [[0, 1, 2, 3]], edges: [] });
const none: PolyMesh = { points: [], faces: [], edges: [] };
/** Volume and closedness from the triangles that would be drawn, matched by place only. */
function solid(mesh: PolyMesh) {
  const { positions: p, indices: t } = drawn(mesh), at = (i: number) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], name = (i: number) => at(i).map((v) => Math.round(v * 1e4)).join(), sides = new Map<string, number>();
  let sum = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [at(t[i]), at(t[i + 1]), at(t[i + 2])];
    sum += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    for (const [q, r] of [[0, 1], [1, 2], [2, 0]]) { const key = `${name(t[i + q])}>${name(t[i + r])}`; sides.set(key, (sides.get(key) ?? 0) + 1); }
  }
  return { volume: sum, closed: [...sides].every(([key, n]) => n === sides.get(key.split('>').reverse().join('>'))) };
}
const euler = (mesh: PolyMesh) => mesh.points.length - allEdges(mesh).length + mesh.faces.length;
const from = (geometry: THREE.BufferGeometry) => fromTriangles(geometry.getAttribute('position').array, geometry.index!.array);
const whole = (mesh: PolyMesh) => { expect(validPolyMesh(mesh)).toBe(true); expect(isClosed(mesh)).toBe(true); expect(solid(mesh).closed).toBe(true); };

describe('polygons from triangles', () => {
  it('finds the six faces of a box, and the grid of a divided one', () => {
    const box = from(new THREE.BoxGeometry(1, 2, 3));
    expect([box.points.length, box.faces.length, box.faces.every((face) => face.length === 4)]).toEqual([8, 6, true]);
    const grid = from(new THREE.BoxGeometry(1, 1, 1, 3, 2, 1));
    expect([grid.faces.length, grid.faces.every((face) => face.length === 4)]).toEqual([2 * (3 * 2 + 3 * 1 + 2 * 1), true]);
    for (const mesh of [box, grid]) { whole(mesh); expect(euler(mesh)).toBe(2); }
    expect(solid(box).volume).toBeCloseTo(6, 5);
  });
  it('gives a cylinder two round caps and as many sides as segments', () => {
    const mesh = from(new THREE.CylinderGeometry(1, 1, 2, 12));
    expect(mesh.faces.filter((face) => face.length === 4)).toHaveLength(12);
    // Three.js puts a point in the middle of each cap; the cap is one face without it, as in Blender.
    expect(mesh.faces.filter((face) => face.length === 12)).toHaveLength(2);
    expect([mesh.faces.length, mesh.points.length]).toEqual([14, 24]);
    whole(mesh);
    expect(solid(mesh).volume).toBeCloseTo(2 * 6 * Math.sin(Math.PI / 6), 4);
  });
  it('keeps the point of a pyramid and of a cone, which is not in the plane of the fan', () => {
    const cone = from(new THREE.ConeGeometry(1, 2, 12));
    expect([cone.faces.length, cone.points.length]).toEqual([13, 13]);
    whole(cone);
  });
  it('keeps a ball closed with its volume, and a flat face with a hole in triangles', () => {
    const ball = from(new THREE.SphereGeometry(1, 24, 16)), reference = new THREE.SphereGeometry(1, 24, 16).toNonIndexed().getAttribute('position');
    let expected = 0;
    for (let i = 0; i < reference.count; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(reference, i + k)); expected += a.dot(b.cross(c)) / 6; }
    whole(ball);
    expect(solid(ball).volume).toBeCloseTo(expected, 4);
    const shape = new THREE.Shape([[0, 0], [4, 0], [4, 4], [0, 4]].map(([x, y]) => new THREE.Vector2(x, y)));
    shape.holes = [new THREE.Path([[1, 1], [1, 3], [3, 3], [3, 1]].map(([x, y]) => new THREE.Vector2(x, y)))];
    const flat = from(new THREE.ShapeGeometry(shape));
    expect(flat.faces.every((face) => face.length === 3)).toBe(true);
    expect(borders(flat).map((loop) => loop.length).sort()).toEqual([4, 4]);
  });
  it('gives nothing for nothing', () => { expect(fromTriangles([], [])).toEqual(none); });
});

describe('drawing polygons', () => {
  it('cuts a concave face into triangles of its area that use the points of straight sides', () => {
    const points: Vec3[] = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0], [0, 1, 0]], mesh = { points, faces: [[0, 1, 2, 3, 4, 5, 6, 7]], edges: [] } as PolyMesh, cut = triangulate(mesh, 0);
    expect(cut).toHaveLength(6);
    const area = (t: number[]) => { const [a, b, c] = t.map((i) => points[i]); return ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2; };
    expect(cut.every((t) => area(t) > 0)).toBe(true);
    expect(cut.reduce((sum, t) => sum + area(t), 0)).toBeCloseTo(3, 9);
    const sides = new Set(cut.flatMap((t) => t.map((a, i) => `${a}>${t[(i + 1) % 3]}`)));
    for (let i = 0; i < 8; i++) expect(sides.has(`${i}>${(i + 1) % 8}`)).toBe(true);
  });
  it('draws a cube with flat faces and a gentle bend smooth, and names the face of each triangle', () => {
    const { normals, faceOf, lines } = drawn(cube());
    for (let i = 0; i < normals.length; i += 3) expect([...normals.slice(i, i + 3)].map(Math.abs).sort()).toEqual([0, 0, 1]);
    expect([...faceOf]).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(lines.length).toBe(12 * 6);
    const bend: PolyMesh = { points: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [2, 0, 0.1], [2, 1, 0.1]], faces: [[0, 1, 2, 3], [1, 4, 5, 2]], edges: [] }, n = drawn(bend).normals;
    expect([...n.slice(3, 6)]).toEqual([...n.slice(12, 15)]);
  });
});

describe('sewing, connecting and filling', () => {
  it('sews two points into one at the centre, the first or the last', () => {
    const mesh: PolyMesh = { points: [[0, 0, 0], [2, 0, 0]], faces: [], edges: [] };
    expect(merge(mesh, [0, 1], 'centre').mesh.points).toEqual([[1, 0, 0]]);
    expect(merge(mesh, [0, 1], 'first').mesh.points).toEqual([[0, 0, 0]]);
    expect(merge(mesh, [0, 1], 'last').mesh.points).toEqual([[2, 0, 0]]);
    expect(() => merge(mesh, [1], 'last')).toThrow('Choose two points');
  });
  it('sewing two corners of a cube leaves it closed, with triangles beside', () => {
    const { mesh } = merge(cube(), [4, 5], 'centre');
    whole(mesh);
    expect([mesh.points.length, euler(mesh), mesh.faces.filter((face) => face.length === 3).length]).toEqual([7, 2, 2]);
  });
  it('sews two sheets that meet, by distance, into one', () => {
    const a = sheet(), b = sheet(), two: PolyMesh = { points: [...a.points, ...b.points.map(([x, y, z]): Vec3 => [x + 1.001, y, z])], faces: [[0, 1, 2, 3], [4, 5, 6, 7]], edges: [] };
    const { mesh } = mergeNear(two, two.points.map((_, i) => i), 0.01);
    expect([mesh.points.length, allEdges(mesh).length, borders(mesh).length]).toEqual([6, 7, 1]);
    expect(element(mesh, [0])).toHaveLength(6);
    expect(element(two, [0])).toEqual([0, 1, 2, 3]);
  });
  it('cuts a face between two corners, joins loose points with an edge and refuses a second one', () => {
    const { mesh } = connect(cube(), 4, 6);
    expect(mesh.faces).toHaveLength(7);
    whole(mesh);
    expect(solid(mesh).volume).toBeCloseTo(1, 6);
    expect(connect({ points: [[0, 0, 0], [1, 0, 0]], faces: [], edges: [] }, 0, 1).mesh.edges).toEqual([[0, 1]]);
    expect(() => connect(cube(), 4, 5)).toThrow('connected already');
  });
  it('builds a face point by point, as Blender does with E and F', () => {
    let mesh: PolyMesh = { points: [[0, 0, 0]], faces: [], edges: [] }, last = [0];
    for (const by of [[1, 0, 0], [0, 1, 0], [-1, 0, 0]] as Vec3[]) { const next = extrudePoints(mesh, last, by); mesh = next.mesh; last = next.points; }
    expect(mesh.edges).toEqual([[0, 1], [1, 2], [2, 3]]);
    const closed = fill(mesh, [0, 3]).mesh, face = fill(closed, [0, 1, 2, 3]).mesh;
    expect(closed.edges).toHaveLength(4);
    expect([face.faces.length, face.edges.length]).toEqual([1, 0]);
    expect(Math.abs(faceNormal(face, 0)[2])).toBeCloseTo(1, 9);
  });
  it('makes a face of points chosen in any order, and more than three keep one face', () => {
    const points: Vec3[] = [[0, 0, 0], [2, 2, 0], [2, 0, 0], [0, 2, 0], [1, 3, 0]], { mesh } = fill({ points, faces: [], edges: [] }, [0, 1, 2, 3, 4]);
    const loop = mesh.faces[0].map((i) => points[i]);
    expect(Math.abs(loop.reduce((sum, p, i) => sum + p[0] * loop[(i + 1) % 5][1] - p[1] * loop[(i + 1) % 5][0], 0)) / 2).toBeCloseTo(5, 9);
    expect(() => fill({ points: [[0, 0, 0], [1, 1, 1], [2, 2, 2]], faces: [], edges: [] }, [0, 1, 2])).toThrow('one line');
  });
  it('caps the hole a deleted face leaves, looking outwards, and refuses what is full', () => {
    const open = deleteFaces(cube(), [TOP]);
    expect(borders(open)).toHaveLength(1);
    const { mesh } = fill(open, borders(open)[0]);
    whole(mesh);
    expect(solid(mesh).volume).toBeCloseTo(1, 6);
    expect(() => fill(cube(), [4, 5, 6, 7])).toThrow('a face between these points already');
    expect(() => fill(cube(), [4, 5, 6])).toThrow('on both sides');
  });
});

describe('extruding and insetting', () => {
  it('pulls a face of a cube out into a box of the added volume', () => {
    const { mesh, faces, points } = extrudeFaces(cube(), [TOP], [0, 0, 2]);
    whole(mesh);
    expect([mesh.points.length, mesh.faces.length, euler(mesh), points.length]).toEqual([12, 10, 2, 4]);
    expect(faceNormal(mesh, faces[0])).toEqual([0, 0, 1]);
    expect(solid(mesh).volume).toBeCloseTo(3, 6);
  });
  it('pulls two faces side by side as one, with no wall between them', () => {
    const { mesh } = extrudeFaces(cube(), [TOP, 3], [0.5, 0, 0.5]);
    whole(mesh);
    expect([mesh.faces.length, euler(mesh)]).toEqual([6 + 6, 2]);
  });
  it('makes a closed solid of a sheet, and only moves a whole element', () => {
    const { mesh } = extrudeFaces(sheet(), [0], [0, 0, 1]);
    whole(mesh);
    expect(solid(mesh).volume).toBeCloseTo(1, 6);
    const all = extrudeFaces(cube(), [0, 1, 2, 3, 4, 5], [1, 0, 0]).mesh;
    expect([all.points.length, all.faces.length]).toEqual([8, 6]);
    expect(all.points[0]).toEqual([1, 0, 0]);
  });
  it('pulls edges out as faces that look the same way as the one beside them', () => {
    const { mesh } = extrudeEdges(sheet(), [[1, 2]], [1, 0, 0]);
    expect(mesh.faces).toHaveLength(2);
    expect(faceNormal(mesh, 1)).toEqual(faceNormal(mesh, 0));
    const wall = extrudeEdges({ points: [[0, 0, 0], [1, 0, 0], [2, 0, 0]], faces: [], edges: [[0, 1], [1, 2]] }, [[0, 1], [1, 2]], [0, 0, 1]).mesh;
    expect([wall.points.length, wall.faces.length, wall.edges.length]).toEqual([6, 2, 0]);
  });
  it('insets a square by the distance on every side and refuses to go past the middle', () => {
    const { mesh, faces } = inset(cube(), [TOP], 0.25), loop = mesh.faces[faces[0]].map((i) => mesh.points[i]);
    whole(mesh);
    expect(loop.map((p) => p.map((v) => +v.toFixed(9)))).toEqual([[0.25, 0.25, 1], [0.75, 0.25, 1], [0.75, 0.75, 1], [0.25, 0.75, 1]]);
    expect(solid(mesh).volume).toBeCloseTo(1, 6);
    expect(() => inset(cube(), [TOP], 0.5)).toThrow('too large');
  });
});

describe('dividing', () => {
  it('puts points along an edge in both faces beside it', () => {
    const { mesh, points } = divideEdges(cube(), [[6, 5]], 3);
    whole(mesh);
    expect(points.map((i) => mesh.points[i][1])).toEqual([0.25, 0.5, 0.75]);
    expect([euler(mesh), solid(mesh).volume.toFixed(5)]).toEqual([2, '1.00000']);
  });
  it('divides one face of a cube in four without opening a crack', () => {
    const { mesh, faces } = subdivideFaces(cube(), [TOP]);
    whole(mesh);
    expect([faces.length, mesh.faces.length, euler(mesh)]).toEqual([4, 9, 2]);
    expect(faces.every((at) => faceNormal(mesh, at)[2] === 1)).toBe(true);
    const all = subdivideFaces(cube(), [0, 1, 2, 3, 4, 5]).mesh;
    whole(all);
    expect([all.points.length, all.faces.length]).toEqual([26, 24]);
  });
  it('divides loose lines', () => { expect(divideEdges({ points: [[0, 0, 0], [3, 0, 0]], faces: [], edges: [[0, 1]] }, [[1, 0]], 2).mesh.edges).toEqual([[0, 2], [2, 3], [3, 1]]); });
});

describe('taking away and apart', () => {
  it('deletes points, edges and faces with what depends on them', () => {
    expect([deletePoints(cube(), [6]).points.length, deletePoints(cube(), [6]).faces.length]).toEqual([7, 3]);
    expect([deleteEdges(cube(), [[5, 6]]).points.length, deleteEdges(cube(), [[5, 6]]).faces.length]).toEqual([8, 4]);
    expect(deleteFaces(sheet(), [0])).toEqual(none);
    expect(deletePoints({ points: [[0, 0, 0], [1, 0, 0]], faces: [], edges: [] }, [0]).points).toEqual([[1, 0, 0]]);
  });
  it('dissolves what a division added, giving the cube back', () => {
    const cut = subdivideFaces(cube(), [TOP]), one = dissolveFaces(cut.mesh, cut.faces);
    whole(one.mesh);
    expect([one.mesh.faces.length, one.mesh.points.length]).toEqual([6, 12]);
    let mesh = one.mesh;
    for (let i = mesh.points.length - 1; i >= 0; i--) if (mesh.points[i].includes(0.5)) mesh = dissolvePoint(mesh, i).mesh;
    whole(mesh);
    expect([mesh.points.length, mesh.faces.length]).toEqual([8, 6]);
    const joined = connect(cube(), 4, 6).mesh;
    expect(dissolveEdge(joined, 4, 6).mesh.faces).toHaveLength(6);
  });
  it('dissolves the point in the middle of a grid, and one of a line', () => {
    const cut = subdivideFaces(cube(), [TOP]).mesh, centre = cut.points.findIndex((p) => p[0] === 0.5 && p[1] === 0.5);
    expect(dissolvePoint(cut, centre).mesh.faces).toHaveLength(6);
    expect(dissolvePoint({ points: [[0, 0, 0], [1, 1, 0], [2, 0, 0]], faces: [], edges: [[0, 1], [1, 2]] }, 1).mesh).toEqual({ points: [[0, 0, 0], [2, 0, 0]], faces: [], edges: [[0, 1]] });
    expect(() => dissolveFaces(cube(), [0, 1, 2, 3, 4, 5])).toThrow('cannot become one');
  });
  it('separates faces as a mesh of their own', () => {
    const { rest, taken } = separate(cube(), [TOP]);
    expect([rest.faces.length, rest.points.length, taken.faces.length, taken.points.length]).toEqual([5, 8, 1, 4]);
    expect(() => separate(cube(), [0, 1, 2, 3, 4, 5])).toThrow('not all');
  });
  it('turns faces round and makes a muddled cube look outwards again', () => {
    expect(solid(flip(cube())).volume).toBeCloseTo(-1, 6);
    const muddled = flip(cube(), [0, 3, 4]);
    expect(isClosed(muddled)).toBe(false);
    whole(faceOutwards(muddled));
    expect(solid(faceOutwards(muddled)).volume).toBeCloseTo(1, 6);
    expect(volume(faceOutwards(flip(cube())))).toBeCloseTo(1, 9);
  });
  it('moves the chosen points only', () => { expect(movePoints(sheet(), [2], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 5, 1]).points).toEqual([[0, 0, 0], [1, 0, 0], [1, 1, 5], [0, 1, 0]]); });
});

describe('long work', () => {
  it('stays valid and closed through two hundred random steps, without changing what it was given', () => {
    let seed = 7;
    const random = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    let mesh = cube();
    for (let step = 0; step < 200; step++) {
      const face = random(mesh.faces.length), before = JSON.stringify(mesh), n = faceNormal(mesh, face), steps: (() => PolyMesh)[] = [
        () => extrudeFaces(mesh, [face], [n[0] * 0.1, n[1] * 0.1, n[2] * 0.1]).mesh, () => inset(mesh, [face], 0.01).mesh, () => subdivideFaces(mesh, [face]).mesh,
        () => { const f = mesh.faces[face]; return divideEdges(mesh, [[f[0], f[1]]]).mesh; }, () => { const f = mesh.faces[face]; return connect(mesh, f[0], f[2]).mesh; },
      ];
      let next = mesh;
      try { next = steps[random(steps.length)](); } catch (error) { expect(String(error)).toMatch(/too large|connected already/); }
      expect(JSON.stringify(mesh)).toBe(before);
      mesh = next;
      expect(validPolyMesh(mesh) && isClosed(mesh)).toBe(true);
    }
    expect(euler(mesh)).toBe(2);
    expect(solid(mesh).closed).toBe(true);
  });
});
