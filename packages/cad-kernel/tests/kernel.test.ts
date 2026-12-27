import { RIB } from '../../domain/tests/fixtures/drawn-outlines';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { getOC } from 'replicad';

// OpenCascade builds solids in seconds under coverage on a shared runner; the default five would
// fail checks for time alone, so these tests get a minute each and their assertions stay the same.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });
import opencascade from 'replicad-opencascadejs';
import * as THREE from 'three';
import type { Feature3D, Operation, SketchPlane } from '../../domain/src/part3d';
import { FLOOR_PLANE, IDENTITY_MATRIX, XY_PLANE, threadDepth } from '../../domain/src/part3d';
import { gearFeature, gearOutline } from '../../domain/src/gear3d';
import type { Mesh3D } from '../../domain/src/scene3d';
import { packNumbers, unpackFloats, unpackIndices } from '../../domain/src/space3d';
import { exactFeatures } from '../../domain/src/combine3d';
import { buildShape, storedMesh } from '../../renderer-3d/src/geometry';
import { buildPartNow, evaluateFeatures, exportStepNow, readStepNow, useOpenCascade } from '../src/kernel';
import type { BuildOptions, PartMesh } from '../src/protocol';

/**
 * The kernel against independent oracles: volumes and boxes from geometry, measured on the
 * returned triangles by the divergence theorem, never on what OpenCascade reports about itself.
 */
beforeAll(async () => { useOpenCascade(await opencascade()); }, 60_000);

/**
 * Meshing at a twentieth of a radian loses at most about (1/20)^2 / 6 of the volume of a curved
 * region, as a polygon of chords does of a circle; curved results are compared within 1e-3.
 */
const FINE: BuildOptions = { tolerance: 1e-3, angularTolerance: 0.05 };
const close = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThan(1e-3 * Math.max(1, Math.abs(expected)));
/** Volume of a closed triangle mesh: the sum of the signed tetrahedra its faces make with the origin. */
function volume(mesh: PartMesh): number {
  const p = unpackFloats(mesh.positions), t = unpackIndices(mesh.indices);
  let sum = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3];
    sum += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return sum / 6;
}
function bounds(values: Float32Array): [number[], number[]] {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < values.length; i += 3) for (let axis = 0; axis < 3; axis++) {
    low[axis] = Math.min(low[axis], values[i + axis]);
    high[axis] = Math.max(high[axis], values[i + axis]);
  }
  return [low, high];
}
const box = (mesh: PartMesh) => bounds(unpackFloats(mesh.positions));
const near = (actual: number[], expected: number[], digits = 4) => actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], digits));

let count = 0;
const id = () => `f${++count}`;
const square = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];
function extrude(points: number[], depth: number, extra: Partial<Extract<Feature3D, { type: 'extrude' }>> = {}, holes: number[][] = []): Feature3D {
  return { id: id(), name: 'Extrude', suppressed: false, type: 'extrude', plane: XY_PLANE, profile: [{ points, holes }], depth, back: 0, symmetric: false, draft: 0, operation: 'new', ...extra };
}
const cube = () => extrude(square(0, 0, 1, 1), 1);
function body(shape: Extract<Feature3D, { type: 'body' }>['shape'], operation: Operation, matrix = IDENTITY_MATRIX): Feature3D {
  return { id: id(), name: 'Body', suppressed: false, type: 'body', shape, matrix, operation };
}
const translation = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const build = (features: Feature3D[], bodies: Record<string, Mesh3D> = {}, options: BuildOptions = FINE) => buildPartNow(features, bodies, options);

describe('sketch features', () => {
  it('extrudes a square of one metre into a cube of one cubic metre', () => {
    const mesh = build([cube()]);
    expect(mesh.errors).toEqual([]);
    expect(volume(mesh)).toBeCloseTo(1, 6);
    near(box(mesh)[0], [0, 0, 0]);
    near(box(mesh)[1], [1, 1, 1]);
    expect(unpackFloats(mesh.normals).length).toBe(unpackFloats(mesh.positions).length);
  });

  it('draws the twelve edges of a cube as pairs of ends on its boundary', () => {
    const lines = unpackFloats(build([cube()]).lines);
    expect(lines.length).toBe(12 * 6);
    for (let i = 0; i < lines.length; i += 3) {
      const onBoundary = [lines[i], lines[i + 1], lines[i + 2]].filter((value) => Math.abs(value) < 1e-6 || Math.abs(value - 1) < 1e-6).length;
      expect(onBoundary).toBeGreaterThanOrEqual(2);
    }
  });

  it('extrudes an outline that runs over itself at its tip, and refuses one that crosses in its middle', () => {
    const area = Math.abs(RIB.reduce((sum, value, i) => sum + (i % 2 ? 0 : value * RIB[(i + 3) % RIB.length] - RIB[i + 1] * RIB[(i + 2) % RIB.length]), 0) / 2);
    const mesh = build([extrude(RIB, 0.2)]);
    expect(mesh.errors).toEqual([]);
    expect(Math.abs(volume(mesh) - area * 0.2)).toBeLessThan(area * 0.2 * 1e-3);
    expect(build([extrude([0, 0, 2, 2, 2, 0, 0, 2.5], 1)]).errors.map((error) => error.code)).toEqual(['invalid-result']);
  });
  it('keeps the holes of a profile', () => {
    expect(volume(build([extrude(square(0, 0, 1, 1), 1, {}, [square(0.25, 0.25, 0.75, 0.75)])]))).toBeCloseTo(1 - 0.25, 6);
  });

  it('extrudes back, symmetrically and on a turned plane', () => {
    near(box(build([extrude(square(0, 0, 1, 1), 0.5, { back: 0.25 })]))[0], [0, 0, -0.25]);
    const symmetric = build([extrude(square(0, 0, 1, 1), 1, { back: 3, symmetric: true })]);
    near(box(symmetric)[0], [0, 0, -0.5]);
    near(box(symmetric)[1], [1, 1, 0.5]);
    // On the floor the sketch faces up and its y runs towards -Z, so x, normal and y are right-handed.
    const floor = build([extrude(square(0, 0, 1, 2), 0.5, { plane: FLOOR_PLANE })]);
    near(box(floor)[0], [0, 0, -2]);
    near(box(floor)[1], [1, 0.5, 0]);
  });

  it('narrows the walls along the normal by a positive draft', () => {
    const t = Math.tan((10 * Math.PI) / 180);
    // A square frustum: the side shrinks by 2 t z, so the volume is the integral of (1 - 2 t z)^2.
    const mesh = build([extrude(square(0, 0, 1, 1), 1, { draft: 10 })]);
    expect(volume(mesh)).toBeCloseTo((1 - (1 - 2 * t) ** 3) / (6 * t), 5);
    near(box(mesh)[1], [1, 1, 1]);
  });

  it('revolves a rectangle into a cylinder, whole or in half', () => {
    const revolve = (angle: number): Feature3D => ({ id: id(), name: 'Revolve', suppressed: false, type: 'revolve', plane: XY_PLANE, profile: [{ points: square(0, 0, 0.5, 1), holes: [] }], axis: 'y', angle, operation: 'new' });
    close(volume(build([revolve(360)])), Math.PI * 0.25);
    close(volume(build([revolve(180)])), Math.PI * 0.125);
  });
});

