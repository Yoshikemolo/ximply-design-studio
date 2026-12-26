import { describe, expect, it } from "vitest";
import { closedSurfaces } from "../src/solid-mesh3d";

/** What triangles enclose (SC-0175), measured by the divergence theorem over the surfaces found. */
const corners = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1];
const faces = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
const turned = (list: number[], which: (face: number) => boolean) => list.map((value, i) => (which(Math.floor(i / 3)) ? list[i - (i % 3) + [0, 2, 1][i % 3]] : value));
const moved = (x: number, y = 0, z = 0, size = 1) => corners.map((value, i) => value * size + [x, y, z][i % 3]);
const later = (list: number[], by: number) => list.map((value) => value + by);
function measured(positions: number[], indices: number[], least?: number): { volume: number; cavity: boolean }[] | null {
  const closed = closedSurfaces(positions, indices, least);
  return closed && closed.surfaces.map(({ triangles, mates, cavity }) => {
    let volume = 0;
    const p = (corner: number) => [0, 1, 2].map((axis) => closed.points[corner * 3 + axis]);
    for (let i = 0; i < triangles.length; i += 3) {
      const [a, b, c] = [p(triangles[i]), p(triangles[i + 1]), p(triangles[i + 2])];
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    // Sides that meet name each other, run between the same corners and go opposite ways.
    const end = (side: number) => triangles[side % 3 === 2 ? side - 2 : side + 1];
    mates.forEach((mate, side) => { expect(mates[mate]).toBe(side); expect([triangles[mate], end(mate)]).toEqual([end(side), triangles[side]]); });
    return { volume: Math.round(volume * 1e6) / 1e6, cavity };
  });
}
const one = [{ volume: 1, cavity: false }];

describe("closed surfaces of a mesh", () => {
  it("finds a cube whichever way its faces are wound", () => {
    expect(measured(corners, faces)).toEqual(one);
    expect(measured(corners, turned(faces, () => true))).toEqual(one);
    expect(measured(corners, turned(faces, (face) => face % 3 === 0))).toEqual(one);
  });
  it("joins the corners each face keeps for itself, though rounding moved them a little", () => {
    const own = faces.flatMap((corner, i) => [0, 1, 2].map((axis) => corners[corner * 3 + axis] + ((i + axis) % 3 - 1) * 2e-7));
    const found = measured(own, faces.map((_, i) => i))!;
    expect(found).toHaveLength(1);
    expect(found[0].volume).toBeCloseTo(1, 5);
  });
  it("drops triangles without an area and repeated ones", () => {
    expect(measured([...corners, 0.5, 0, 0], [...faces, 0, 8, 1, 2, 2, 3, ...faces.slice(0, 3)])).toEqual(one);
  });
  it("splits a side that passes through the corner of its neighbours", () => {
    // The top is drawn with a corner in the middle of one side that the wall beside it does not have.
    const top = [4, 5, 8, 4, 8, 6];
    expect(measured([...corners, 1, 0.5, 1], [...faces.slice(0, 6), ...top, ...faces.slice(9)])).toEqual(one);
  });
  it("tells bodies side by side from a cavity, and a body inside another from one", () => {
    expect(measured([...corners, ...moved(2)], [...faces, ...later(faces, 8)])).toEqual([...one, ...one]);
    const small = moved(0.25, 0.25, 0.25, 0.5);
    expect(measured([...corners, ...small], [...faces, ...later(turned(faces, () => true), 8)])).toEqual([...one, { volume: 0.125, cavity: true }]);
    expect(measured([...corners, ...small], [...faces, ...later(faces, 8)])).toEqual([...one, { volume: 0.125, cavity: false }]);
  });
  it("tells apart two cubes that share an edge, and joins two that share a face", () => {
    expect(measured([...corners, ...moved(1, 1)], [...faces, ...later(faces, 8)])).toEqual([...one, ...one]);
    // The shared face is cut along one diagonal by both, so its triangles lie back to back and go.
    const mirrored = corners.map((value, i) => (i % 3 ? value : 2 - value));
    expect(measured([...corners, ...mirrored], [...faces, ...later(turned(faces, () => true), 8)])).toEqual([{ volume: 2, cavity: false }]);
  });
  it("refuses what is open or encloses nothing", () => {
    expect(measured(corners, faces.slice(6))).toBeNull();
    expect(measured(corners, faces.slice(3))).toBeNull();
    expect(measured(corners, faces.slice(0, 6))).toBeNull();
    expect(measured(corners, [...faces.slice(0, 6), ...turned(faces.slice(0, 6), () => true)])).toBeNull();
    expect(measured([1, 1, 1, 1, 1, 1, 1, 1, 1], [0, 1, 2])).toBeNull();
    expect(measured(corners, faces, 2)).toBeNull();
  });
});
