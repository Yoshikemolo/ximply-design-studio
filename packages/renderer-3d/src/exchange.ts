import * as THREE from 'three';
import { MAX_NODES, MAX_VERTICES, MapSlot, Material3D, Mesh3D, Node3D, Quat, Scene3D, Texture3D, Vec3, freeName, newCamera, newLight, newMaterial, newNode, sortNodes } from '../../domain/src/scene3d';
import { unitQuat } from '../../domain/src/space3d';
import { storedMesh } from './geometry';
import { plainColor } from '../../domain/src/material-graph';
import { freeGeometry } from './shared-geometry';
import { unlitForFile } from './unlit';
import { Stage } from './stage';

/** Reading and writing the formats of other programs (ADR-0043). Each reader and writer loads only when it is used. */
export const EXPORTS = [
  { id: 'glb', label: 'glTF binary (GLB)', note: 'Pieces, links, materials, textures, lights and cameras. The best choice for Blender.', extension: 'glb', type: 'model/gltf-binary' },
  { id: 'gltf', label: 'glTF (text)', note: 'The same as GLB in one readable file, with its textures inside.', extension: 'gltf', type: 'model/gltf+json' },
  { id: 'stl', label: 'STL', note: 'For 3D printing: one solid in millimetres, without colours.', extension: 'stl', type: 'model/stl' },
  { id: 'obj', label: 'OBJ with MTL', note: 'Geometry and basic colours for almost any program, in a ZIP file.', extension: 'zip', type: 'application/zip' },
  { id: 'ply', label: 'PLY', note: 'One mesh with the colours of its corners.', extension: 'ply', type: 'application/octet-stream' },
  { id: 'usdz', label: 'USDZ', note: 'For Apple devices and programs that read USD.', extension: 'usdz', type: 'model/vnd.usdz+zip' },
] as const;
export type ExportFormat = (typeof EXPORTS)[number]['id'];
export const IMPORTS = ['glb', 'gltf', 'obj', 'stl', 'ply', 'fbx', '3mf', 'dae', 'usdz'] as const;
export type ImportFormat = (typeof IMPORTS)[number];
export const importFormat = (name: string): ImportFormat | null => IMPORTS.find((format) => name.toLowerCase().endsWith('.' + format)) ?? null;
export const MAX_IMPORT = 100_000_000;

/** The pieces ready for a writer, at the size and place they are seen. */
async function readied(scene: Scene3D, ids?: readonly string[]): Promise<{ root: THREE.Group; done: () => void }> {
  const stage = new Stage(), hidden = new Set(scene.nodes.filter((node) => !node.visible).map((node) => node.id));
  for (const node of scene.nodes) if (node.parent && hidden.has(node.parent)) hidden.add(node.id);
  stage.final = true;
  stage.update(scene);
  await stage.ready();
  // A file has no nodes: the pattern leaves its middle tone.
  // Other programs know clear things as such, not as reflections laid over what is behind.
  for (const { id, color, transmission, thickness } of scene.materials) if (thickness !== undefined && transmission > 0.5) stage.material(id)?.setValues({ color, transmission, thickness, transparent: false, depthWrite: true, blending: THREE.NormalBlending });
  for (const { id, graph } of scene.materials) { const plain = graph && plainColor(graph); if (plain) stage.material(id)?.color.multiply(new THREE.Color(plain)); }
  stage.scene.updateMatrixWorld(true);
  for (const node of scene.nodes) if (hidden.has(node.id) || (ids && node.shape && !ids.includes(node.id))) {
    const object = stage.object(node.id);
    // Only its own body goes: what hangs from it may stay.
    if (object instanceof THREE.Mesh) { freeGeometry(object.geometry); object.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([], 3)); }
  }
  return { root: stage.root, done: () => stage.dispose() };
}
/** Every body as one list of meshes with its place worked into its corners; mirrored ones keep their outside out. */
function baked(root: THREE.Object3D, scale = 1): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.updateMatrixWorld(true);
  root.traverse((item) => {
    if (!(item instanceof THREE.Mesh) || !item.geometry.getAttribute('position')?.count) return;
    const geometry = (item.geometry as THREE.BufferGeometry).clone().applyMatrix4(new THREE.Matrix4().makeScale(scale, scale, scale).multiply(item.matrixWorld));
    if (item.matrixWorld.determinant() < 0) {
      const index = geometry.index ?? new THREE.BufferAttribute(Uint32Array.from({ length: geometry.getAttribute('position').count }, (_, i) => i), 1);
      for (let i = 0; i < index.count; i += 3) { const a = index.getX(i); index.setX(i, index.getX(i + 1)); index.setX(i + 1, a); }
      geometry.setIndex(index);
    }
    const mesh = new THREE.Mesh(geometry, item.material);
    mesh.name = item.name;
    out.push(mesh);
  });
  return out;
}
const group = (meshes: THREE.Mesh[]) => { const all = new THREE.Group(); all.add(...meshes); return all; };