describe('bodies and booleans', () => {
  it('cuts a through hole with a cylinder', () => {
    const r = 0.2, mesh = build([cube(), body({ type: 'cylinder', radius: r, height: 2 }, 'remove', translation(0.5, 0.5, 0.5))]);
    expect(mesh.errors).toEqual([]);
    close(volume(mesh), 1 - Math.PI * r * r);
  });

  it('subtracts an eighth of a sphere at a corner', () => {
    const mesh = build([cube(), body({ type: 'sphere', radius: 0.5 }, 'remove')]);
    close(volume(mesh), 1 - (4 / 3) * Math.PI * 0.125 / 8);
  });

  it('intersects and adds', () => {
    expect(volume(build([cube(), body({ type: 'box', size: [1, 1, 1] }, 'intersect')]))).toBeCloseTo(0.125, 6);
    expect(volume(build([cube(), body({ type: 'box', size: [1, 1, 1] }, 'add')]))).toBeCloseTo(1.875, 6);
  });

  it('places a body by its matrix, turned and moved', () => {
    // A quarter turn about Z sends the 1 by 2 by 3 box to 2 by 1 by 3, centred where it moved.
    const quarter = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1];
    const mesh = build([body({ type: 'box', size: [1, 2, 3] }, 'new', quarter)]);
    near(box(mesh)[0], [4, -0.5, -1.5]);
    near(box(mesh)[1], [6, 0.5, 1.5]);
  });

  it('builds round bodies with the volumes of geometry', () => {
    const cone = build([body({ type: 'cone', bottom: 0.5, top: 0.25, height: 1 }, 'new')]);
    close(volume(cone), (Math.PI / 3) * (0.25 + 0.125 + 0.0625));
    near(box(cone)[0], [-0.5, -0.5, -0.5], 3);
    const torus = build([body({ type: 'torus', radius: 1, tube: 0.25 }, 'new')]);
    close(volume(torus), 2 * Math.PI ** 2 * 1 * 0.0625);
    near(box(torus)[1], [1.25, 1.25, 0.25], 3);
    const ellipsoid = build([body({ type: 'sphere', radius: 1 }, 'new', [1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1])]);
    close(volume(ellipsoid), (4 / 3) * Math.PI * 6);
  });

  it('stretches and slants bodies: their volume grows by the determinant of the matrix', () => {
    // Stretched by 2, 1 and 0.7, slanted by a shear, and mirrored; the determinant is that of the linear part.
    const matrices = [[2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.7, 0, 0, 0, 0, 1], [1, 0.4, 0, 0, 0.3, 1.2, 0, 0, 0, 0.5, 0.8, 0, 3, 2, 1, 1], [-1, 0.4, 0, 0, 0.3, 1.2, 0, 0, 0, 0.5, 0.8, 0, 3, 2, 1, 1]];
    const shapes: [Extract<Feature3D, { type: 'body' }>['shape'], number][] = [
      [{ type: 'box', size: [1, 0.8, 0.6] }, 0.48], [{ type: 'sphere', radius: 0.5 }, (4 / 3) * Math.PI * 0.125], [{ type: 'cylinder', radius: 0.4, height: 1 }, Math.PI * 0.16],
      [{ type: 'cone', bottom: 0.5, top: 0.25, height: 1 }, (Math.PI / 3) * 0.4375], [{ type: 'cone', bottom: 0, top: 0.5, height: 1 }, (Math.PI / 3) * 0.25], [{ type: 'torus', radius: 0.5, tube: 0.2 }, 2 * Math.PI ** 2 * 0.5 * 0.04],
    ];
    for (const m of matrices) for (const [shape, plain] of shapes) {
      const det = Math.abs(new THREE.Matrix4().fromArray(m).determinant()), mesh = build([body(shape, 'new', m)]);
      expect(mesh.errors, shape.type).toEqual([]);
      // A torus becomes flat faces of an eighth of a radian or so, which lose under one percent.
      expect(Math.abs(volume(mesh) / (plain * det) - 1), shape.type).toBeLessThan(shape.type === 'torus' ? 1e-2 : 2e-3);
    }
    expect(build([body({ type: 'box', size: [1, 1, 1] }, 'new', [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])]).errors[0]?.code).toBe('unsupported-placement');
  });

  it('takes a closed stored mesh as a solid, with the whole matrix', () => {
    // A unit cube of twelve triangles facing outwards.
    const positions = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1];
    const indices = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
    const stored: Mesh3D = { id: 'cube', positions: packNumbers(positions), indices: packNumbers(indices, 'index') };
    const stretched = build([body({ type: 'mesh', mesh: 'cube' }, 'new', [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])], { cube: stored });
    expect(stretched.errors).toEqual([]);
    expect(volume(stretched)).toBeCloseTo(2, 6);
    const mirrored = build([body({ type: 'mesh', mesh: 'cube' }, 'new', [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])], { cube: stored });
    expect(volume(mirrored)).toBeCloseTo(1, 6);
    near(box(mirrored)[0], [-1, 0, 0]);
    const open: Mesh3D = { ...stored, indices: packNumbers(indices.slice(0, -6), 'index') };
    expect(build([body({ type: 'mesh', mesh: 'cube' }, 'new')], { cube: open }).errors[0]?.code).toBe('open-mesh');
    expect(build([body({ type: 'mesh', mesh: 'gone' }, 'new')], { cube: stored }).errors[0]?.code).toBe('missing-mesh');
  });
});

