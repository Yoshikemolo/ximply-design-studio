import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bendGeometry, nodeGeometry, shapeGeometry } from '../src/geometry';
import { deformPoints, movePoints, newLattice } from '../../domain/src/ffd3d';
import { PRIMITIVES, newNode } from '../../domain/src/scene3d';

/** SC-0186: pieces drawn bent by their free-form deformation. */
const box = () => new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
const lifted = () => movePoints(newLattice('ffd3', [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]), [24, 25, 26], new THREE.Matrix4().makeTranslation(0, 0.5, 0).elements);

describe('bending the geometry of a piece', () => {
  it('moves every corner as the deformation says, and works its shading out again', () => {
    const source = box(), plain = Float32Array.from(source.getAttribute('position').array), lattice = lifted();
    const bent = bendGeometry(source, lattice);
    expect(Array.from(bent.getAttribute('position').array)).toEqual(Array.from(deformPoints(lattice, plain)));
    expect(bent.getAttribute('normal').count).toBe(bent.getAttribute('position').count);
  });
  it('splits each triangle in four per level first, keeping the other values of the corners', () => {
    const triangles = box().index!.count / 3, bent = bendGeometry(box(), { ...lifted(), subdivide: 2 });
    expect(bent.index!.count / 3).toBe(triangles * 16);
    expect(bent.getAttribute('uv').count).toBe(bent.getAttribute('position').count);
  });
  it('leaves the geometry alone while the deformation is off', () => {
    const source = box();
    expect(bendGeometry(source, { ...lifted(), on: false })).toBe(source);
  });
  it('bends the shape before it stands about its insertion point', () => {
    const node = newNode('a', 'A', { shape: PRIMITIVES.box, pivot: [0, -0.5, 0], deform: lifted() });
    const shaped = shapeGeometry(node, []), placed = nodeGeometry(node, []);
    shaped.computeBoundingBox(); placed.computeBoundingBox();
    expect(placed.boundingBox!.min.y).toBeCloseTo(shaped.boundingBox!.min.y + 0.5, 6);
    expect(shaped.boundingBox!.max.y).toBeGreaterThan(0.5);
  });
});
