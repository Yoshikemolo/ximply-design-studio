import type * as THREE from 'three';
import { acting } from '../../domain/src/modifiers3d';
import type { Mesh3D, Node3D } from '../../domain/src/scene3d';
import { nodeGeometry } from './geometry';

/**
 * One geometry for every view and every equal piece (SC-0195). Building it is the slow part of
 * showing a piece, so four views, copies of a piece and undoing a change take the one already made.
 * Those nobody shows wait a while, up to a limit of corners. What is taken here is never changed.
 */
interface Kept { geometry: THREE.BufferGeometry; users: number; corners: number }
type Source = Pick<Node3D, 'shape' | 'pivot' | 'smooth' | 'deform' | 'modifiers'>;
const MAX_IDLE = 32, MAX_CORNERS = 1_000_000;
const kept = new Map<string, Kept>(), names = new WeakMap<THREE.BufferGeometry, string>(), idle = new Set<string>();
const numbers = new WeakMap<object, number>(), texts = new WeakMap<object, string>();
let count = 0;
/** Stored scenes are never changed in place, so an object has one number and one text. */
const numberOf = (item: object) => { let known = numbers.get(item); if (!known) numbers.set(item, (known = ++count)); return known; };
const textOf = (item: object) => { let known = texts.get(item); if (known === undefined) texts.set(item, (known = JSON.stringify(item))); return known; };
function nameOf(node: Source, meshes: readonly Mesh3D[], final: boolean): string {
  const shape = node.shape!, mesh = shape.type === 'mesh' || shape.type === 'part' ? meshes.find((item) => item.id === shape.mesh) : undefined;
  return [mesh ? numberOf(mesh) : '', textOf(shape), node.pivot.join(), node.smooth !== false, node.deform ? textOf(node.deform) : '', JSON.stringify(acting(node.modifiers, final))].join('|');
}
export function takeGeometry(node: Source, meshes: readonly Mesh3D[], final = false): THREE.BufferGeometry {
  const name = nameOf(node, meshes, final);
  let item = kept.get(name);
  if (!item) {
    const geometry = nodeGeometry(node, meshes, final);
    kept.set(name, (item = { geometry, users: 0, corners: geometry.getAttribute('position')?.count ?? 0 }));
    names.set(geometry, name);
  }
  idle.delete(name);
  item.users++;
  return item.geometry;
}
/** Gives back what was taken; a geometry of another origin is simply freed. */
export function freeGeometry(geometry: THREE.BufferGeometry): void {
  const name = names.get(geometry), item = name === undefined ? undefined : kept.get(name);
  if (!item) { geometry.dispose(); return; }
  if (--item.users > 0) return;
  idle.add(name!);
  let corners = 0;
  for (const waiting of idle) corners += kept.get(waiting)!.corners;
  for (const waiting of idle) {
    if (idle.size <= MAX_IDLE && corners <= MAX_CORNERS) break;
    const old = kept.get(waiting)!;
    corners -= old.corners;
    idle.delete(waiting); kept.delete(waiting); names.delete(old.geometry);
    old.geometry.dispose();
  }
}
export const sharedGeometries = () => ({ kept: kept.size, idle: idle.size });