describe('complex pieces as tools (SC-0175)', () => {
  const rounded = (): Feature3D[] => [extrude(square(-0.4, -0.3, 0.4, 0.3), 0.5, { symmetric: true }), { id: id(), name: 'Fillet', suppressed: false, type: 'fillet', edges: { kind: 'all' }, radius: 0.05 }];
  /** A box with rounded edges: the inner box, its faces, quarter cylinders and the eight eighths of a ball. */
  const roundedVolume = (() => { const [a, b, c, r] = [0.7, 0.5, 0.4, 0.05]; return a * b * c + 2 * r * (a * b + b * c + c * a) + Math.PI * r * r * (a + b + c) + (4 / 3) * Math.PI * r ** 3; })();
  /** The three operations between a block and a tool: the volumes must add up to those of both. */
  function consistent(tool: Extract<Feature3D, { type: 'body' }>['shape'], bodies: Record<string, Mesh3D>, expected: number, digits = 1e-3): void {
    const slab = (operation: Operation) => build([body({ type: 'box', size: [1, 0.5, 0.31] }, 'new', translation(0.313, 0.127, 0.071)), body(tool, operation)], bodies);
    const [union, less, both] = (['add', 'remove', 'intersect'] as const).map((operation) => { const mesh = slab(operation); expect(mesh.errors).toEqual([]); return volume(mesh); });
    expect(Math.abs(less + both - 0.155)).toBeLessThan(1e-3 * 0.155);
    expect(Math.abs(union - 0.155 + both - expected)).toBeLessThan(digits * expected);
    expect(both).toBeGreaterThan(0);
  }
  const stored = (shape: Parameters<typeof buildShape>[0]): Record<string, Mesh3D> => ({ m: storedMesh('m', buildShape(shape, [])) });
  const meshVolume = (mesh: Mesh3D) => Math.abs(volume(mesh as unknown as PartMesh));

  it('uses a part with its own rounds as an exact tool', () => consistent({ type: 'part', features: rounded() }, {}, roundedVolume));
  it('places a part evenly sized, mirrored, or stretched', () => {
    const place = (m: number[]) => { const mesh = build([body({ type: 'part', features: rounded() }, 'new', m)]); expect(mesh.errors).toEqual([]); return mesh; };
    close(volume(place([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 0, 0, 1])), 8 * roundedVolume);
    close(volume(place([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1])), roundedVolume);
    near(box(place([0, -2, 0, 0, 2, 0, 0, 0, 0, 0, 2, 0, 1, 0, 0, 1]))[1], [1.6, 0.8, 0.5]);
    close(volume(place([1, 0, 0, 0, 0.3, 1.5, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])), 1.5 * roundedVolume);
  });
  it('leaves out of a part used as a tool the step that cannot be built, as it is seen', () => {
    const features = [...rounded(), { id: id(), name: 'Fillet 2', suppressed: false, type: 'fillet', edges: { kind: 'all' }, radius: 5 } as Feature3D], mesh = build([body({ type: 'part', features }, 'new')]);
    expect(mesh.errors).toEqual([]);
    close(volume(mesh), roundedVolume);
  });
  it('turns profiles, closed to the axis or keeping their bore, and drawings and capsules, exactly', () => {
    const solid = (shape: Parameters<typeof exactFeatures>[0]) => { const mesh = build(exactFeatures(shape, 'Solid')!); expect(mesh.errors).toEqual([]); return mesh; };
    const lathe = (profile: number[], angle = 360) => solid({ type: 'lathe', profile, angle, segments: 64 });
    // Two frustums on one another: a leg whose ends the drawing left open.
    close(volume(lathe([0.3, -0.35, 0.25, 0, 0.3, 0.35])), 2 * (Math.PI * 0.35 / 3) * (0.09 + 0.075 + 0.0625));
    for (const last of [[], [0.2, -0.3]]) close(volume(lathe([0.2, -0.3, 0.4, -0.3, 0.4, 0.3, 0.2, 0.3, ...last])), Math.PI * 0.12 * 0.6);
    // A quarter turn starts at +Z and goes towards +X, as the scene draws it.
    const quarter = lathe([0, 0, 0.5, 0, 0.5, 1, 0, 1], 90);
    close(volume(quarter), Math.PI * 0.25 / 4);
    near(box(quarter)[0], [0, 0, 0]);
    near(box(quarter)[1], [0.5, 1, 0.5]);
    close(volume(solid({ type: 'capsule', radius: 0.3, length: 0.6, segments: 32 })), Math.PI * 0.09 * 0.6 + (4 / 3) * Math.PI * 0.027);
    const drawing = solid({ type: 'extrude', outlines: [{ points: square(-0.4, -0.4, 0, 0.4), holes: [square(-0.3, -0.3, -0.1, 0.3)] }, { points: square(0, -0.2, 0.4, 0.2), holes: [] }], depth: 0.4, bevel: 0, bevelSegments: 0 });
    close(volume(drawing), (0.32 - 0.12 + 0.16) * 0.4);
    near(box(drawing)[0], [-0.4, -0.4, -0.2]);
  });
  it('combines tubes, bevelled drawings and balls made of many flat faces', () => {
    const wavy = Array.from({ length: 60 }, (_, i) => { const t = (i / 60) * 2 * Math.PI, r = 0.4 * (1 + 0.15 * Math.sin(5 * t)); return [r * Math.cos(t), r * Math.sin(t)]; }).flat();
    for (const shape of [
      { type: 'sweep', path: [-0.4, 0, 0, 0, 0.2, 0.1, 0.4, 0, 0], radius: 0.08, section: [], segments: 24, sides: 16, closed: false },
      { type: 'sweep', path: [0.4, 0, 0, 0, 0, 0.4, -0.4, 0, 0, 0, 0, -0.4], radius: 0.08, section: [], segments: 32, sides: 16, closed: true },
      { type: 'extrude', outlines: [{ points: wavy, holes: [] }], depth: 0.4, bevel: 0.02, bevelSegments: 3 }, { type: 'quadSphere', radius: 0.5, segments: 16 },
    ] as const) { const bodies = stored(shape as unknown as Parameters<typeof buildShape>[0]); consistent({ type: 'mesh', mesh: 'm' }, bodies, meshVolume(bodies.m)); }
  });
  it('bores a round hole with a cylinder kept as a mesh, which takes a thread as an exact one does', () => {
    const cylinder = stored({ type: 'cylinder', top: 0.2, bottom: 0.2, height: 1, segments: 48, open: false });
    const plate = body({ type: 'box', size: [1, 0.2, 1.5] }, 'new'), thread: Feature3D = { id: id(), name: 'Thread', suppressed: false, type: 'thread', edges: { kind: 'picked', points: [0.2, 0.1, 0] }, pitch: 0.04, length: 0.12, external: false, turn: 'right' };
    const made = (tool: Feature3D, ...rest: Feature3D[]) => { const mesh = build([plate, tool, ...rest], cylinder, { tolerance: 1e-4, angularTolerance: 0.05 }); expect(mesh.errors).toEqual([]); return volume(mesh); };
    const drawn = () => body({ type: 'mesh', mesh: 'm' }, 'remove'), exact = () => body({ type: 'cylinder', radius: 0.2, height: 1 }, 'remove');
    expect(Math.abs(made(drawn()) - (0.3 - Math.PI * 0.04 * 0.2))).toBeLessThan(5e-5);
    const cut = made(exact()) - made(exact(), thread);
    expect(cut).toBeGreaterThan(0);
    expect(Math.abs(made(drawn()) - made(drawn(), thread) - cut)).toBeLessThan(cut * 0.02);
  });
  it('takes a mesh of more than ten thousand triangles', () => {
    const bodies = stored({ type: 'sphere', radius: 0.4, segments: 104, rings: 52 });
    expect(unpackIndices(bodies.m.indices).length / 3).toBeGreaterThan(10_000);
    consistent({ type: 'mesh', mesh: 'm' }, bodies, meshVolume(bodies.m));
  });
  it('keeps several bodies, cavities and bodies that overlap in one mesh', () => {
    const corners = [-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1], faces = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
    const two = (size: number, x: number, other: number[]) => ({ m: { id: 'm', positions: packNumbers([...corners, ...corners.map((v, i) => v * size + (i % 3 ? 0 : x))]), indices: packNumbers([...faces, ...other.map((i) => i + 8)], 'index') } });
    const back = faces.map((_, i) => faces[i - (i % 3) + [0, 2, 1][i % 3]]), made = (bodies: Record<string, Mesh3D>) => volume(build([body({ type: 'mesh', mesh: 'm' }, 'new')], bodies));
    expect(made(two(1, 3, faces))).toBeCloseTo(16, 5);
    expect(made(two(0.5, 0, back))).toBeCloseTo(7, 5);
    expect(made(two(0.5, 1, faces))).toBeCloseTo(8.5, 5);
  });
});

