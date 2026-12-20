// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { faceGraph } from '../src/viewport';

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