export async function exportScene(scene: Scene3D, format: ExportFormat, options: { ids?: readonly string[]; name?: string } = {}): Promise<Blob> {
  const { root, done } = await readied(scene, options.ids), { type } = EXPORTS.find((item) => item.id === format)!;
  const blob = (part: BlobPart) => new Blob([part], { type });
  try {
    if (!baked(root).length) throw new Error('There is nothing visible to export.');
    switch (format) {
      case 'glb': case 'gltf': {
        const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js'), holder = new THREE.Scene();
        holder.name = options.name ?? 'Scene';
        strip(root);
        holder.add(...root.children);
        unlitForFile(holder);
        const result = await new GLTFExporter().parseAsync(holder, { binary: format === 'glb', onlyVisible: false, maxTextureSize: 8192 });
        return blob(result instanceof ArrayBuffer ? result : JSON.stringify(result));
      }
      case 'stl': {
        const { STLExporter } = await import('three/addons/exporters/STLExporter.js');
        // Printers count in millimetres and stand things on Z.
        const solid = group(baked(root, 1000));
        solid.rotation.x = Math.PI / 2;
        solid.updateMatrixWorld(true);
        return blob(new STLExporter().parse(solid, { binary: true }) as unknown as BlobPart);
      }
      case 'ply': {
        const { PLYExporter } = await import('three/addons/exporters/PLYExporter.js'), { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');
        const whole = mergeGeometries(baked(root).map(coloured));
        return blob(new PLYExporter().parse(new THREE.Mesh(whole), () => {}, { binary: true, littleEndian: true }) as unknown as BlobPart);
      }
      case 'obj': return blob(await objectFiles(baked(root), scene, options.name ?? 'model') as unknown as BlobPart);
      case 'usdz': {
        const { USDZExporter } = await import('three/addons/exporters/USDZExporter.js');
        strip(root);
        return blob(await new USDZExporter().parseAsync(root) as unknown as BlobPart);
      }
    }
  } finally { done(); }
}
/** What the workspace notes on its pieces is nobody else's business. */
function strip(root: THREE.Object3D): void { root.traverse((item) => { item.userData = {}; }); }
/** The corners of a mesh with the colour of its material, all lists alike so that meshes can be joined. */
function coloured(mesh: THREE.Mesh): THREE.BufferGeometry {
  const source = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry, out = new THREE.BufferGeometry(), own = source.getAttribute('color');
  const color = (mesh.material as THREE.MeshPhysicalMaterial).color, count = source.getAttribute('position').count, colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colors.set([color.r * (own?.getX(i) ?? 1), color.g * (own?.getY(i) ?? 1), color.b * (own?.getZ(i) ?? 1)], i * 3);
  out.setAttribute('position', source.getAttribute('position'));
  out.setAttribute('normal', source.getAttribute('normal'));
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return out;
}
async function objectFiles(meshes: THREE.Mesh[], scene: Scene3D, name: string): Promise<Uint8Array> {
  const { OBJExporter } = await import('three/addons/exporters/OBJExporter.js'), { zipSync, strToU8 } = await import('three/addons/libs/fflate.module.js');
  const base = name.replace(/[^\p{L}\p{N}_-]+/gu, '_') || 'model', files: Record<string, Uint8Array> = {}, names = new Map<string, string>();
  const token = (text: string) => { let made = text.replace(/\s+/g, '_') || 'material'; while ([...names.values()].includes(made)) made += '_'; return made; };
  const library = scene.materials.map((material) => {
    names.set(material.id, token(material.name));
    const { r, g, b } = new THREE.Color(material.color).convertLinearToSRGB(), map = (slot: MapSlot, key: string) => {
      const texture = scene.textures.find((item) => item.id === material.maps[slot]);
      if (!texture) return '';
      const [, kind, data] = /^data:image\/(\w+);base64,(.*)$/.exec(texture.source)!, file = `${texture.id}.${kind === 'jpeg' ? 'jpg' : kind}`;
      files[file] = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
      return `${key} ${file}\n`;
    };
    return `newmtl ${names.get(material.id)}\nKd ${[r, g, b].map((value) => value.toFixed(4)).join(' ')}\nNs ${Math.round((1 - material.roughness) ** 2 * 1000)}\nNi ${material.ior}\nd ${material.opacity}\nillum 2\nPr ${material.roughness}\nPm ${material.metalness}\n`
      + map('color', 'map_Kd') + map('normal', 'map_Bump') + map('roughness', 'map_Pr') + map('metalness', 'map_Pm') + map('opacity', 'map_d');
  });
  const byName = new Map(scene.materials.map((material) => [material.name, names.get(material.id)!]));
  for (const mesh of meshes) { const material = (mesh.material as THREE.Material).clone(); material.name = byName.get(material.name) ?? 'default'; mesh.material = material; }
  files[base + '.obj'] = strToU8(`mtllib ${base}.mtl\n` + new OBJExporter().parse(group(meshes)));
  files[base + '.mtl'] = strToU8('newmtl default\nKd 0.7 0.75 0.8\n\n' + library.join('\n'));
  return zipSync(files);
}

/** What a file brings: pieces, materials, textures and meshes to add to a scene. */
export type Imported = Pick<Scene3D, 'nodes' | 'materials' | 'textures' | 'meshes'>;
async function read(format: ImportFormat, data: ArrayBuffer): Promise<THREE.Object3D> {
  const text = () => new TextDecoder().decode(data), body = (geometry: THREE.BufferGeometry) => new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#b9c2d0', roughness: 0.55 }));
  // A file is data: it may carry its textures, but it never makes the browser ask another address for one.
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => (/^(blob|data):/.test(url) ? url : 'data:,'));
  switch (format) {
    case 'glb': case 'gltf': {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'), { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
      return (await new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '')).scene;
    }
    case 'obj': return new (await import('three/addons/loaders/OBJLoader.js')).OBJLoader(manager).parse(text());
    case 'stl': {
      const mesh = body(new (await import('three/addons/loaders/STLLoader.js')).STLLoader(manager).parse(data));
      mesh.geometry.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2).scale(new THREE.Vector3(0.001, 0.001, 0.001)));
      return mesh;
    }
    case 'ply': return body(new (await import('three/addons/loaders/PLYLoader.js')).PLYLoader(manager).parse(data));
    case 'fbx': {
      const object = new (await import('three/addons/loaders/FBXLoader.js')).FBXLoader(manager).parse(data, '');
      object.scale.multiplyScalar(0.01); // Its unit is the centimetre.
      return object;
    }
    case '3mf': {
      const object = new (await import('three/addons/loaders/3MFLoader.js')).ThreeMFLoader(manager).parse(data);
      object.rotation.x = -Math.PI / 2;
      object.scale.multiplyScalar(0.001);
      return object;
    }
    case 'dae': {
      const result = new (await import('three/addons/loaders/ColladaLoader.js')).ColladaLoader(manager).parse(text(), '');
      if (!result) throw new Error('empty');
      return result.scene;
    }
    case 'usdz': return new (await import('three/addons/loaders/USDLoader.js')).USDLoader(manager).parse(data) as unknown as THREE.Object3D;
  }
}
async function pictureOf(texture: THREE.Texture): Promise<string | null> {
  const image = texture.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!image?.width || !image.height || 'data' in image) return null;
  const scale = Math.min(1, 4096 / Math.max(image.width, image.height)), canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d')!;
  // glTF keeps its pictures with the first row on top, and so does a texture of the scene.
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const jpeg = canvas.toDataURL('image/webp', 0.92);
  return jpeg.startsWith('data:image/webp') ? jpeg : canvas.toDataURL('image/png');
}