describe('edges and faces', () => {
  it('rounds all edges of a cube as a box with rounded edges', () => {
    // Steiner's formula for the inner box of side l = 1 - 2r swept by a ball of radius r.
    const r = 0.1, l = 1 - 2 * r;
    const mesh = build([cube(), { id: id(), name: 'Fillet', suppressed: false, type: 'fillet', edges: { kind: 'all' }, radius: r }]);
    expect(mesh.errors).toEqual([]);
    close(volume(mesh), l ** 3 + 6 * l * l * r + 3 * Math.PI * l * r * r + (4 / 3) * Math.PI * r ** 3);
  });

  it('rounds and chamfers the one edge nearest a picked point', () => {
    const r = 0.2, picked = { kind: 'picked' as const, points: [0.5, 0.001, 0.002] };
    const fillet = build([cube(), { id: id(), name: 'Fillet', suppressed: false, type: 'fillet', edges: picked, radius: r }]);
    close(volume(fillet), 1 - (r * r - (Math.PI * r * r) / 4));
    const chamfer = build([cube(), { id: id(), name: 'Chamfer', suppressed: false, type: 'chamfer', edges: picked, distance: r }]);
    expect(volume(chamfer)).toBeCloseTo(1 - (r * r) / 2, 6);
  });

  it('rounds the rims a cut made, named by the feature', () => {
    // Each rim takes away the spandrel of radius p turned about the axis of the hole (Pappus).
    const r = 0.2, p = 0.05, hole = body({ type: 'cylinder', radius: r, height: 2 }, 'remove', translation(0.5, 0.5, 0.5));
    const area = p * p * (1 - Math.PI / 4), centroid = (p * (10 - 3 * Math.PI)) / (3 * (4 - Math.PI));
    const xHole = { ...hole, matrix: [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0.5, 0.5, 0.5, 1] };
    const mesh = build([cube(), xHole, { id: id(), name: 'Fillet', suppressed: false, type: 'fillet', edges: { kind: 'feature', feature: xHole.id }, radius: p }]);
    expect(mesh.errors).toEqual([]);
    close(volume(mesh), 1 - Math.PI * r * r - 2 * 2 * Math.PI * (r + centroid) * area);
  });

  it('hollows a cube open at the top, inwards and outwards', () => {
    const shell = (thickness: number): Feature3D => ({ id: id(), name: 'Shell', suppressed: false, type: 'shell', faces: { points: [0.5, 0.5, 1] }, thickness });
    expect(volume(build([cube(), shell(0.1)]))).toBeCloseTo(1 - 0.8 * 0.8 * 0.9, 5);
    // Outwards the walls meet in arcs, as offsets do: five slabs, eight quarter cylinders along
    // the closed edges and four eighths of a ball at the closed corners; the open rim adds none.
    const t = 0.1;
    close(volume(build([cube(), shell(-t)])), 5 * t + 2 * Math.PI * t * t + (2 / 3) * Math.PI * t ** 3);
  });
});

