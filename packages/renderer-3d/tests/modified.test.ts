// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { type Modifier3D, acting, validModifiers } from '../../domain/src/modifiers3d';
import { newLattice } from '../../domain/src/ffd3d';
import { PRIMITIVES, emptyScene, newNode, validScene } from '../../domain/src/scene3d';
import { nodeGeometry, shapeGeometry, shapePolygons } from '../src/geometry';
import { rememberModified } from '../src/modified';
import { Stage } from '../src/stage';

/** SC-0193: modifiers kept apart from the shape, in the format and in what is drawn. */
const divide = (more: object = {}): Modifier3D => ({ id: 'a', on: true, options: { how: 'subdivide', levels: 1, smooth: true, angle: null, corners: false, limit: false }, render: 3, ...more });
const planar = (more: object = {}): Modifier3D => ({ id: 'b', on: true, options: { how: 'simplify', by: 'planar', angle: 5, all: false }, ...more });
const box = (modifiers?: Modifier3D[]) => newNode('box', 'Box', { shape: { ...PRIMITIVES.box, size: [1, 1, 1], segments: [1, 1, 1] } as never, ...(modifiers ? { modifiers } : {}) });
const triangles = (geometry: THREE.BufferGeometry) => geometry.index!.count / 3;

describe('modifiers', () => {
  it('are stored strictly, and only on a shape', () => {
    const scene = (modifiers: unknown, more: object = {}) => validScene({ ...emptyScene(), nodes: [{ ...box(modifiers as never), ...more }] });
    expect([scene([divide(), planar()]), scene([divide({ on: false })])]).toEqual([true, true]);
    const wrong = [[], {}, [divide(), divide()], [planar({ render: 2 })], [divide({ render: 7 })], [divide({ more: 1 })], [{ ...divide(), id: '' }], [divide({ options: { how: 'voxel', size: 1 } })], [planar({ options: { how: 'simplify', by: 'collapse', ratio: 0, symmetry: null, triangulate: false } })], [planar({ options: { how: 'simplify', by: 'planar', angle: 90, all: false } })], Array.from({ length: 9 }, (_, i) => planar({ id: `m${i}` }))];
    for (const modifiers of wrong) expect(validModifiers(modifiers)).toBe(false);
    expect(scene([divide()], { shape: undefined })).toBe(false);
  });
  it('act in order, with their own levels in the final picture, and leave the shape alone', () => {
    const node = box([divide()]), before = JSON.stringify(node);
    expect([triangles(nodeGeometry(node, [])), triangles(nodeGeometry(node, [], true)), triangles(nodeGeometry(box(), []))]).toEqual([48, 768, 12]);
    expect(JSON.stringify(node)).toBe(before);
    // Divided flat, planar takes every new face back; the other way round nothing is taken.
    const flat = divide({ options: { ...divide().options, smooth: false } });
    expect([triangles(shapeGeometry(box([flat, planar()]), [])), triangles(shapeGeometry(box([planar(), flat]), []))]).toEqual([12, 48]);
    expect(acting([divide({ on: false }), divide({ id: 'c', options: { ...divide().options, levels: 0 } })], false)).toEqual([]);
  });
  it('turn off without a trace, and each geometry is its own', () => {
    const node = box([divide()]), one = nodeGeometry({ ...node, pivot: [5, 0, 0] }, []), two = nodeGeometry(node, []);
    one.computeBoundingBox(); two.computeBoundingBox();
    expect([one.boundingBox!.max.x < 0, two.boundingBox!.max.x > 0]).toEqual([true, true]);
    expect(triangles(nodeGeometry({ ...node, modifiers: [divide({ on: false })] }, []))).toBe(12);
  });
  it('act on the bent piece', () => {
    const lattice = newLattice('ffd2', [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]), far = { ...lattice, points: lattice.points.map((v, i) => (i % 3 === 0 ? v + 10 : v)) }, geometry = shapeGeometry({ ...box([divide()]), deform: far }, []);
    geometry.computeBoundingBox();
    expect([triangles(geometry), geometry.boundingBox!.min.x > 9]).toEqual([48, true]);
  });
  it('that cannot act are left out and say why', () => {
    const uneven = { how: 'simplify', by: 'unsubdivide', iterations: 2 } as const, node = newNode('s', 'S', { shape: { ...PRIMITIVES.torus } as never }), much = { ...divide().options, levels: 6 } as never;
    const { mesh, why } = shapePolygons(node, [], [much]);
    expect([why, mesh.faces.length]).toEqual(['That would make too many faces. Choose fewer.', shapePolygons(node, [], []).mesh.faces.length]);
    expect(shapePolygons(box(), [], [uneven]).why).toBe('');
  });
  it('take what a worker made instead of working it out', () => {
    const node = box([divide()]), made = { points: [[0, 0, 0], [1, 0, 0], [0, 1, 0]] as [number, number, number][], faces: [[0, 1, 2]], edges: [] };
    rememberModified(node, [], acting(node.modifiers, false), made);
    expect(triangles(nodeGeometry(node, []))).toBe(1);
  });
  it('are drawn again by a stage only when what acts changes', () => {
    const stage = new Stage(), piece = box(), with_ = (modifiers: Modifier3D[]) => ({ ...emptyScene(), nodes: [{ ...piece, modifiers }] });
    const body = () => (stage.object('box') as THREE.Mesh).geometry;
    stage.update(with_([divide()]));
    const first = body();
    stage.update(with_([divide({ render: 2 })]));
    expect(body()).toBe(first);
    stage.final = true;
    stage.update(with_([divide({ render: 2 })]));
    expect(triangles(body())).toBe(192);
    stage.bare = 'box';
    stage.update(with_([divide({ render: 2 })]));
    expect(triangles(body())).toBe(12);
  });
});
