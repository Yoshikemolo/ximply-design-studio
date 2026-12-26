import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { asPart, bodyShape, combineProblem, combinedPart, toolMatrix, withoutTools } from "../src/combine3d";
import { Feature3D, MAX_PART_DEPTH, featureMeshes, partMeshes, partSize } from "../src/part3d";
import { PRIMITIVES, Scene3D, Shape3D, emptyScene, newLight, newNode, pruneScene, validFeatures, validScene, worldMatrix } from "../src/scene3d";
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
    expect(bodyShape({ type: "sweep", path: [0, 0, 0, 0, 1, 0], radius: 0.1, section: [], segments: 8, sides: 8, closed: false })).toBe("mesh");
  });
  it("says why pieces cannot be combined", () => {
    const s = scene();
    expect(combineProblem(s, ["box"])?.text).toMatch(/two pieces/);
    expect(combineProblem(s, ["box", "lamp"])).toMatchObject({ text: expect.stringMatching(/solid pieces/), name: "Lamp" });
    expect(combineProblem(s, ["box", "floor"])).toMatchObject({ text: expect.stringMatching(/no inside/), name: "Floor" });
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
  it("keeps what a part, a drawing, a turned profile and a capsule are made of, as a target and as a tool", () => {
    const shapes: Shape3D[] = [
      { type: "extrude", outlines: [{ points: [0, 0, 1, 0, 0, 1], holes: [] }], depth: 1, bevel: 0, bevelSegments: 0 }, { type: "lathe", profile: [0.1, 0, 0.2, 1], segments: 32, angle: 360 }, structuredClone(PRIMITIVES.capsule),
    ];
    for (const shape of shapes) {
      const nodes = [newNode("a", "Piece", { shape }), newNode("b", "Block", { shape: structuredClone(PRIMITIVES.box) })], s = { ...emptyScene(), nodes };
      const never = () => { throw new Error("no mesh is needed"); };
      for (const ids of [["a", "b"], ["b", "a"]]) expect(validFeatures(combinedPart(s, ids, "union", makeId, never, "result")!.features)).toBe(true);
    }
    // One step can be changed later in the list, so it is not hidden inside a body.
    expect(asPart(newNode("a", "Leg", { shape: shapes[1] }), makeId, () => "", "r")!.features).toEqual([expect.objectContaining({ type: "revolve", name: "Leg", operation: "new" })]);
    expect(bodyShape({ ...shapes[0], bevel: 0.1, bevelSegments: 2 } as Shape3D)).toBe("mesh");
  });
  it("uses a part as a tool with its own steps up to its mark, or its last result when they are too deep", () => {
    const step = (id: string): Feature3D => ({ id, name: id, suppressed: false, type: "body", shape: { type: "mesh", mesh: `mesh-${id}` }, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], operation: "new" });
    const shape: Shape3D = { type: "part", features: [step("one"), step("two")], rollback: 1, mesh: "seen" };
    expect(bodyShape(shape)).toEqual({ type: "part", features: [step("one")] });
    let inside: Feature3D = step("one");
    for (let depth = 1; depth < MAX_PART_DEPTH; depth++) inside = { ...step("one"), shape: { type: "part", features: [inside] } } as Feature3D;
    expect(partSize([inside])).toEqual({ depth: MAX_PART_DEPTH, count: MAX_PART_DEPTH });
    expect(validFeatures([inside])).toBe(true);
    expect(validFeatures([{ ...step("x"), shape: { type: "part", features: [inside] } }])).toBe(false);
    expect(bodyShape({ type: "part", features: [inside], rollback: 1, mesh: "seen" })).toEqual({ type: "mesh", mesh: "seen" });
    // The meshes inside are kept while the part uses them.
    expect(featureMeshes([inside])).toEqual(["mesh-one"]);
    const mesh = (id: string) => ({ id, positions: "AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAA", indices: "AAAAAAEAAAACAAAA" }), part: Shape3D = { type: "part", features: [inside], rollback: 1, mesh: "seen" };
    expect(partMeshes(part as Extract<Shape3D, { type: "part" }>)).toEqual(["seen", "mesh-one"]);
    const s = { ...emptyScene(), nodes: [newNode("a", "A", { shape: part })], meshes: [mesh("seen"), mesh("mesh-one"), mesh("other")] };
    expect(pruneScene(s).meshes.map((item) => item.id)).toEqual(["seen", "mesh-one"]);
    expect(validScene(pruneScene(s))).toBe(true);
    expect(validScene({ ...s, meshes: [mesh("seen")] })).toBe(false);
  });
  it("checks the steps of a part inside another as strictly as its own", () => {
    const inner = (features: unknown) => [{ id: "a", name: "A", suppressed: false, type: "body", shape: { type: "part", features }, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], operation: "new" }];
    const box = { id: "b", name: "B", suppressed: false, type: "body", shape: { type: "box", size: [1, 1, 1] }, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], operation: "new" };
    expect(validFeatures(inner([box]))).toBe(true);
    for (const wrong of [[], "none", [box, box], [{ ...box, extra: 1 }], [{ ...box, shape: { type: "box", size: [1, 1] } }], [{ id: "f", name: "F", suppressed: false, type: "fillet", edges: { kind: "feature", feature: "b" }, radius: 1 }, box]]) expect(validFeatures(inner(wrong))).toBe(false);
  });
  it("links what hung from a tool to the target, and the target above the tool, all in their places", () => {
    const s: Scene3D = { ...emptyScene(), nodes: [
      newNode("root", "Root", { position: [1, 0, 0] }), newNode("base", "Base", { parent: "root", shape: structuredClone(PRIMITIVES.box), rotation: quatFromDegrees([0, 40, 0]), position: [0, 1, 0] }),
      newNode("leg", "Leg", { parent: "base", shape: structuredClone(PRIMITIVES.cylinder), position: [0, 1, 0], scale: [2, 2, 2] }), newNode("top", "Top", { parent: "leg", shape: structuredClone(PRIMITIVES.box), position: [0, 0.5, 0], rotation: quatFromDegrees([10, 0, 0]) }),
      newNode("badge", "Badge", { parent: "top", position: [0.2, 0.3, 0] }),
    ] };
    const links = (ids: string[]) => {
      const next = withoutTools(s, ids)!;
      for (const node of next.nodes) worldMatrix(next, node.id).forEach((value, i) => expect(value).toBeCloseTo(worldMatrix(s, node.id)[i], 9));
      expect(validScene(next)).toBe(true);
      expect(combineProblem(s, ids)).toBeNull();
      return Object.fromEntries(next.nodes.map((node) => [node.id, node.parent]));
    };
    expect(links(["leg", "top"])).toEqual({ root: null, base: "root", leg: "base", badge: "leg" });
    expect(links(["top", "base"])).toEqual({ root: null, leg: "root", top: "leg", badge: "top" });
    expect(links(["top", "leg", "base"])).toEqual({ root: null, top: "root", badge: "top" });
    expect(links(["base", "leg"])).toEqual({ root: null, base: "root", top: "base", badge: "top" });
    // Under a stretched piece a turned one is slanted, which a place of its own cannot keep.
    const slanted = { ...s, nodes: s.nodes.map((node) => (node.id === "leg" ? { ...node, scale: [2, 1, 1] as [number, number, number] } : node)) };
    slanted.nodes[3] = { ...slanted.nodes[3], rotation: quatFromDegrees([0, 0, 30]) };
    expect(withoutTools(slanted, ["base", "leg"])).toBeNull();
    expect(combineProblem(slanted, ["base", "leg"])).toMatchObject({ text: expect.stringMatching(/unlink/), name: "Leg" });
  });
});