describe('copies', () => {
  const xPlane: SketchPlane = { origin: [0, 0, 0], normal: [1, 0, 0], xAxis: [0, 0, -1] };
  it('doubles a cube in a mirror at its side', () => {
    const mesh = build([cube(), { id: id(), name: 'Mirror', suppressed: false, type: 'mirror', plane: xPlane }]);
    expect(volume(mesh)).toBeCloseTo(2, 6);
    near(box(mesh)[0], [-1, 0, 0]);
  });

  it('repeats along a line and about an axis', () => {
    const small = extrude(square(0, 0, 0.2, 0.2), 0.2);
    const linear: Feature3D = { id: id(), name: 'Pattern', suppressed: false, type: 'pattern', mode: 'linear', direction: [1, 0, 0], point: [0, 0, 0], count: 4, step: 0.5 };
    const { shape } = evaluateFeatures([small, linear], {}, FINE);
    expect(shape?.solids.length).toBe(4);
    const mesh = build([small, linear]);
    expect(volume(mesh)).toBeCloseTo(4 * 0.008, 6);
    near(box(mesh)[1], [1.7, 0.2, 0.2]);
    const away = extrude(square(1, -0.1, 1.2, 0.1), 0.2);
    const circular: Feature3D = { id: id(), name: 'Pattern', suppressed: false, type: 'pattern', mode: 'circular', direction: [0, 0, 1], point: [0, 0, 0], count: 6, step: 360 };
    expect(evaluateFeatures([away, circular], {}, FINE).shape?.solids.length).toBe(6);
    expect(volume(build([away, circular]))).toBeCloseTo(6 * 0.008, 6);
  });
});

describe('gears', () => {
  it('extrudes the outline of a gear into a solid of its area by its width, the bore a true circle', () => {
    const outline = gearOutline({ teeth: 20, module: 0.002, bore: 0.005 }), p = outline.points;
    let area = 0;
    for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; area += (p[i] * p[j + 1] - p[j] * p[i + 1]) / 2; }
    const mesh = build([gearFeature({ id: id(), name: 'Gear', teeth: 20, module: 0.002, bore: 0.005, width: 0.01 })], {}, { tolerance: 1e-6, angularTolerance: 0.02 });
    expect(mesh.errors).toEqual([]);
    // The meshed bore is a polygon inside its circle: it may leave a few millionths more.
    const expected = (area - Math.PI * 0.005 ** 2) * 0.01;
    expect(Math.abs(volume(mesh) - expected) / expected).toBeLessThan(1e-5);
    near(box(mesh)[1].slice(2), [0.01], 9);
    expect(box(mesh)[1][0]).toBeCloseTo(0.022, 9);
  });
});

/**
 * Threads against Pappus: a planar section moved by a screw motion about an axis in its plane
 * sweeps, per turn, its area times the circle of its centroid, whatever the pitch, as long as the
 * turns do not overlap. Every height of the groove meets the same area, so the part of the groove
 * within the material from the rim to where its middle stops, length - w / 2, is that rate times
 * this height, with w = 2 d / sqrt(3) the width of the V of depth d at the surface. The V within
 * the material is a triangle of area d^2 / sqrt(3) with its centroid d / 3 from the surface.
 */
