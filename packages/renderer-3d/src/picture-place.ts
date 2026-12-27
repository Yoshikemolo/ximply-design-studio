import * as THREE from 'three';
import type { Quat, Vec3 } from '../../domain/src/scene3d';

/** Where a picture goes in a scene, how it is turned, its longest side and the side others go to. */
export interface PicturePlace { point: Vec3; rotation: Quat; right: Vec3; size: number; /** Its lower side is at the point, not its middle. */ stands: boolean }

/** The nearest of 1, 2 and 5 times a power of ten that is not larger. */
export function roundSize(value: number): number {
  const ten = 10 ** Math.floor(Math.log10(Math.max(1e-6, value))), times = value / ten;
  return Number(((times >= 5 ? 5 : times >= 2 ? 2 : 1) * ten).toPrecision(6));
}
/**
 * A picture looks along the axis nearest to the one it is seen from, so that it is never seen by its
 * edge. It stands on the ground under the pointer, and where the ground is not seen, or is far away,
 * it goes to the upright plane through the middle of the view. Seen from above it lies on the ground.
 */
export function placePicture(ray: THREE.Ray, target: THREE.Vector3, looking: THREE.Vector3, distance: number, tall: number): PicturePlace {
  const back = looking.clone().normalize().negate(), size = roundSize(tall / 2), lies = Math.abs(back.y) > 0.9;
  const face = lies ? new THREE.Vector3(0, Math.sign(back.y), 0) : Math.abs(back.x) > Math.abs(back.z) + 1e-6 ? new THREE.Vector3(Math.sign(back.x), 0, 0) : new THREE.Vector3(0, 0, back.z < 0 ? -1 : 1);
  const turn = lies ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (-face.y * Math.PI) / 2) : new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(face.x, face.z));
  const meets = (plane: THREE.Plane) => ray.intersectPlane(plane, new THREE.Vector3()), ground = meets(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0));
  const near = ground && ground.distanceTo(ray.origin) <= 3 * distance ? ground : null, stands = !lies && !!near;
  const point = near ?? meets(new THREE.Plane().setFromNormalAndCoplanarPoint(face, target)) ?? target.clone(), tidy = (v: THREE.Vector3): Vec3 => v.toArray().map((n) => Number((Math.round(n * 1e4) / 1e4).toFixed(4)) + 0) as unknown as Vec3;
  return { point: tidy(point), rotation: turn.toArray() as Quat, right: tidy(new THREE.Vector3(1, 0, 0).applyQuaternion(turn)), size, stands };
}
