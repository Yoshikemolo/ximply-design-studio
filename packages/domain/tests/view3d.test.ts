import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { View3D } from "../src/scene3d";
import { axisView, orbitView, viewAngles, viewAxes, viewAt } from "../src/view3d";

/** The navigation gizmo of a 3D object (SC-0172), checked against the cameras of Three.js. */
const view = (position: [number, number, number], target: [number, number, number] = [0, 0, 0]): View3D => ({ position, target, fov: 40, orthographic: false, camera: "camera" });
const distance = (v: View3D) => Math.hypot(v.position[0] - v.target[0], v.position[1] - v.target[1], v.position[2] - v.target[2]);

describe("turning the point of view", () => {
  it("reads and writes the angles about the target", () => {
    const start = view([3, 4, 5], [1, 1, 1]), angles = viewAngles(start), again = viewAt(start, angles.yaw, angles.pitch);
    again.position.forEach((value, index) => expect(value).toBeCloseTo(start.position[index], 9));
  });

  it("keeps the distance and the target, and leaves the camera of the scene", () => {
    const start = view([0, 1, 4], [0, 0.5, 0]), turned = orbitView(start, 70, 20);
    expect(distance(turned)).toBeCloseTo(distance(start), 9);
    expect(turned.target).toEqual(start.target);
    expect(turned.camera).toBeNull();
    expect(viewAngles(turned).yaw).toBeCloseTo(70, 9);
  });

  it("never looks straight down, where the turn about the upright axis would be lost", () => {
    expect(viewAngles(orbitView(view([0, 0, 5]), 0, 400)).pitch).toBeCloseTo(89.9, 9);
    expect(viewAngles(orbitView(view([0, 0, 5]), 0, -400)).pitch).toBeCloseTo(-89.9, 9);
  });

  it("looks along an axis from its side", () => {
    const start = view([2, 2, 2]);
    expect(axisView(start, "x").position.map((v) => +v.toFixed(9))).toEqual([+distance(start).toFixed(9), 0, 0]);
    expect(axisView(start, "-z").position[2]).toBeCloseTo(-distance(start), 9);
    expect(axisView(start, "y").position[1]).toBeGreaterThan(distance(start) * 0.999);
  });

  it("draws the axes where a Three.js camera at the same view projects them", () => {
    const start = view([3, 2, 4], [0.5, 0.2, 0]), camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
    camera.position.set(...start.position);
    camera.lookAt(new THREE.Vector3(...start.target));
    camera.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1), back = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2);
    for (const item of viewAxes(start)) {
      const sign = item.axis.startsWith("-") ? -1 : 1, axis = new THREE.Vector3(...({ x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } as const)[item.axis.replace("-", "") as "x"]).multiplyScalar(sign);
      expect(item.x).toBeCloseTo(axis.dot(right), 9);
      expect(item.y).toBeCloseTo(-axis.dot(up), 9);
      expect(item.depth).toBeCloseTo(-axis.dot(back), 9);
    }
    // The farthest come first, so the nearest are drawn over them.
    const depths = viewAxes(start).map((item) => item.depth);
    expect(depths).toEqual([...depths].sort((a, b) => b - a));
  });
});
