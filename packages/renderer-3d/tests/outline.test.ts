// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { faceGraph } from '../src/looks';

/** The silhouette of the outline view: edges between faces turned towards the eye and away from it. */
describe('silhouettes', () => {
  it('of a box seen straight on are the four sides of the face in front', () => {
    const segments = faceGraph(new THREE.BoxGeometry(2, 1, 1)).silhouette(new THREE.Vector3(0, 0, 10), new THREE.Vector3(0, 0, -1));
    expect(segments.length / 6).toBe(4);
    // Every end lies on the front face, at z = 0.5.
    for (let i = 2; i < segments.length; i += 3) expect(segments[i]).toBeCloseTo(0.5, 9);
  });
  it('of a sphere make a closed ring at its widest, seen from far away along a parallel view', () => {
    const segments = faceGraph(new THREE.SphereGeometry(1, 48, 24)).silhouette(null, new THREE.Vector3(0, 0, -1));
    expect(segments.length / 6).toBeGreaterThanOrEqual(40);
    for (let i = 0; i < segments.length; i += 3) expect(Math.hypot(segments[i], segments[i + 1])).toBeGreaterThan(0.95);
  });
});

describe('edges of parts', () => {
  it('leave out the seams of faceted curves and keep the sharp edges', async () => {
    const { smoothEdges } = await import('../src/viewport');
    // A prism on an octagon of 64 sides: its vertical seams turn by under 6 degrees, its rims by 90.
    const geometry = new THREE.CylinderGeometry(1, 1, 1, 64, 1, false).toNonIndexed();
    const rim: number[] = [], seams: number[] = [];
    for (let i = 0; i < 64; i++) {
      const t = (i / 64) * Math.PI * 2, u = ((i + 1) / 64) * Math.PI * 2, x = Math.sin(t), z = Math.cos(t), x2 = Math.sin(u), z2 = Math.cos(u);
      rim.push(x, 0.5, z, x2, 0.5, z2);
      seams.push(x, -0.5, z, x, 0.5, z);
    }
    const kept = smoothEdges(Float32Array.from([...rim, ...seams]), geometry, [0, 0, 0]);
    expect(kept.length).toBe(rim.length);
  });
});
