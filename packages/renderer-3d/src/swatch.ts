import * as THREE from 'three';
import { type Material3D, type Scene3D, type Texture3D, emptyScene, newMaterial, newNode } from '../../domain/src/scene3d';
import { SceneCamera } from './stage';
import { compiledGraph } from './surface-shader';

/** Raised when the ball, its light or how materials are drawn changes: pictures kept before are made again. */
const LOOK = 1;
/** A short number for a long text, to know whether a kept picture is still of the same material. */
export function stampOf(text: string): string {
  let a = 0x811c9dc5, b = 5381;
  for (let i = 0; i < text.length; i++) { const code = text.charCodeAt(i); a = Math.imul(a ^ code, 0x01000193); b = (Math.imul(b, 33) + code) | 0; }
  return `${LOOK}-${THREE.REVISION}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
export interface Shelf { read(name: string, stamp: string): Promise<string | null>; write(name: string, stamp: string, source: string): Promise<void> }
/**
 * Pictures of the collection kept in the browser, one for each ready material. Only the collection
 * is kept, never a material of a document. Without storage they are simply drawn each time.
 */
export class PictureShelf implements Shelf {
  private opened?: Promise<IDBDatabase>;
  private open(): Promise<IDBDatabase> {
    return (this.opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('xds-material-pictures', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('pictures');
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = () => reject(request.error);
    }));
  }
  private async ask<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    try {
      const request = work((await this.open()).transaction('pictures', mode).objectStore('pictures'));
      return await new Promise((resolve) => { request.onsuccess = () => resolve(request.result); request.onerror = () => resolve(undefined); });
    } catch { return undefined; }
  }
  async read(name: string, stamp: string): Promise<string | null> {
    const found = await this.ask('readonly', (store) => store.get(name) as IDBRequest<{ stamp?: unknown; source?: unknown } | undefined>);
    return found?.stamp === stamp && typeof found.source === 'string' && found.source.startsWith('data:image/') ? found.source : null;
  }
  async write(name: string, stamp: string, source: string): Promise<void> { await this.ask('readwrite', (store) => store.put({ stamp, source }, name)); }
}
/** Small pictures of materials on a ball, for the lists of the workspace. One hidden canvas makes them all, one after another. */
export class Swatches {
  private camera?: SceneCamera;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly made = new Map<string, string>();
  constructor(private readonly size = 160, private readonly shelf: Shelf = new PictureShelf()) {}
  /** With a name, the picture is also kept in this browser for the next visit, while the material looks the same. */
  picture(material: Material3D, textures: readonly Texture3D[] = [], name = ''): Promise<string> {
    const { id: _id, name: _name, ...look } = material, used = textures.filter((texture) => Object.values(material.maps).includes(texture.id)), key = JSON.stringify([look, used.map((texture) => texture.source.length)]);
    const known = this.made.get(key);
    if (known) return Promise.resolve(known);
    const next = this.queue.then(async () => {
      const ready = this.made.get(key);
      if (ready) return ready;
      const stamp = name && stampOf(key + (material.graph ? compiledGraph(material.graph).code : '') + this.size), stored = name ? await this.shelf.read(name, stamp) : null;
      if (stored) { this.made.set(key, stored); return stored; }
      const source = await (this.camera ??= new SceneCamera()).picture(swatchScene(material, used), this.size, this.size, true);
      if (name) void this.shelf.write(name, stamp, source);
      if (this.made.size > 400) this.made.delete(this.made.keys().next().value!);
      this.made.set(key, source);
      // The page answers between one picture and the next.
      await new Promise((resolve) => setTimeout(resolve));
      return source;
    });
    this.queue = next.catch(() => undefined);
    return next;
  }
  dispose(): void { this.camera?.dispose(); this.camera = undefined; }
}
/** A ball one unit wide; what lets light through has squares behind it, to be seen as such. */
export function swatchScene(material: Material3D, textures: readonly Texture3D[] = []): Scene3D {
  const base = emptyScene(), clear = material.transmission > 0 || material.opacity < 1;
  const squares = newMaterial('squares', 'Squares', { color: '#ffffff', unlit: true, graph: { controls: [], nodes: [
    { id: 'c', kind: 'checker', at: [0, 0], values: { scale: 5 } }, { id: 'r', kind: 'ramp', at: [1, 0], values: { stops: [[0, '#3c4250'], [1, '#c9ced8']] } }, { id: 's', kind: 'surface', at: [2, 0], values: {} },
  ], links: [{ from: ['c', 'value'], to: ['r', 'value'] }, { from: ['r', 'color'], to: ['s', 'color'] }] } });
  const view = { position: [0, 0, 3] as [number, number, number], target: [0, 0, 0] as [number, number, number], fov: 21, orthographic: false, camera: null };
  return { ...base, textures: [...textures], materials: [{ ...material, id: 'one' }, ...(clear ? [squares] : [])], view, layout: { split: 'single', main: 0, panes: [{ name: 'Swatch', view, shading: 'material' }] },
    nodes: [newNode('ball', 'Ball', { shape: { type: 'sphere', radius: 0.5, segments: 64, rings: 40 }, material: 'one', rotation: [0.13, 0.26, 0, 0.957] }), ...(clear ? [newNode('back', 'Back', { shape: { type: 'plane', width: 3, height: 3, segments: 1 }, material: 'squares', position: [0, 0, -0.9] })] : [])] };
}
