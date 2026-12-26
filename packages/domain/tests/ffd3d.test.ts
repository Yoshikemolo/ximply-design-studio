import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { calcBasisFunctions, findSpan } from "three/addons/curves/NURBSUtils.js";
import { bent, deformPoints, kindCount, movePoints, newLattice, recount, resetLattice, restParameters, restPoints, subdivide, validLattice, weights } from "../src/ffd3d";
import { emptyScene, newNode, validScene } from "../src/scene3d";
import type { Vec3 } from "../src/scene3d";

/** SC-0186: free-form deformation of the pieces of the 3D workspace. */
const cloud = (count = 60): number[] => Array.from({ length: count * 3 }, (_, i) => Math.sin(i * 12.9898) * 0.5);
const close = (a: ArrayLike<number>, b: ArrayLike<number>, digits = 5) => { expect(a.length).toBe(b.length); for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i], digits); };

describe("the kinds of box", () => {
  it("have 2, 3 or 4 points on each axis, or a box of 2 to 10 on each", () => {
    expect(kindCount("ffd2")).toEqual([2, 2, 2]);
    expect(kindCount("ffd3")).toEqual([3, 3, 3]);
    expect(kindCount("ffd4")).toEqual([4, 4, 4]);
    expect(kindCount("box", [3, 12, 1])).toEqual([3, 10, 2]);
    expect(newLattice("ffd3", [0, 0, 0], [1, 1, 1]).points.length).toBe(27 * 3);
  });
  it("stand a hair outside the piece, and give a flat piece room to bend", () => {
    const flat = newLattice("ffd2", [-1, 0, -1], [1, 0, 1]);
    expect(flat.min[0]).toBeLessThan(-1);
    expect(flat.max[1] - flat.min[1]).toBeGreaterThan(0.05);
  });
});

