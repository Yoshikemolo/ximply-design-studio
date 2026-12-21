import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { Region, areaPolygon, climb, combine, combineParts, nearestPoint, resolvePicks, topOf, topology } from "../src/select3d";
import { Scene3D, emptyScene, newNode } from "../src/scene3d";

/** Arm > Hand > Finger, a loose Ball, and a locked Base under a Lamp. */
function scene(): Scene3D {
  return { ...emptyScene(), nodes: [
    newNode("arm", "Arm"), newNode("hand", "Hand", { parent: "arm" }), newNode("finger", "Finger", { parent: "hand" }),
    newNode("ball", "Ball"), newNode("base", "Base", { locked: true }), newNode("lamp", "Lamp", { parent: "base" }),
  ] };
}
/** Three.js makes the shapes: an independent source of triangles and of the edges a viewer draws. */
function parts(geometry: THREE.BufferGeometry) {
  const edges = new THREE.EdgesGeometry(geometry, 30);
  return topology(geometry.getAttribute("position").array, geometry.index?.array ?? null, edges.getAttribute("position").array);
}

describe("choosing pieces by their links (SC-0185)", () => {
  it("takes the whole linked set with Select, as the page takes a whole group", () => {
    expect(topOf(scene(), "finger")).toBe("arm");
    expect(topOf(scene(), "ball")).toBe("ball");
    expect(resolvePicks(scene(), ["finger", "hand", "ball"], "object")).toEqual(["arm", "ball"]);
  });
  it("climbs one level of links with each press of Group selection on the same piece", () => {
    expect(climb(scene(), "finger", null)).toBe("finger");
    expect(climb(scene(), "finger", "finger")).toBe("hand");
    expect(climb(scene(), "finger", "hand")).toBe("arm");
    expect(climb(scene(), "finger", "arm")).toBe("arm");
    // A level that is not on the way up starts again from the piece itself.
    expect(climb(scene(), "finger", "ball")).toBe("finger");
  });
  it("never climbs into a locked piece", () => {
    expect(topOf(scene(), "lamp")).toBe("lamp");
    expect(climb(scene(), "lamp", "lamp")).toBe("lamp");
  });
  it("leaves an area in Group selection on the pieces it met", () => {
    expect(resolvePicks(scene(), ["finger", "ball"], "group")).toEqual(["finger", "ball"]);
  });
  it("replaces, adds, takes away and turns over, as Shift and Alt do on the page", () => {
    expect(combine(["a", "b"], ["c"], "set")).toEqual(["c"]);
    expect(combine(["a", "b"], ["b", "c"], "add")).toEqual(["a", "b", "c"]);
    expect(combine(["a", "b"], ["b", "c"], "remove")).toEqual(["a"]);
    expect(combine(["a", "b"], ["b", "c"], "toggle")).toEqual(["a", "c"]);
  });
  it("keeps chosen parts grouped by piece and kind, each once", () => {
    const one = { id: "p", kind: "face" as const, points: [0, 0, 0] }, two = { id: "p", kind: "face" as const, points: [1, 0, 0, 0, 0, 0.000001] };
    expect(combineParts([one], [two], "add")).toEqual([{ id: "p", kind: "face", points: [1, 0, 0, 0, 0, 0.000001] }]);
    expect(combineParts([one], [{ ...one }], "toggle")).toEqual([]);
    expect(combineParts([two], [one], "remove")).toEqual([{ id: "p", kind: "face", points: [1, 0, 0] }]);
  });
});

describe("areas dragged over the view", () => {
  const square = new Region(areaPolygon("rectangle", { x: 10, y: 10 }, { x: 20, y: 30 }));
  it("touch what crosses them, not only what lies inside", () => {
    expect(square.contains({ x: 15, y: 20 })).toBe(true);
    expect(square.touchesSegment({ x: 0, y: 20 }, { x: 40, y: 20 })).toBe(true);
    expect(square.touchesSegment({ x: 0, y: 0 }, { x: 5, y: 40 })).toBe(false);
    // A triangle around the whole area touches it though no corner or side of it is inside.
    expect(square.touchesTriangle({ x: -100, y: -100 }, { x: 200, y: 0 }, { x: 0, y: 200 })).toBe(true);
    expect(square.touchesTriangle({ x: 30, y: 30 }, { x: 40, y: 30 }, { x: 30, y: 40 })).toBe(false);
  });
  it("grow a circle from where the drag began, as on the page", () => {
    const circle = new Region(areaPolygon("ellipse", { x: 0, y: 0 }, { x: 10, y: 0 }));
    expect(circle.contains({ x: 0, y: 9.5 })).toBe(true);
    expect(circle.contains({ x: 8, y: 8 })).toBe(false);
  });
  it("follow the hand with the lasso", () => {
    const lasso = new Region(areaPolygon("lasso", { x: 0, y: 0 }, { x: 0, y: 0 }, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }]));
    expect(lasso.contains({ x: 2, y: 2 })).toBe(true);
    expect(lasso.contains({ x: 8, y: 8 })).toBe(false);
  });
  it("cover exactly the pixels whose centres are inside", () => {
    const spans = square.spans(100, 100), pixels = spans.reduce((sum, span) => sum + span.to - span.from + 1, 0);
    expect(pixels).toBe(10 * 20);
    expect(spans[0]).toEqual({ y: 10, from: 10, to: 19 });
    // Clipped by the view.
    expect(new Region(areaPolygon("rectangle", { x: -5, y: -5 }, { x: 5, y: 5 })).spans(100, 100).reduce((sum, span) => sum + span.to - span.from + 1, 0)).toBe(25);
  });
});

describe("faces, edges and corners of a piece", () => {
  it("finds the 6 faces, 12 edges and 8 corners of a box", () => {
    const box = parts(new THREE.BoxGeometry(1, 2, 3));
    expect(box.faces).toBe(6);
    expect(box.chains.length).toBe(12);
    expect(box.corners.length / 3).toBe(8);
    expect(box.cornerFaces.every((faces) => faces.size === 3)).toBe(true);
    expect(box.chainFaces.every((faces) => faces.size === 2)).toBe(true);
    // Each face is two triangles.
    expect(Array.from({ length: 6 }, (_, face) => box.faceOf.filter((f) => f === face).length)).toEqual([2, 2, 2, 2, 2, 2]);
  });
  it("finds the round side and the two caps of a cylinder, with circles for edges and no corners", () => {
    const can = parts(new THREE.CylinderGeometry(1, 1, 2, 32));
    expect(can.faces).toBe(3);
    expect(can.chains.length).toBe(2);
    expect(can.chains.every((chain) => chain.length === 32)).toBe(true);
    expect(can.corners.length).toBe(0);
  });
  it("takes a smooth ball as one face", () => {
    const ball = parts(new THREE.SphereGeometry(1, 24, 16));
    expect(ball.faces).toBe(1);
    expect(ball.chains.length).toBe(0);
  });
  it("names each face and edge by a point that finds it again", () => {
    const box = parts(new THREE.BoxGeometry(1, 1, 1));
    for (let face = 0; face < box.faces; face++) {
      const seed = box.faceSeeds.subarray(face * 3, face * 3 + 3);
      expect(nearestPoint(box.faceSeeds, seed[0], seed[1], seed[2])).toBe(face);
    }
    expect(nearestPoint(box.corners, 0.5, 0.5, 0.5, 1e-6)).toBeGreaterThanOrEqual(0);
    expect(nearestPoint(box.corners, 0.4, 0.5, 0.5, 1e-6)).toBe(-1);
  });
});
