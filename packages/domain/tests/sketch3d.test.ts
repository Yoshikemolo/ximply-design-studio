import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { addPathPoint, circle, closePath, constrain45, facePlane, fromPlane, planeY, rectangle, sketchOutlines, toPlane, usable } from "../src/sketch3d";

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

describe("snapping while sketching", () => {
  it("offers corners, middles, crossings and centres, only of the kinds asked for", async () => {
    const { snapTargets, snapTo, SNAP_KINDS } = await import("../src/sketch3d");
    const square = rectangle([0, 0], [2, 2]), round = circle([3, 3], 0.5), face: [number, number, number, number][] = [[0.5, -1, 0.5, 3]];
    const all = snapTargets([square, round], face, [1, 1], new Set(SNAP_KINDS));
    const has = (u: number, v: number, kind: string) => all.some((t) => Math.hypot(t.at[0] - u, t.at[1] - v) < 1e-9 && t.kind === kind);
    expect(has(2, 0, "vertex")).toBe(true);
    expect(has(0.5, -1, "vertex")).toBe(true);
    expect(has(1, 0, "midpoint")).toBe(true);
    expect(has(3, 3, "centre")).toBe(true);
    expect(has(1, 1, "centre")).toBe(true);
    // The edge of the face crosses the bottom and top sides of the square.
    expect(has(0.5, 2, "intersection")).toBe(true);
    expect(has(0.5, 0, "intersection")).toBe(true);
    expect(snapTargets([square], [], null, new Set(["midpoint"])).every((t) => t.kind === "midpoint")).toBe(true);
    expect(snapTo([2.04, 0.03], all, 0.1)).toMatchObject({ at: [2, 0], kind: "vertex" });
    expect(snapTo([5, 5], all, 0.1)).toBeNull();
  });
  it("makes a circle touch a side when its radius comes near the distance to it", async () => {
    const { tangentRadius } = await import("../src/sketch3d");
    expect(tangentRadius([0, 0], 0.97, [[-2, 1, 2, 1]], 0.05)).toBeCloseTo(1, 12);
    expect(tangentRadius([0, 0], 0.5, [[-2, 1, 2, 1]], 0.05)).toBeNull();
  });
  it("finds the shape under a point, the smallest first, and moves it", async () => {
    const { ringAt, moveRing } = await import("../src/sketch3d");
    const rings = [rectangle([0, 0], [4, 4]), circle([1, 1], 0.5)];
    expect(ringAt(rings, [1.1, 1], 0.01)).toBe(1);
    expect(ringAt(rings, [3, 3], 0.01)).toBe(0);
    expect(ringAt(rings, [9, 9], 0.01)).toBeNull();
    expect(moveRing([0, 0, 1, 0, 1, 1], 2, -1)).toEqual([2, -1, 3, -1, 3, 0]);
  });
});

describe("dimensions of sketch shapes", () => {
  it("measure circles by their diameter and other shapes by width and height, and take new sizes", async () => {
    const { ringSize, resizeRing, sizeLabels } = await import("../src/sketch3d");
    const round = circle([1, 2], 0.25);
    expect(ringSize(round)).toEqual({ kind: "circle", diameter: expect.closeTo(0.5, 12) });
    const bigger = resizeRing(round, { kind: "circle", diameter: 1 });
    expect(ringSize(bigger)).toEqual({ kind: "circle", diameter: expect.closeTo(1, 12) });
    const square = rectangle([1, 1], [3, 2]);
    expect(ringSize(square)).toEqual({ kind: "box", width: 2, height: 1 });
    const wide = resizeRing(square, { kind: "box", width: 4, height: 0.5 });
    expect(ringSize(wide)).toEqual({ kind: "box", width: 4, height: 0.5 });
    // The lower left corner stays where it was.
    expect([Math.min(...wide.filter((_, i) => i % 2 === 0)), Math.min(...wide.filter((_, i) => i % 2 === 1))]).toEqual([1, 1]);
    expect(sizeLabels(square).map((label) => label.value)).toEqual([2, 1]);
  });
});

describe("lines drawn point by point (SC-0182)", () => {
  it("adds points, leaves out one on the last point and closes on the first", () => {
    let state = addPathPoint([], [0, 0], 0.1);
    state = addPathPoint(state.path, [1, 0], 0.1);
    expect(addPathPoint(state.path, [1, 0], 0.1)).toEqual({ path: [0, 0, 1, 0], ring: null });
    state = addPathPoint(state.path, [1, 1], 0.1);
    // Within reach of the first point after three: the line closes into a triangle.
    const closed = addPathPoint(state.path, [0.05, 0.02], 0.1);
    expect(closed).toEqual({ path: [], ring: [0, 0, 1, 0, 1, 1] });
  });
  it("does not close two points, and drops a closed line without area", () => {
    const two = addPathPoint([0, 0, 1, 0], [0, 0], 0.1);
    expect(two.ring).toBeNull();
    expect(two.path).toEqual([0, 0, 1, 0, 0, 0]);
    expect(addPathPoint([0, 0, 1, 0, 2, 0], [0, 0], 0.1)).toEqual({ path: [], ring: null });
  });
  it("closes an open line as Enter does, only with an area", () => {
    expect(closePath([0, 0, 2, 0, 2, 1])).toEqual([0, 0, 2, 0, 2, 1]);
    expect(closePath([0, 0, 2, 0])).toBeNull();
    expect(closePath([0, 0, 1, 1, 2, 2])).toBeNull();
  });
});

describe("segments constrained with Shift (SC-0182)", () => {
  it("keeps to the nearest multiple of 45 degrees at the same distance along it", () => {
    const near = (actual: number[], expected: number[]) => actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 9));
    near(constrain45([0, 0], [2, 0.3]), [2, 0]);
    near(constrain45([1, 1], [1.2, 4]), [1, 4]);
    // About 40 degrees becomes 45, projected onto that direction.
    const to: [number, number] = [Math.cos((40 * Math.PI) / 180), Math.sin((40 * Math.PI) / 180)], along = Math.cos((5 * Math.PI) / 180);
    near(constrain45([0, 0], to), [along * Math.SQRT1_2, along * Math.SQRT1_2]);
    near(constrain45([0, 0], [-3, -0.2]), [-3, 0]);
  });
});