describe('threads', () => {
  const ACCURATE: BuildOptions = { tolerance: 1e-6, angularTolerance: 0.02 };
  const thread = (points: number[], pitch: number, length: number, extra: Partial<Extract<Feature3D, { type: 'thread' }>> = {}): Feature3D =>
    ({ id: id(), name: 'Thread', suppressed: false, type: 'thread', edges: { kind: 'picked', points }, pitch, length, external: true, turn: 'right', ...extra });
  const grooves = (radius: number, depth: number, pitch: number, length: number, external: boolean) =>
    (depth * depth / Math.sqrt(3)) * 2 * Math.PI * (external ? radius - depth / 3 : radius + depth / 3) * (length - depth / Math.sqrt(3)) / pitch;
  /** Distance from the Y axis and height of every vertex. */
  const cylindrical = (mesh: PartMesh) => {
    const p = unpackFloats(mesh.positions), out: { radius: number; y: number; angle: number }[] = [];
    // The angle turns right-handed about +Y: a quarter turn takes +X to -Z.
    for (let i = 0; i < p.length; i += 3) out.push({ radius: Math.hypot(p[i], p[i + 2]), y: p[i + 1], angle: Math.atan2(-p[i + 2], p[i]) });
    return out;
  };
  /** How well points follow one helix of a hand: 1 when height less pitch times turns is the same for all. */
  const follows = (points: { y: number; angle: number }[], pitch: number, hand: 1 | -1) => {
    let c = 0, s = 0;
    for (const { y, angle } of points) { const phase = (2 * Math.PI * y) / pitch - hand * angle; c += Math.cos(phase); s += Math.sin(phase); }
    return Math.hypot(c, s) / points.length;
  };
  const r = 0.01, height = 0.03, pitch = 0.0015, length = 0.015, d = threadDepth(pitch, true);
  const rod = () => body({ type: 'cylinder', radius: r, height }, 'new');
  const top = [r, height / 2, 0];

  it('cuts a right-hand external thread with the volume of its grooves, keeping the crest radius', () => {
    const plain = volume(build([rod()], {}, ACCURATE)), mesh = build([rod(), thread(top, pitch, length)], {}, ACCURATE);
    expect(mesh.errors).toEqual([]);
    const removed = plain - volume(mesh), expected = grooves(r, d, pitch, length, true);
    expect(d).toBeCloseTo(0.6134 * pitch, 12);
    // Pappus gives 0.2871 cm3 here; the mesh follows it within a thousandth.
    expect(Math.abs(removed - expected) / expected).toBeLessThan(1e-3);
    expect(volume(mesh)).toBeLessThan(plain);
    expect(volume(mesh)).toBeGreaterThan(plain - Math.PI * (r * r - (r - d) ** 2) * length);
    near(box(mesh)[0], [-r, -height / 2, -r], 6);
    near(box(mesh)[1], [r, height / 2, r], 6);
    const points = cylindrical(mesh);
    // The crest stays at the radius of the rod, within the tenth of a micrometre the curves where
    // the grooves meet the cylinder are approximated to.
    expect(Math.abs(Math.max(...points.map((point) => point.radius)) - r)).toBeLessThan(1e-7);
    // The roots reach the core radius, r - d, along the length from the rim, and nowhere lower.
    const roots = points.filter((point) => point.radius < r - d + 1e-6);
    expect(Math.min(...roots.map((point) => point.radius))).toBeGreaterThan(r - d - 1e-6);
    expect(Math.min(...roots.map((point) => point.y))).toBeGreaterThan(height / 2 - length - 1e-6);
    expect(roots.length).toBeGreaterThan(100);
    expect(follows(roots, pitch, 1)).toBeGreaterThan(0.99);
    expect(follows(roots, pitch, -1)).toBeLessThan(0.2);
  }, 60_000);

  it('cuts a left-hand thread as the mirror image of the right-hand one', () => {
    const right = build([rod(), thread(top, pitch, length)], {}, ACCURATE), left = build([rod(), thread(top, pitch, length, { turn: 'left' })], {}, ACCURATE);
    expect(left.errors).toEqual([]);
    expect(Math.abs(volume(left) - volume(right)) / volume(right)).toBeLessThan(1e-6);
    const roots = cylindrical(left).filter((point) => point.radius < r - d + 1e-6);
    expect(follows(roots, pitch, -1)).toBeGreaterThan(0.99);
    expect(follows(roots, pitch, 1)).toBeLessThan(0.2);
  }, 60_000);

  it('taps an internal thread into a hole: the hole keeps its radius and loses the grooves', () => {
    const hole = 0.008, fine = 0.00125, deep = 0.02, depth = threadDepth(fine, false);
    const block = () => [body({ type: 'box', size: [0.04, 0.03, 0.04] }, 'new'), body({ type: 'cylinder', radius: hole, height: 0.05 }, 'remove')];
    const plain = volume(build(block(), {}, ACCURATE)), mesh = build([...block(), thread([hole, 0.015, 0], fine, deep, { external: false })], {}, ACCURATE);
    expect(mesh.errors).toEqual([]);
    expect(depth).toBeCloseTo(0.5413 * fine, 12);
    const removed = plain - volume(mesh), expected = grooves(hole, depth, fine, deep, false);
    expect(Math.abs(removed - expected) / expected).toBeLessThan(1e-3);
    const inner = cylindrical(mesh).filter((point) => point.radius < 0.015);
    expect(Math.min(...inner.map((point) => point.radius))).toBeGreaterThan(hole - 1e-6);
    expect(Math.max(...inner.map((point) => point.radius))).toBeCloseTo(hole + depth, 6);
  }, 60_000);

  it('refuses a thread it cannot cut and goes on with the rest', () => {
    const hole = () => body({ type: 'cylinder', radius: 0.004, height: 0.05 }, 'remove');
    const block = () => body({ type: 'box', size: [0.04, 0.03, 0.04] }, 'new');
    const cases: [Feature3D[], Feature3D, string][] = [
      [[rod()], thread([0.5, 0.5, 0.5], pitch, length), 'no-edges'],
      [[block(), hole()], thread([0.004, 0.015, 0], 0.001, 0.01), 'invalid-input'],
      [[rod()], thread(top, pitch, length, { external: false }), 'invalid-input'],
      [[rod()], thread(top, pitch, pitch / 2), 'invalid-input'],
      [[rod()], thread(top, pitch, height * 1.5), 'invalid-input'],
      [[rod()], thread(top, pitch, length, { depth: 0.8 * pitch }), 'invalid-input'],
      [[body({ type: 'cylinder', radius: 0.001, height }, 'new')], thread([0.001, height / 2, 0], 0.002, 0.01), 'invalid-input'],
    ];
    for (const [before, feature, code] of cases) {
      const after = body({ type: 'box', size: [0.01, 0.01, 0.01] }, 'add', translation(0.1, 0, 0));
      const mesh = build([...before, feature, after], {}, FINE);
      expect(mesh.errors.map((error) => [error.feature, error.code]), code).toEqual([[feature.id, code]]);
      expect(box(mesh)[1][0]).toBeCloseTo(0.105, 6);
    }
  });
});

describe('failures', () => {
  it('reports a failing feature and goes on with the rest', () => {
    const tooRound: Feature3D = { id: id(), name: 'Fillet', suppressed: false, type: 'fillet', edges: { kind: 'all' }, radius: 0.6 };
    const far: Feature3D = { id: id(), name: 'Chamfer', suppressed: false, type: 'chamfer', edges: { kind: 'picked', points: [9, 9, 9] }, distance: 0.1 };
    const cut = body({ type: 'box', size: [1, 1, 1] }, 'remove');
    const mesh = build([cut, cube(), tooRound, far, body({ type: 'box', size: [0.5, 0.5, 0.5] }, 'add', translation(2, 0, 0))]);
    expect(mesh.errors.map((error) => [error.feature, error.code])).toEqual([[cut.id, 'nothing-to-cut'], [tooRound.id, expect.any(String)], [far.id, 'no-edges']]);
    expect(mesh.errors.every((error) => error.message.length > 0)).toBe(true);
    expect(volume(mesh)).toBeCloseTo(1 + 0.125, 6);
  });

  it('reports a piece that misses the solid, or leaves none of it, and keeps the solid', () => {
    const whole = body({ type: 'box', size: [1, 1, 1] }, 'new');
    for (const [tool, code] of [
      [body({ type: 'box', size: [1, 1, 1] }, 'remove', translation(3, 0, 0)), 'nothing-to-cut'], [body({ type: 'box', size: [1, 1, 1] }, 'remove', translation(1, 0, 0)), 'nothing-to-cut'],
      [body({ type: 'box', size: [3, 3, 3] }, 'remove'), 'empty-result'], [body({ type: 'box', size: [1, 1, 1] }, 'intersect', translation(3, 0, 0)), 'empty-result'],
    ] as const) {
      const built = build([whole, tool]);
      expect(built.errors.map((error) => [error.feature, error.code])).toEqual([[tool.id, code]]);
      close(volume(built), 1);
    }
  });
  it('leaves out suppressed features and gives empty lists for nothing', () => {
    expect(build([{ ...cube(), suppressed: true }])).toEqual({ positions: '', normals: '', indices: '', lines: '', errors: [] });
  });
});