describe("the weights of the points", () => {
  it("add up to one everywhere, for every count", () => {
    for (let n = 2; n <= 10; n++) for (const u of [0, 0.13, 0.5, 0.77, 1]) expect(weights(n, u).values.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });
  it("are Bernstein polynomials up to 4 points, as the classic FFD", () => {
    const { values } = weights(4, 0.25);
    close(values, [0.421875, 0.421875, 0.140625, 0.015625], 12);
  });
  it("are those of a clamped cubic B-spline above 4, as Three.js computes them", () => {
    for (const n of [5, 7, 10]) {
      const spans = n - 3, knots = [0, 0, 0, ...Array.from({ length: spans + 1 }, (_, i) => i / spans), 1, 1, 1];
      for (const u of [0, 0.21, 0.5, 0.93, 1]) {
        const span = findSpan(3, u, knots), oracle = calcBasisFunctions(span, u, 3, knots), mine = weights(n, u);
        expect(mine.from).toBe(span - 3);
        close(mine.values, oracle, 10);
      }
    }
  });
});

describe("bending a piece", () => {
  it("leaves it as it is while the box is at rest, for every count", () => {
    const points = cloud();
    for (const count of [[2, 2, 2], [3, 3, 3], [4, 4, 4], [5, 3, 8], [10, 10, 10]]) {
      const lattice = { ...newLattice("box", [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5], count), kind: "box" as const };
      close(deformPoints(lattice, points), points);
      expect(bent(lattice)).toBe(false);
    }
  });
  it("moves it with the whole box, and turns it with it", () => {
    const points = cloud(), lattice = newLattice("ffd4", [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
    const turn = new THREE.Matrix4().makeRotationY(0.7).setPosition(1, 2, 3), all = Array.from({ length: 64 }, (_, i) => i);
    const moved = movePoints(lattice, all, turn.elements), oracle = Float32Array.from(points);
    new THREE.BufferAttribute(oracle, 3).applyMatrix4(turn);
    close(deformPoints(moved, points), oracle);
    expect(bent(moved)).toBe(true);
    expect(bent(resetLattice(moved))).toBe(false);
  });
  it("is the blend of the corners inside a 2×2×2 box, by an independent count", () => {
    const lattice = newLattice("ffd2", [0, 0, 0], [1, 1, 1]), corner = 7, lift: Vec3 = [0, 0.3, 0];
    const moved = movePoints(lattice, [corner], new THREE.Matrix4().makeTranslation(...lift).elements);
    const p: Vec3 = [0.25, 0.5, 0.75], [u, v, w] = p.map((value, axis) => (value - lattice.min[axis]) / (lattice.max[axis] - lattice.min[axis]));
    // The far corner pulls by the product of the three fractions.
    const out = deformPoints(moved, p);
    expect(out[1]).toBeCloseTo(p[1] + 0.3 * u * v * w, 6);
    expect(out[0]).toBeCloseTo(p[0], 6);
  });
  it("keeps a point of a B-spline box near its own place", () => {
    const lattice = newLattice("box", [0, 0, 0], [1, 1, 1], [10, 2, 2]), first = [0, 10, 20, 30];
    const moved = movePoints(lattice, first, new THREE.Matrix4().makeTranslation(0, 1, 0).elements);
    const far = deformPoints(moved, [0.9, 0.5, 0.5]), near = deformPoints(moved, [0.02, 0.5, 0.5]);
    expect(far[1]).toBeCloseTo(0.5, 9);
    expect(near[1]).toBeGreaterThan(0.6);
  });
  it("moves a point outside the box as the nearest point of its faces", () => {
    const lattice = newLattice("ffd2", [0, 0, 0], [1, 1, 1]), all = Array.from({ length: 8 }, (_, i) => i);
    const moved = movePoints(lattice, all, new THREE.Matrix4().makeTranslation(0, 2, 0).elements);
    close(deformPoints(moved, [5, 0.5, 0.5]), [5, 2.5, 0.5]);
  });
  it("does nothing while it is off", () => {
    const lattice = movePoints(newLattice("ffd3", [0, 0, 0], [1, 1, 1]), [13], new THREE.Matrix4().makeTranslation(0, 5, 0).elements), points = cloud();
    close(deformPoints({ ...lattice, on: false }, points), points);
  });
  it("starts again at rest with another kind", () => {
    const lattice = movePoints(newLattice("ffd3", [0, 0, 0], [1, 1, 1]), [13], new THREE.Matrix4().makeTranslation(0, 5, 0).elements), other = recount(lattice, "box", [2, 5, 3]);
    expect(other.count).toEqual([2, 5, 3]);
    expect(other.points).toEqual(restPoints(lattice.min, lattice.max, [2, 5, 3]));
    expect(restParameters(5)[0]).toBe(0);
  });
});

describe("splitting triangles before they bend", () => {
  it("makes four of each, sharing the middles with the neighbours", () => {
    const square = subdivide([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], [0, 1, 2, 0, 2, 3], [{ values: [0, 0, 1, 0, 1, 1, 0, 1], width: 2 }]);
    expect(square.index.length).toBe(8 * 3);
    // 4 corners and the middles of 5 sides, the diagonal counted once.
    expect(square.positions.length / 3).toBe(9);
    expect(square.extras[0].length).toBe(9 * 2);
    const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(square.positions, 3)).setIndex(new THREE.BufferAttribute(square.index, 1));
    let area = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let f = 0; f < square.index.length; f += 3) { a.fromBufferAttribute(geometry.getAttribute("position"), square.index[f]); b.fromBufferAttribute(geometry.getAttribute("position"), square.index[f + 1]); c.fromBufferAttribute(geometry.getAttribute("position"), square.index[f + 2]); area += new THREE.Triangle(a, b, c).getArea(); }
    expect(area).toBeCloseTo(1, 9);
  });
});

describe("a stored box", () => {
  it("is checked strictly, and kept by a scene", () => {
    const lattice = newLattice("ffd3", [0, 0, 0], [1, 1, 1]);
    expect(validLattice(lattice)).toBe(true);
    expect(validLattice({ ...lattice, points: lattice.points.slice(3) })).toBe(false);
    expect(validLattice({ ...lattice, count: [4, 3, 3] })).toBe(false);
    expect(validLattice({ ...lattice, max: [...lattice.min] })).toBe(false);
    expect(validLattice({ ...lattice, subdivide: 4 })).toBe(false);
    expect(validLattice({ ...lattice, extra: 1 })).toBe(false);
    const scene = { ...emptyScene(), nodes: [newNode("a", "A", { shape: { type: "box", size: [1, 1, 1], segments: [1, 1, 1] }, deform: lattice })] };
    expect(validScene(scene)).toBe(true);
    expect(validScene({ ...scene, nodes: [{ ...scene.nodes[0], deform: { ...lattice, on: "yes" } }] })).toBe(false);
  });
});
