import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { asPart, bodyShape, combineProblem, combinedPart, toolMatrix } from "../src/combine3d";
import { PRIMITIVES, Scene3D, emptyScene, newLight, newNode, validScene } from "../src/scene3d";
import { quatFromDegrees } from "../src/space3d";

/** Combining pieces into parts (SC-0175), with Three.js as the oracle for places. */
let next = 0;
const makeId = () => `f${++next}`;
function scene(): Scene3D {
  return {
    ...emptyScene(),
    nodes: [
      newNode("box", "Box", { shape: structuredClone(PRIMITIVES.box), position: [0, 0.5, 0], pivot: [0, -0.5, 0] }),
      newNode("ball", "Ball", { shape: structuredClone(PRIMITIVES.sphere), position: [0.4, 0.9, 0.1], rotation: quatFromDegrees([0, 30, 0]), scale: [2, 2, 2] }),
      newNode("lamp", "Lamp", { light: newLight("point") }),
      newNode("floor", "Floor", { shape: structuredClone(PRIMITIVES.plane) }),
    ],
  };
}
const place = (node: { position: number[]; rotation: number[]; scale: number[]; pivot: number[] }) =>
  new THREE.Matrix4().compose(new THREE.Vector3(...node.position), new THREE.Quaternion(...node.rotation), new THREE.Vector3(...node.scale)).multiply(new THREE.Matrix4().makeTranslation(-node.pivot[0], -node.pivot[1], -node.pivot[2]));

describe("combining pieces", () => {
  it("places a tool in the shape of the target as Three.js does", () => {
    const s = scene(), [box, ball] = s.nodes, matrix = toolMatrix(s, box, ball)!;
    const oracle = place(box).invert().multiply(place(ball)).toArray();
    matrix.forEach((value, index) => expect(value).toBeCloseTo(oracle[index], 9));
  });
  it("turns primitives into exact bodies and others into meshes", () => {
    expect(bodyShape(PRIMITIVES.cylinder)).toEqual({ type: "cylinder", radius: 0.5, height: 1 });
    expect(bodyShape({ type: "cylinder", top: 0.1, bottom: 0.4, height: 1, segments: 8, open: false })).toEqual({ type: "cone", bottom: 0.4, top: 0.1, height: 1 });
    expect(bodyShape({ type: "cylinder", top: 0.3, bottom: 0.3, height: 2, segments: 8, open: false })).toEqual({ type: "cylinder", radius: 0.3, height: 2 });
    expect(bodyShape({ type: "icoSphere", radius: 2, detail: 1 })).toEqual({ type: "sphere", radius: 2 });
    expect(bodyShape(PRIMITIVES.plane)).toBeNull();
    expect(bodyShape(PRIMITIVES.capsule)).toBe("mesh");
  });
  it("says why pieces cannot be combined", () => {
    const s = scene();
    expect(combineProblem(s, ["box"])).toMatch(/two pieces/);
    expect(combineProblem(s, ["box", "lamp"])).toMatch(/solid pieces/);
    expect(combineProblem(s, ["box", "floor"])).toMatch(/no inside/);
    expect(combineProblem(s, ["box", "ball"])).toBeNull();
  });
  it("makes a part of the target and one body for each tool, which a scene accepts", () => {
    const s = scene(), part = combinedPart(s, ["box", "ball"], "subtract", makeId, () => "never", "result")!;
    expect(part.features.map((feature) => [feature.type, "operation" in feature ? feature.operation : ""])).toEqual([["body", "new"], ["body", "remove"]]);
    expect(part.rollback).toBe(2);
    const mesh = { id: "result", positions: "AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAA", indices: "AAAAAAEAAAACAAAA" };
    const next = { ...s, meshes: [mesh], nodes: s.nodes.filter((node) => node.id !== "ball").map((node) => (node.id === "box" ? { ...node, shape: part } : node)) };
    expect(validScene(next)).toBe(true);
    const again = asPart({ ...s.nodes[0], shape: part }, makeId, () => "never", "result 2")!;
    expect(again.features).toHaveLength(2);
  });
});