describe('lofts', () => {
  const level = (height: number) => ({ origin: [0, 0, height] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xAxis: [1, 0, 0] as [number, number, number] });
  const loft = (sections: { plane: SketchPlane; points: number[] }[], ruled: boolean): Feature3D => ({ id: id(), name: 'Loft', suppressed: false, type: 'loft', sections, ruled, operation: 'new' });
  it('joins two squares with straight sides into the frustum of a pyramid (SC-0181)', () => {
    // From a square of 2 to one of 1, a unit apart: h/3 (A1 + A2 + sqrt(A1 A2)) = (4 + 1 + 2) / 3.
    const made = build([loft([{ plane: level(0), points: square(-1, -1, 1, 1) }, { plane: level(1), points: square(-0.5, -0.5, 0.5, 0.5) }], true)]);
    expect(made.errors).toEqual([]);
    expect(volume(made)).toBeCloseTo(7 / 3, 4);
  });
  it('joins a square to a circle as one closed solid between their volumes', () => {
    const ring = Array.from({ length: 64 }, (_, i) => [Math.cos((i / 64) * 2 * Math.PI) * 0.5, Math.sin((i / 64) * 2 * Math.PI) * 0.5]).flat();
    const made = build([loft([{ plane: level(0), points: square(-0.5, -0.5, 0.5, 0.5) }, { plane: level(1), points: ring }], false)]);
    expect(made.errors).toEqual([]);
    const inside = volume(made);
    expect(inside).toBeGreaterThan(Math.PI / 4 - 0.01);
    expect(inside).toBeLessThan(1);
  });
  it('adds to a solid before it and fails alone when sections cannot join', () => {
    const base = extrude(square(-1, -1, 1, 1), 0.5);
    const added = build([base, { ...loft([{ plane: level(0.5), points: square(-0.5, -0.5, 0.5, 0.5) }, { plane: level(1.5), points: square(-0.5, -0.5, 0.5, 0.5) }], true), operation: 'add' }]);
    expect(added.errors).toEqual([]);
    expect(volume(added)).toBeCloseTo(2 + 1, 4);
    const flat = build([base, { ...loft([{ plane: level(0.5), points: square(-0.5, -0.5, 0.5, 0.5) }, { plane: level(0.5), points: square(-0.5, -0.5, 0.5, 0.5) }], true), operation: 'add' }]);
    expect(flat.errors.map((error) => error.feature)).toHaveLength(1);
    expect(volume(flat)).toBeCloseTo(2, 4);
  });
});

