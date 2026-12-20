import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { circle, facePlane, fromPlane, planeY, rectangle, sketchOutlines, toPlane, usable } from "../src/sketch3d";

/** Sketches on faces (SC-0177), with Three.js as the oracle for planes. */
describe("sketch planes", () => {
  it("are right-handed as the kernel reads them, y = normal × x, and round-trip points", () => {
    for (const normal of [[0, 1, 0], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0.3, -0.7, 0.2]] as [number, number, number][]) {
      const plane = facePlane([0.1, 0.5, -0.2], normal), n = new THREE.Vector3(...normal).normalize();
      expect(new THREE.Vector3(...plane.normal).distanceTo(n)).toBeLessThan(1e-12);
      expect(Math.abs(new THREE.Vector3(...plane.xAxis).dot(n))).toBeLessThan(1e-12);
      expect(new THREE.Vector3(...planeY(plane)).distanceTo(n.clone().cross(new THREE.Vector3(...plane.xAxis)))).toBeLessThan(1e-12);
      const point = fromPlane(plane, 0.3, -0.4), back = toPlane(plane, point);
      expect(back[0]).toBeCloseTo(0.3, 12);
      expect(back[1]).toBeCloseTo(-0.4, 12);
    }
  });
});
describe("sketch shapes", () => {
  it("turn a shape inside another into its hole, counterclockwise outside and clockwise inside", () => {
    const [outline] = sketchOutlines([rectangle([0, 0], [2, 1]), circle([1, 0.5], 0.2)]);
    expect(outline.holes).toHaveLength(1);
    const area = (ring: number[]) => ring.reduce((sum, _, i) => (i % 2 ? sum : sum + ring[i] * ring[(i + 3) % ring.length] - ring[(i + 2) % ring.length] * ring[i + 1]), 0) / 2;
    expect(area(outline.points)).toBeCloseTo(2, 12);
    expect(area(outline.holes[0])).toBeLessThan(0);
  });
  it("leaves out a slip of the hand", () => {
    expect(usable(rectangle([0, 0], [0, 0]))).toBe(false);
    expect(sketchOutlines([rectangle([0, 0], [1e-5, 1e-5])])).toEqual([]);
  });
});
