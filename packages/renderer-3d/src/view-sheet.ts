import { type Station, viewFrom } from '../../domain/src/project3d';
import type { Scene3D, Vec3, View3D } from '../../domain/src/scene3d';
import { SceneCamera, Stage } from './stage';
import * as THREE from 'three';

/** From where each cell of the sheet looks, in the order the skills name them (SC-0197). */
const CELLS: readonly Vec3[] = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0], [0, 1, 0.0001], [0.62, 0.35, 1]];
export const SHEET_CELL = 512;
/** A box of the scene and from where it is looked at. */
export interface Shot { low: Vec3; high: Vec3; from: Vec3; /** Without perspective, as the straight sides always are. */ flat?: boolean; /** From exactly where a camera near it is. */ station?: Station }
/** A part of the scene from its six sides, as the whole is seen. */
export const shotsAround = (low: Vec3, high: Vec3): Shot[] => CELLS.map((from) => ({ low, high, from }));
/** What was built from its sides, the last of them the view of the picture if it has one, or up to six parts of it, in one picture, for whoever has to correct it. */
export async function viewSheet(scene: Scene3D, shots?: readonly Shot[], view?: Pick<Shot, 'from' | 'station'>, camera = new SceneCamera()): Promise<string> {
  const stage = new Stage();
  stage.update(scene);
  stage.root.updateMatrixWorld(true);
  const all = new THREE.Box3().setFromObject(stage.root);
  stage.dispose();
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d')!, fov = 30;
  canvas.width = SHEET_CELL * 3; canvas.height = SHEET_CELL * 2;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  try {
    for (const [index, { low, high, from, flat: asked, station }] of (shots ?? shotsAround(all.min.toArray(), all.max.toArray()).map((shot, at) => (at === 5 && view ? { ...shot, ...view, flat: !view.station } : shot))).slice(0, CELLS.length).entries()) {
      const box = new THREE.Box3(new THREE.Vector3(...low), new THREE.Vector3(...high)), centre = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
      const reach = Math.max(size.x, size.y, size.z, 1e-3) * 1.1, long = Math.hypot(...from), flat = !station && (asked || from.filter((value) => Math.abs(value) > long * 0.01).length === 1);
      const far = flat ? reach / 2 / Math.tan((fov * Math.PI) / 360) : Math.max(size.length(), 1e-3) / 2 / Math.sin((fov * Math.PI) / 360);
      const view: View3D = station ? viewFrom(station, from, reach) : { position: from.map((value, axis) => centre.getComponent(axis) + (value / long) * far) as Vec3, target: centre.toArray(), fov, orthographic: flat, camera: null };
      const source = await camera.picture({ ...scene, view, world: { ...scene.world, background: null, effects: undefined }, layout: { split: 'single', main: 0, panes: [{ name: 'Sheet', view, shading: scene.nodes.some((node) => node.light) ? 'rendered' : 'material' }] } }, SHEET_CELL, SHEET_CELL);
      const image = new Image();
      image.src = source;
      await image.decode();
      context.drawImage(image, (index % 3) * SHEET_CELL, Math.floor(index / 3) * SHEET_CELL);
    }
  } finally { camera.dispose(); }
  return canvas.toDataURL('image/png');
}