describe('STEP', () => {
  it('writes the part in millimetres', async () => {
    const text = new TextDecoder().decode(await exportStepNow([cube()], {}));
    expect(text.startsWith('ISO-10303-21;')).toBe(true);
    expect(text).toMatch(/SI_UNIT\(\.MILLI\.,\.METRE\.\)/);
    const points = [...text.matchAll(/CARTESIAN_POINT\('[^']*',\(([^,)]+),([^,)]+),([^,)]+)\)\)/g)].flatMap((match) => match.slice(1, 4).map(Number));
    expect(points.length).toBeGreaterThan(0);
    expect(Math.max(...points)).toBeCloseTo(1000, 6);
    expect(Math.min(...points)).toBeCloseTo(0, 6);
    await expect(exportStepNow([], {})).rejects.toThrow();
  });

  it('reads a STEP file back in metres, as one closed mesh with its edges', async () => {
    // The cube of a metre written in millimetres comes back a metre wide (SC-0180), whatever
    // unit the session of OpenCascade was left in.
    const file = await exportStepNow([cube()], {});
    getOC().Interface_Static.SetCVal('xstep.cascade.unit', 'MM');
    const read = await readStepNow(file);
    const positions = unpackFloats(read.positions), indices = unpackIndices(read.indices), lines = unpackFloats(read.lines);
    expect(read.errors).toEqual([]);
    expect(Math.max(...positions)).toBeCloseTo(1, 6);
    expect(Math.min(...positions)).toBeCloseTo(0, 6);
    expect(indices.length / 3).toBe(12);
    // Twelve edges, each drawn as one segment of two ends of three numbers.
    expect(lines.length).toBe(12 * 6);
    let volume = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => positions.slice(indices[i + k] * 3, indices[i + k] * 3 + 3));
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    expect(Math.abs(volume)).toBeCloseTo(1, 6);
  });

  it('refuses what is not a STEP file', async () => {
    await expect(readStepNow(new TextEncoder().encode('solid nothing\nendsolid').buffer as ArrayBuffer)).rejects.toThrow();
  });
});

describe("circles drawn in sketches", () => {
  it("are recognised from their regular polygon, and other rings are not", async () => {
    const { roundRing } = await import("../src/kernel");
    const ring = (n: number, r: number, cx = 0.2, cy = -0.1) => Array.from({ length: n }, (_, i) => [cx + Math.cos((i / n) * Math.PI * 2) * r, cy + Math.sin((i / n) * Math.PI * 2) * r]).flat();
    const circle = roundRing(ring(96, 0.15))!;
    expect(circle.radius).toBeCloseTo(0.15, 12);
    expect(circle.centre[0]).toBeCloseTo(0.2, 12);
    expect(roundRing(ring(12, 0.15))).toBeNull();
    const bent = ring(96, 0.15);
    bent[10] += 0.001;
    expect(roundRing(bent)).toBeNull();
    expect(roundRing([0, 0, 1, 0, 1, 1, 0, 1])).toBeNull();
  });
});

describe('parts a model answers with (SC-0174)', () => {
  it('builds every step of the part in the example of the skill', async () => {
    const { readFileSync } = await import('node:fs');
    const { parseGeneration, generatedParts } = await import('../../domain/src/scene3d-generation');
    const skill = readFileSync(new URL('../../../services/api/src/skills/scene3d-from-drawing.v3.md', import.meta.url), 'utf8');
    const generation = parseGeneration(JSON.parse(skill.split('## Example')[1].split('## What to take from the user')[0].replace(/^[^{]*/, '')));
    const [foot] = generatedParts(generation);
    const built = buildPartNow(foot.features, {});
    expect(built.errors).toEqual([]);
    // The pad, less its hexagonal socket and its chamfer, and the stud with its thread cut in.
    const pad = Math.PI * 0.02 ** 2 * 0.006, stud = Math.PI * 0.004 ** 2 * 0.02, socket = (3 * Math.sqrt(3) / 2) * 0.003 ** 2 * 0.002;
    const made = volume(built);
    expect(made).toBeLessThan(pad + stud - socket);
    expect(made).toBeGreaterThan(pad + stud * 0.7 - socket - 0.02 * 2 * Math.PI * 0.001 ** 2);
    for (const version of ['v4', 'v5', 'v6']) {
    // The skills since version 4 have a round stand: a plate with a softened edge and a rod that starts at its middle.
    const latest = readFileSync(new URL(`../../../services/api/src/skills/scene3d-from-drawing.${version}.md`, import.meta.url), 'utf8');
    const [stand] = generatedParts(parseGeneration(JSON.parse(latest.split('## Example')[1].split('## What to take from the user')[0].replace(/^[^{]*/, ''))));
    const standing = buildPartNow(stand.features, {}), whole = Math.PI * 0.06 ** 2 * 0.02 + Math.PI * 0.005 ** 2 * 0.09;
    expect(standing.errors).toEqual([]);
    expect(volume(standing)).toBeLessThan(whole);
    expect(volume(standing)).toBeGreaterThan(whole * 0.97);
    }
  });
  it('engraves the letters of a generated plate into its face', async () => {
    const { parseGeneration, generatedParts } = await import('../../domain/src/scene3d-generation');
    const plate = (step: object) => {
      const generation = parseGeneration({ format: 'xds-scene3d-generation', version: 4, name: 'Tag', pieces: [{ id: 'a', name: 'Tag', shape: { type: 'part', features: [
        { id: 'p', type: 'extrude', plane: 'front', outlines: [{ points: [-0.04, -0.02, 0.04, -0.02, 0.04, 0.02, -0.04, 0.02] }], depth: 0.004, symmetric: true },
        { id: 't', type: 'extrude', plane: { origin: [0, 0, 0.002], normal: [0, 0, 1] }, outlines: { text: 'I', height: 0.01 }, depth: 0.001, ...step }] } }] });
      // A letter of known area: a bar of 2 by 10 mm.
      generation.letterings[0].into.splice(0, 1, { points: [-0.001, -0.005, 0.001, -0.005, 0.001, 0.005, -0.001, 0.005], holes: [] });
      const built = buildPartNow(generatedParts(generation)[0].features, {});
      expect(built.errors).toEqual([]);
      return volume(built);
    };
    expect(plate({ operation: 'remove' })).toBeCloseTo(0.08 * 0.04 * 0.004 - 0.002 * 0.01 * 0.001, 11);
    expect(plate({ operation: 'add' })).toBeCloseTo(0.08 * 0.04 * 0.004 + 0.002 * 0.01 * 0.001, 11);
  });
});

describe('steps built already', () => {
  const place = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const step = (id: string, shape: object, operation: Operation, x = 0, y = 0, z = 0) => ({ id, name: id, suppressed: false, type: 'body', shape, matrix: place(x, y, z), operation }) as Feature3D;
  const base = [step('plate', { type: 'box', size: [4, 1, 4] }, 'new'), step('hole', { type: 'cylinder', radius: 0.3, height: 3 }, 'remove', 1, 0, 1)];
  const next = step('hole 2', { type: 'cylinder', radius: 0.4, height: 3 }, 'remove', -1, 0, -1), area = (r: number) => Math.PI * r * r;
  it('give the same part when one is added, changed or left out', () => {
    close(volume(buildPartNow(base, {}, FINE)), 16 - area(0.3));
    close(volume(buildPartNow([...base, next], {}, FINE)), 16 - area(0.3) - area(0.4));
    // The solid it went on from was not changed by it.
    close(volume(buildPartNow(base, {}, FINE)), 16 - area(0.3));
    close(volume(buildPartNow([base[0], { ...base[1], suppressed: true } as Feature3D, next], {}, FINE)), 16 - area(0.4));
    close(volume(buildPartNow([{ ...base[0], shape: { type: 'box', size: [4, 2, 4] } } as Feature3D, base[1]], {}, FINE)), 32 - 2 * area(0.3));
  });
  it('tell meshes with the same name apart', () => {
    const mesh = (size: number): Mesh3D => storedMesh('m', new THREE.BoxGeometry(size, size, size)), part = [step('m', { type: 'mesh', mesh: 'm' }, 'new')];
    close(volume(buildPartNow(part, { m: mesh(1) }, FINE)), 1);
    close(volume(buildPartNow(part, { m: mesh(2) }, FINE)), 8);
  });
  it('find the edges of an earlier step that a later one names, and keep its errors', () => {
    buildPartNow(base, {}, FINE);
    const round = { id: 'round', name: 'round', suppressed: false, type: 'fillet', radius: 0.05, edges: { kind: 'feature', feature: 'hole' } } as Feature3D, once = buildPartNow([...base, round], {}, FINE), fresh = evaluateFeatures([...base, round], {}, FINE);
    expect([once.errors, fresh.errors]).toEqual([[], []]);
    expect(volume(once)).toBeLessThan(16 - area(0.3) - 1e-3);
    const away = step('away', { type: 'box', size: [1, 1, 1] }, 'remove', 50);
    buildPartNow([...base, away], {}, FINE);
    expect(buildPartNow([...base, away, next], {}, FINE).errors.map((error) => error.feature)).toEqual(['away']);
  });
});
