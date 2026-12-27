import type { Scene3D, Vec3, View3D } from '../../domain/src/scene3d';
import { SceneCamera, Stage } from './stage';
import * as THREE from 'three';

/** From where each cell of the sheet looks, in the order the skills name them (SC-0197). */
const CELLS: readonly Vec3[] = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0], [0, 1, 0.0001], [0.62, 0.35, 1]];
export const SHEET_CELL = 512;
/** What was built seen from its sides, in one picture, for whoever has to correct it. */
export async function viewSheet(scene: Scene3D, camera = new SceneCamera()): Promise<string> {
  const stage = new Stage();
  stage.update(scene);
  stage.root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(stage.root), centre = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  stage.dispose();
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d')!;
  canvas.width = SHEET_CELL * 3; canvas.height = SHEET_CELL * 2;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const reach = Math.max(size.x, size.y, size.z, 1e-3) * 1.1, fov = 30, away = reach / 2 / Math.tan((fov * Math.PI) / 360);
  try {
    for (const [index, from] of CELLS.entries()) {
      const flat = index < 5, long = Math.hypot(...from), far = flat ? away : size.length() / 2 / Math.sin((fov * Math.PI) / 360);
      const view: View3D = { position: from.map((value, axis) => centre.getComponent(axis) + (value / long) * far) as Vec3, target: centre.toArray(), fov, orthographic: flat, camera: null };
      const source = await camera.picture({ ...scene, view, world: { ...scene.world, background: null, effects: undefined }, layout: { split: 'single', main: 0, panes: [{ name: 'Sheet', view, shading: 'material' }] } }, SHEET_CELL, SHEET_CELL);
      const image = new Image();
      image.src = source;
      await image.decode();
      context.drawImage(image, (index % 3) * SHEET_CELL, Math.floor(index / 3) * SHEET_CELL);
    }
  } finally { camera.dispose(); }
  return canvas.toDataURL('image/png');
}
