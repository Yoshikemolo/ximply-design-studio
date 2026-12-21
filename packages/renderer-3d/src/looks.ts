import * as THREE from 'three';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import type { Pass } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { Effects3D } from '../../domain/src/scene3d';

/** What the views and the picture of the page share to draw a scene in its line and plain modes. */
/** A grey ball lit from above on the left, which shades solid pieces without any light. */
export function matcap(): THREE.Texture {
  const size = 128, data = new Uint8Array(size * size * 4), light = new THREE.Vector3(-0.45, 0.65, 0.62).normalize(), normal = new THREE.Vector3();
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x / (size - 1)) * 2 - 1, v = (y / (size - 1)) * 2 - 1, r = Math.min(1, u * u + v * v);
    normal.set(u, v, Math.sqrt(1 - r));
    const lit = 70 + 150 * Math.max(0, normal.dot(light)) + 30 * Math.max(0, normal.z) + 25 * (1 - normal.z) ** 3;
    data.set([lit, lit, Math.min(255, lit * 1.04), 255], (y * size + x) * 4);
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
/**
 * The faces of a geometry and which share each edge, with corners welded by position, so that
 * the silhouette is found quickly each frame: edges between a face that looks at the eye and
 * one that looks away, or edges that only one face has.
 */
export interface FaceGraph { silhouette(eye: THREE.Vector3 | null, ahead: THREE.Vector3): number[] }
export function faceGraph(geometry: THREE.BufferGeometry): FaceGraph {
  const position = geometry.getAttribute('position'), index = geometry.index, count = index ? index.count : position.count;
  const key = (i: number) => `${Math.round(position.getX(i) * 1e5)},${Math.round(position.getY(i) * 1e5)},${Math.round(position.getZ(i) * 1e5)}`;
  const weld = new Map<string, number>(), corner: number[] = [], points: number[] = [];
  for (let i = 0; i < position.count; i++) {
    const name = key(i);
    if (!weld.has(name)) { weld.set(name, points.length / 3); points.push(position.getX(i), position.getY(i), position.getZ(i)); }
    corner.push(weld.get(name)!);
  }
  const faces = Math.floor(count / 3), normals = new Float32Array(faces * 3), middles = new Float32Array(faces * 3), edges = new Map<string, number[]>();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let f = 0; f < faces; f++) {
    const ids = [0, 1, 2].map((k) => corner[index ? index.getX(f * 3 + k) : f * 3 + k]);
    a.fromArray(points, ids[0] * 3); b.fromArray(points, ids[1] * 3); c.fromArray(points, ids[2] * 3);
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    normals.set([n.x, n.y, n.z], f * 3);
    middles.set([(a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3], f * 3);
    for (const [p, q] of [[ids[0], ids[1]], [ids[1], ids[2]], [ids[2], ids[0]]]) { if (p === q) continue; const name = p < q ? `${p}:${q}` : `${q}:${p}`; edges.set(name, [...(edges.get(name) ?? []), f]); }
  }
  const list = [...edges.entries()].map(([name, owners]) => { const [p, q] = name.split(':').map(Number); return { p, q, owners }; });
  return {
    silhouette(eye, ahead) {
      const facing = (f: number) => {
        const nx = normals[f * 3], ny = normals[f * 3 + 1], nz = normals[f * 3 + 2];
        // Seen from a point, a face looks at it when its normal points to the eye; without perspective, against the view.
        return eye ? nx * (eye.x - middles[f * 3]) + ny * (eye.y - middles[f * 3 + 1]) + nz * (eye.z - middles[f * 3 + 2]) > 0 : nx * -ahead.x + ny * -ahead.y + nz * -ahead.z > 0;
      };
      const out: number[] = [];
      for (const { p, q, owners } of list) {
        if (owners.length === 2 && facing(owners[0]) === facing(owners[1])) continue;
        if (owners.length > 2) continue;
        out.push(points[p * 3], points[p * 3 + 1], points[p * 3 + 2], points[q * 3], points[q * 3 + 1], points[q * 3 + 2]);
      }
      return out;
    },
  };
}

/**
 * The passes of the rendered look, in order (SC-0179): darkness where surfaces meet, a glow
 * around what is brighter than white, and a focus that blurs what is nearer or farther.
 * Passes whose strength is nothing are left out.
 */
export function effectPasses(scene: THREE.Scene, camera: THREE.Camera, width: number, height: number, effects: Effects3D): Pass[] {
  const passes: Pass[] = [];
  if (effects.occlusion > 0) {
    const occlusion = new GTAOPass(scene, camera, width, height);
    occlusion.blendIntensity = effects.occlusion;
    passes.push(occlusion);
  }
  // Only what is brighter than white glows, as a lamp or a glowing material, not a lit surface.
  if (effects.bloom > 0) passes.push(new UnrealBloomPass(new THREE.Vector2(width, height), effects.bloom * 0.45, 0.18, 1.05));
  if (effects.focus > 0 && effects.blur > 0) passes.push(new BokehPass(scene, camera, { focus: effects.focus, aperture: effects.blur * 0.02, maxblur: effects.blur * 0.02 }));
  // Passes draw to targets without the smoothing of the screen, so edges are smoothed again (SC-0183).
  if (passes.length) { const smooth = new SMAAPass(); smooth.setSize(width, height); passes.push(smooth); }
  return passes;
}