export async function importModel(name: string, data: ArrayBuffer, makeId: () => string, taken: readonly { name: string }[] = []): Promise<Imported> {
  const format = importFormat(name);
  if (!format) throw new Error('This 3D format cannot be read.');
  if (data.byteLength > MAX_IMPORT) throw new Error('Choose a 3D file under 100 MB.');
  let object: THREE.Object3D;
  try { object = await read(format, data); } catch { throw new Error('The 3D file cannot be read.'); }
  // Textures that travel inside a file are decoded on their own time.
  await settled(object);
  const nodes: Node3D[] = [], materials: Material3D[] = [], textures: Texture3D[] = [], meshes: Mesh3D[] = [];
  const knownMaterials = new Map<THREE.Material, string>(), knownTextures = new Map<string, string | null>(), knownMeshes = new Map<THREE.BufferGeometry, string>();
  const names = [...taken];
  const textureId = async (texture: THREE.Texture | null | undefined) => {
    if (!texture) return undefined;
    const key = texture.source.uuid;
    if (!knownTextures.has(key)) {
      const source = await pictureOf(texture), id = makeId();
      if (source) textures.push({ id, name: (texture.name || 'Texture').slice(0, 150), source });
      knownTextures.set(key, source ? id : null);
    }
    return knownTextures.get(key) ?? undefined;
  };
  const materialId = async (material: THREE.Material) => {
    if (knownMaterials.has(material)) return knownMaterials.get(material)!;
    const m = material as Partial<THREE.MeshPhysicalMaterial> & THREE.Material, id = makeId(), maps: Material3D['maps'] = {};
    for (const [slot, texture] of [['color', m.map], ['normal', m.normalMap], ['roughness', m.roughnessMap], ['metalness', m.metalnessMap], ['occlusion', m.aoMap], ['emissive', m.emissiveMap], ['opacity', m.alphaMap]] as const) {
      const found = await textureId(texture);
      if (found) maps[slot] = found;
    }
    const hex = (color?: THREE.Color) => (color ? '#' + color.clone().getHexString(THREE.SRGBColorSpace) : undefined), unit = (value: number | undefined, otherwise: number) => THREE.MathUtils.clamp(Number.isFinite(value) ? value! : otherwise, 0, 1);
    const repeat = m.map?.repeat, offset = m.map?.offset;
    materials.push(newMaterial(id, (material.name || 'Material').slice(0, 150), {
      color: hex(m.color) ?? '#b9c2d0', metalness: unit(m.metalness, 0), roughness: unit(m.roughness, 0.55), emissive: hex(m.emissive) ?? '#000000', emissiveIntensity: THREE.MathUtils.clamp(m.emissiveIntensity ?? 1, 0, 1000),
      opacity: unit(m.opacity, 1), transmission: unit(m.transmission, 0), ior: THREE.MathUtils.clamp(m.ior ?? 1.5, 1, 2.5), clearcoat: unit(m.clearcoat, 0), doubleSided: m.side === THREE.DoubleSide, maps, ...((material as THREE.MeshBasicMaterial).isMeshBasicMaterial ? { unlit: true } : {}),
      normalScale: THREE.MathUtils.clamp(Math.abs(m.normalScale?.x ?? 1), 0, 10), ...(repeat && repeat.x > 0 && repeat.y > 0 ? { repeat: [repeat.x, repeat.y], offset: [offset!.x, offset!.y] } : {}),
    }));
    knownMaterials.set(material, id);
    return id;
  };
  let corners = 0;
  const visit = async (item: THREE.Object3D, parent: string | null): Promise<void> => {
    const useful = !(item instanceof THREE.Bone) && !(item instanceof THREE.Line) && !(item instanceof THREE.Points);
    if (nodes.length >= MAX_NODES) throw new Error('The 3D file has too many pieces.');
    const id = makeId(), clean = (values: number[]) => values.map((value) => (Number.isFinite(value) ? THREE.MathUtils.clamp(value, -1e6, 1e6) : 0)) as Vec3;
    const label = (item.name || (item instanceof THREE.Mesh ? 'Mesh' : item instanceof THREE.Light ? 'Light' : item instanceof THREE.Camera ? 'Camera' : 'Group')).slice(0, 140), own = freeName(names, label);
    const node = newNode(id, own, { parent, position: clean(item.position.toArray()), rotation: unitQuat(item.quaternion.toArray() as Quat), scale: clean(item.scale.toArray()), visible: item.visible });
    names.push({ name: own });
    if (item instanceof THREE.Mesh && useful && item.geometry.getAttribute('position')?.count >= 3) {
      const geometry = item.geometry as THREE.BufferGeometry, list = [item.material].flat() as THREE.Material[];
      const parts = list.length > 1 && geometry.groups.length ? geometry.groups.map((part) => ({ part, material: list[part.materialIndex ?? 0] ?? list[0] })) : [{ part: null, material: list[0] }];
      nodes.push(node);
      for (const [order, { part, material }] of parts.entries()) {
        corners += geometry.getAttribute('position').count;
        if (corners > MAX_VERTICES) throw new Error('The 3D file has too many corners.');
        let mesh = part ? undefined : knownMeshes.get(geometry);
        if (!mesh) { mesh = makeId(); meshes.push(storedMesh(mesh, part ? only(geometry, part) : geometry)); if (!part) knownMeshes.set(geometry, mesh); }
        const body = { shape: { type: 'mesh' as const, mesh }, material: await materialId(material) };
        // A mesh with several materials becomes a piece for each, linked to the first.
        if (order === 0) Object.assign(node, body);
        else { const name = freeName(names, own); names.push({ name }); nodes.push(newNode(makeId(), name, { parent: id, ...body })); }
      }
    } else {
      if (item instanceof THREE.PerspectiveCamera) node.camera = newCamera({ fov: THREE.MathUtils.clamp(item.fov, 1, 170) });
      else if (item instanceof THREE.OrthographicCamera) node.camera = newCamera({ type: 'orthographic', size: Math.max(0.001, item.top - item.bottom) });
      else if (item instanceof THREE.PointLight || item instanceof THREE.SpotLight || item instanceof THREE.DirectionalLight)
        node.light = newLight(item instanceof THREE.SpotLight ? 'spot' : item instanceof THREE.PointLight ? 'point' : 'sun', { color: '#' + item.color.getHexString(THREE.SRGBColorSpace), intensity: THREE.MathUtils.clamp(item.intensity, 0, 100000),
          ...(item instanceof THREE.SpotLight ? { angle: THREE.MathUtils.clamp((item.angle * 180) / Math.PI, 1, 89), softness: THREE.MathUtils.clamp(item.penumbra, 0, 1) } : {}) });
      nodes.push(node);
    }
    for (const child of item.children) await visit(child, id);
  };
  await visit(object, null);
  const kept = tidy(nodes);
  if (!kept.some((node) => node.shape)) throw new Error('The 3D file has no meshes.');
  return { nodes: sortNodes(kept), materials, textures, meshes };
}
/** Leaves out groups that hold nothing, and an outer one that only wraps a single piece without placing it. */
function tidy(nodes: Node3D[]): Node3D[] {
  let list = nodes;
  for (;;) {
    const parents = new Set(list.map((node) => node.parent)), next = list.filter((node) => node.shape || node.light || node.camera || parents.has(node.id));
    if (next.length === list.length) break;
    list = next;
  }
  const [root] = list, children = list.filter((node) => node.parent === root?.id);
  const still = root && [...root.position, ...root.rotation.slice(0, 3)].every((value) => Math.abs(value) < 1e-9) && root.scale.every((value) => Math.abs(value - 1) < 1e-9);
  return root && !root.shape && !root.light && !root.camera && still && children.length === 1 ? list.filter((node) => node !== root).map((node) => (node.parent === root.id ? { ...node, parent: null } : node)) : list;
}
function only(geometry: THREE.BufferGeometry, { start, count }: { start: number; count: number }): THREE.BufferGeometry {
  const used = new Map<number, number>(), index: number[] = [], out = new THREE.BufferGeometry();
  for (let i = start; i < start + count; i++) {
    const corner = geometry.index ? geometry.index.getX(i) : i;
    if (!used.has(corner)) used.set(corner, used.size);
    index.push(used.get(corner)!);
  }
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    const values = new Float32Array(used.size * attribute.itemSize);
    for (const [from, to] of used) for (let part = 0; part < attribute.itemSize; part++) values[to * attribute.itemSize + part] = attribute.getComponent(from, part);
    out.setAttribute(name, new THREE.BufferAttribute(values, attribute.itemSize));
  }
  return out.setIndex(index);
}
async function settled(object: THREE.Object3D): Promise<void> {
  const images = new Set<HTMLImageElement>();
  object.traverse((item) => {
    if (item instanceof THREE.Mesh) for (const material of [item.material].flat()) for (const value of Object.values(material)) if (value instanceof THREE.Texture && typeof HTMLImageElement !== 'undefined' && value.image instanceof HTMLImageElement) images.add(value.image);
  });
  await Promise.all([...images].map((image) => image.decode().catch(() => {})));
}
