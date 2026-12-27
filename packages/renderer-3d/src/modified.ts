import * as THREE from 'three';
import { type ModifierOptions, acting } from '../../domain/src/modifiers3d';
import { PolyError, type PolyMesh, drawn, fromTriangles } from '../../domain/src/polymesh3d';
import { readPolygons } from '../../domain/src/polymesh-store3d';
import { remesh } from '../../domain/src/remesh3d';
import type { Mesh3D, Node3D } from '../../domain/src/scene3d';

/**
 * What the modifiers of a piece make (SC-0193). Each step is kept while its source lives, so moving
 * a piece, turning a modifier off or changing the last one does not work the others out again, and
 * a result that a worker made can be handed over.
 */
interface Step { mesh: PolyMesh; why: string; geometry?: { positions: Float32Array; normals: Float32Array; indices: Uint32Array } }
const KEPT = 24, steps = new WeakMap<object, Map<string, Step>>();
type Source = Pick<Node3D, 'shape' | 'deform' | 'modifiers'>;
const sourceOf = (node: Source, meshes: readonly Mesh3D[]): object => { const shape = node.shape!; return (shape.type === 'mesh' || shape.type === 'part') ? meshes.find((mesh) => mesh.id === shape.mesh) ?? shape : shape; };
const start = (node: Source) => (node.deform?.on ? JSON.stringify(node.deform) : '');
const named = (from: string, options: readonly ModifierOptions[]) => options.reduce((key, item) => `${key}|${JSON.stringify(item)}`, from);
function keep(source: object, key: string, step: Step): Step {
  let known = steps.get(source);
  if (!known) steps.set(source, (known = new Map()));
  known.delete(key);
  known.set(key, step);
  if (known.size > KEPT) known.delete(known.keys().next().value!);
  return step;
}
/** The piece as points and faces after some modifiers. One that cannot act is left out, and says why. */
function after(node: Source, meshes: readonly Mesh3D[], options: readonly ModifierOptions[], unmodified: () => THREE.BufferGeometry): Step {
  const source = sourceOf(node, meshes), key = named(start(node), options), known = steps.get(source)?.get(key);
  if (known) return keep(source, key, known);
  if (!options.length) {
    const stored = node.shape!.type === 'mesh' && !node.deform?.on ? (source as Mesh3D).polygons : undefined;
    if (stored) return keep(source, key, { mesh: readPolygons(stored), why: '' });
    const geometry = unmodified(), position = geometry.getAttribute('position'), index = geometry.index?.array ?? Uint32Array.from({ length: position.count }, (_, i) => i);
    const mesh = fromTriangles(position.array, index);
    geometry.dispose();
    return keep(source, key, { mesh, why: '' });
  }
  const before = after(node, meshes, options.slice(0, -1), unmodified);
  if (!before.mesh.faces.length) return keep(source, key, { mesh: before.mesh, why: '' });
  try { return keep(source, key, { mesh: remesh(before.mesh, options.at(-1)!), why: '' }); }
  catch (error) {
    if (!(error instanceof PolyError)) throw error;
    return keep(source, key, { mesh: before.mesh, why: error.message });
  }
}
export function modifiedMesh(node: Source, meshes: readonly Mesh3D[], options: readonly ModifierOptions[], unmodified: () => THREE.BufferGeometry): { mesh: PolyMesh; why: string } { return after(node, meshes, options, unmodified); }
/** Hands over what a worker made, so that the views do not work it out again. */
export function rememberModified(node: Source, meshes: readonly Mesh3D[], options: readonly ModifierOptions[], mesh: PolyMesh): void { keep(sourceOf(node, meshes), named(start(node), options), { mesh, why: '' }); }
/** The geometry that draws the piece with its modifiers, or null when none acts. */
export function modifiedGeometry(node: Source, meshes: readonly Mesh3D[], final: boolean, unmodified: () => THREE.BufferGeometry): THREE.BufferGeometry | null {
  const options = acting(node.modifiers, final);
  if (!options.length) return null;
  const step = after(node, meshes, options, unmodified), made = (step.geometry ??= drawn(step.mesh)), geometry = new THREE.BufferGeometry();
  // The caller moves the corners: what is kept stays as it was.
  geometry.setAttribute('position', new THREE.BufferAttribute(made.positions.slice(), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(made.normals.slice(), 3));
  return geometry.setIndex(new THREE.BufferAttribute(made.indices, 1));
}
