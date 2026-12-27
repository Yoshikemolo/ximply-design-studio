import { Lattice3D, deformPoints, subdivide } from '../../domain/src/ffd3d';
import type { ModifierOptions } from '../../domain/src/modifiers3d';
import type { PolyMesh } from '../../domain/src/polymesh3d';
import { modifiedGeometry, modifiedMesh } from './modified';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three';
import { mendCaps } from '../../domain/src/cap-repair3d';
import { Mesh3D, Node3D, Outline3D, Shape3D } from '../../domain/src/scene3d';
import { packNumbers, unpackFloats, unpackIndices } from '../../domain/src/space3d';

/** Turns the shapes of a scene into Three.js geometry and back (ADR-0043). */

function outlineShape({ points, holes }: Outline3D): THREE.Shape {
  const pairs = (values: number[]) => Array.from({ length: values.length / 2 }, (_, i) => new THREE.Vector2(values[i * 2], values[i * 2 + 1]));
  const shape = new THREE.Shape(pairs(points));
  shape.holes = holes.map((hole) => new THREE.Path(pairs(hole)));
  return shape;
}
/** A picture covers the front and the back of an extruded drawing once, and runs along its sides. */
function drawnUvs(outlines: readonly Outline3D[], depth: number): THREE.UVGenerator {
  const box = new THREE.Box2();
  for (const { points } of outlines) for (let i = 0; i < points.length; i += 2) box.expandByPoint(new THREE.Vector2(points[i], points[i + 1]));
  const size = box.getSize(new THREE.Vector2()), width = size.x || 1, height = size.y || 1;
  const corner = (v: ArrayLike<number>, i: number) => new THREE.Vector2((v[i * 3] - box.min.x) / width, (v[i * 3 + 1] - box.min.y) / height);
  return {
    generateTopUV: (_, v, a, b, c) => [corner(v, a), corner(v, b), corner(v, c)],
    generateSideWallUV: (_, v, a, b, c, d) => {
      const along = Math.hypot(v[b * 3] - v[a * 3], v[b * 3 + 1] - v[a * 3 + 1]) / width, start = ((v[a * 3] + v[a * 3 + 1]) / width) % 1, up = (i: number) => v[i * 3 + 2] / (depth || 1);
      return [new THREE.Vector2(start, up(a)), new THREE.Vector2(start + along, up(b)), new THREE.Vector2(start + along, up(c)), new THREE.Vector2(start, up(d))];
    },
  };
}
/**
 * A drawing given depth. A bevel larger than a corner or a tip allows makes the outline run back over
 * itself and leaves gaps in the flat caps: such an outline is untangled and closed again (SC-0175).
 */
function extruded(outline: Outline3D, options: THREE.ExtrudeGeometryOptions): THREE.BufferGeometry {
  const geometry = new THREE.ExtrudeGeometry(outlineShape(outline), options), position = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
  const mended = options.bevelEnabled ? mendCaps(position.array, Uint32Array.from({ length: position.count }, (_, i) => i)) : null;
  if (!mended) return geometry;
  const { indices, from } = mended, points = Float32Array.from({ length: indices.length * 3 }, (_, i) => mended.positions[indices[Math.floor(i / 3)] * 3 + (i % 3)]), uvs = new Float32Array(indices.length * 2);
  from.forEach((was, triangle) => {
    const at = triangle * 3, top = was < 0 ? options.UVGenerator!.generateTopUV(geometry, Array.from(points.subarray(at * 3, at * 3 + 9)), 0, 1, 2) : null;
    for (let k = 0; k < 3; k++) { uvs[(at + k) * 2] = top ? top[k].x : uv.getX(was * 3 + k); uvs[(at + k) * 2 + 1] = top ? top[k].y : uv.getY(was * 3 + k); }
  });
  geometry.dispose();
  const closed = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(points, 3)).setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  closed.computeVertexNormals();
  return closed;
}
/** A box whose corners are pushed onto a sphere: even faces all over, the best start for sculpting. */
function quadSphere(radius: number, segments: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(2, 2, 2, segments, segments, segments), at = geometry.getAttribute('position'), p = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) {
    p.fromBufferAttribute(at, i);
    const x = p.x * p.x, y = p.y * p.y, z = p.z * p.z;
    // Evens the faces out more than scaling each corner to the same length would.
    p.set(p.x * Math.sqrt(1 - y / 2 - z / 2 + (y * z) / 3), p.y * Math.sqrt(1 - z / 2 - x / 2 + (z * x) / 3), p.z * Math.sqrt(1 - x / 2 - y / 2 + (x * y) / 3));
    geometry.getAttribute('normal').setXYZ(i, p.x, p.y, p.z);
    at.setXYZ(i, p.x * radius, p.y * radius, p.z * radius);
  }
  return geometry;
}
/** A disc over one end of a tube, on the corners of the ring there; way says whether it faces along the path or back. */
function tubeEnd(tube: THREE.TubeGeometry, sides: number, ring: number, way: 1 | -1): THREE.BufferGeometry {
  const at = tube.getAttribute('position'), tangent = tube.tangents[ring], middle = tube.parameters.path.getPointAt(ring / tube.parameters.tubularSegments);
  const positions = [middle.x, middle.y, middle.z], uvs = [0.5, 0.5], index: number[] = [];
  for (let i = 0; i <= sides; i++) {
    const corner = ring * (sides + 1) + i, angle = (i / sides) * 2 * Math.PI;
    positions.push(at.getX(corner), at.getY(corner), at.getZ(corner));
    uvs.push(0.5 + Math.cos(angle) / 2, 0.5 + Math.sin(angle) / 2);
    if (i < sides) index.push(0, ...(way > 0 ? [i + 2, i + 1] : [i + 1, i + 2]));
  }
  const normals = Array.from({ length: sides + 2 }, () => [tangent.x * way, tangent.y * way, tangent.z * way]).flat();
  const float = (values: number[], width: number) => new THREE.Float32BufferAttribute(values, width);
  return new THREE.BufferGeometry().setAttribute('position', float(positions, 3)).setAttribute('normal', float(normals, 3)).setAttribute('uv', float(uvs, 2)).setIndex(index);
}
function sweep(shape: Extract<Shape3D, { type: 'sweep' }>): THREE.BufferGeometry {
  const points = Array.from({ length: shape.path.length / 3 }, (_, i) => new THREE.Vector3(shape.path[i * 3], shape.path[i * 3 + 1], shape.path[i * 3 + 2]));
  const curve = points.length === 2 ? new THREE.LineCurve3(points[0], points[1]) : new THREE.CatmullRomCurve3(points, shape.closed, 'centripetal');
  if (shape.section.length < 6) {
    const closed = shape.closed && points.length > 2, tube = new THREE.TubeGeometry(curve, shape.segments, shape.radius, shape.sides, closed);
    if (closed) return tube;
    // Three.js leaves the ends of a tube open; a disc closes each, so that it is solid.
    return mergeGeometries([tube, tubeEnd(tube, shape.sides, 0, -1), tubeEnd(tube, shape.sides, shape.segments, 1)]);
  }
  return new THREE.ExtrudeGeometry(outlineShape({ points: shape.section, holes: [] }), { steps: shape.segments, extrudePath: curve, bevelEnabled: false });
}
/** A profile in the direction that leaves the outside of the turned body out, whichever way it was drawn. */
function upwards(profile: readonly number[]): THREE.Vector2[] {
  const points = Array.from({ length: profile.length / 2 }, (_, i) => new THREE.Vector2(Math.max(0, profile[i * 2]), profile[i * 2 + 1]));
  // Twice the area between the profile and the axis, with its sign.
  const turn = points.reduce((sum, p, i) => sum + (i ? (p.y - points[i - 1].y) * (p.x + points[i - 1].x) : 0), 0);
  return turn < 0 ? points.reverse() : points;
}
export function meshGeometry(mesh: Mesh3D): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(unpackFloats(mesh.positions), 3));
  if (mesh.uvs) geometry.setAttribute('uv', new THREE.BufferAttribute(unpackFloats(mesh.uvs), 2));
  if (mesh.colors) geometry.setAttribute('color', new THREE.BufferAttribute(unpackFloats(mesh.colors), 3));
  geometry.setIndex(new THREE.BufferAttribute(unpackIndices(mesh.indices), 1));
  if (mesh.normals) geometry.setAttribute('normal', new THREE.BufferAttribute(unpackFloats(mesh.normals), 3));
  else geometry.computeVertexNormals();
  return geometry;
}
export function buildShape(shape: Shape3D, meshes: readonly Mesh3D[]): THREE.BufferGeometry {
  switch (shape.type) {
    case 'box': return new THREE.BoxGeometry(...shape.size, ...shape.segments);
    case 'sphere': return new THREE.SphereGeometry(shape.radius, shape.segments, shape.rings);
    case 'quadSphere': return quadSphere(shape.radius, shape.segments);
    // Its corners are shared, so the ball is smooth unless the piece asks for flat faces.
    case 'icoSphere': return mergeVertices(new THREE.IcosahedronGeometry(shape.radius, shape.detail).deleteAttribute('normal').deleteAttribute('uv'));
    case 'cylinder': return new THREE.CylinderGeometry(shape.top, shape.bottom, shape.height, shape.segments, 1, shape.open);
    case 'torus': return new THREE.TorusGeometry(shape.radius, shape.tube, shape.sides, shape.segments);
    case 'capsule': return new THREE.CapsuleGeometry(shape.radius, shape.length, Math.max(2, Math.round(shape.segments / 4)), shape.segments);
    case 'plane': return new THREE.PlaneGeometry(shape.width, shape.height, shape.segments, shape.segments);
    case 'extrude': {
      const bevel = Math.min(shape.bevel, shape.depth / 2), depth = shape.depth - bevel * 2;
      const options: THREE.ExtrudeGeometryOptions = {
        depth, steps: 1, curveSegments: 1, bevelEnabled: bevel > 0 && shape.bevelSegments > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: shape.bevelSegments,
        UVGenerator: drawnUvs(shape.outlines, shape.depth),
      };
      // Each outline on its own, so that one beyond repair does not keep the others from it.
      const pieces = shape.outlines.map((outline) => extruded(outline, options)), geometry = pieces.length === 1 ? pieces[0] : pieces.length ? mergeGeometries(pieces) : new THREE.ExtrudeGeometry([], options);
      if (pieces.length > 1) for (const piece of pieces) piece.dispose();
      // The middle of the thickness is where the drawing was.
      return geometry.translate(0, 0, -depth / 2);
    }
    case 'lathe': return new THREE.LatheGeometry(upwards(shape.profile), shape.segments, 0, (shape.angle * Math.PI) / 180);
    case 'sweep': return sweep(shape);
    case 'mesh': case 'part': {
      const mesh = meshes.find((item) => item.id === shape.mesh);
      return mesh ? meshGeometry(mesh) : new THREE.BufferGeometry();
    }
  }
}
/**
 * A geometry bent by a free-form deformation (SC-0186): its triangles split first as many times
 * as it asks, its corners moved, and its shading worked out again.
 */
export function bendGeometry(source: THREE.BufferGeometry, lattice: Lattice3D): THREE.BufferGeometry {
  if (!lattice.on) return source;
  let geometry = source;
  if (lattice.subdivide > 0) {
    const names = Object.keys(geometry.attributes).filter((name) => name !== 'position' && name !== 'normal');
    let positions: ArrayLike<number> = Float32Array.from(geometry.getAttribute('position').array as ArrayLike<number>);
    let index: ArrayLike<number> = geometry.index ? geometry.index.array : Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);
    let extras: { values: ArrayLike<number>; width: number }[] = names.map((name) => ({ values: Float32Array.from(geometry.getAttribute(name).array as ArrayLike<number>), width: geometry.getAttribute(name).itemSize }));
    for (let level = 0; level < lattice.subdivide; level++) {
      const split = subdivide(positions, index, extras);
      positions = split.positions; index = split.index; extras = split.extras.map((values, i) => ({ values, width: extras[i].width }));
    }
    const finer = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions as Float32Array, 3)).setIndex(new THREE.BufferAttribute(index as Uint32Array, 1));
    names.forEach((name, i) => finer.setAttribute(name, new THREE.BufferAttribute(extras[i].values as Float32Array, extras[i].width)));
    source.dispose();
    geometry = finer;
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(deformPoints(lattice, geometry.getAttribute('position').array as ArrayLike<number>), 3));
  geometry.deleteAttribute('normal');
  geometry.computeVertexNormals();
  return geometry;
}
/** The geometry of a shape, bent by its deformation and changed by its modifiers if it has them, in the coordinates of the shape. */
export function shapeGeometry(node: Pick<Node3D, 'shape' | 'deform' | 'modifiers'>, meshes: readonly Mesh3D[], final = false): THREE.BufferGeometry {
  const bent = () => { const geometry = buildShape(node.shape!, meshes); return node.deform ? bendGeometry(geometry, node.deform) : geometry; };
  return modifiedGeometry(node, meshes, final, bent) ?? bent();
}
/** A piece as points and faces, with its deformation and as many of its modifiers as asked, and why the last one could not act. */
export function shapePolygons(node: Pick<Node3D, 'shape' | 'deform' | 'modifiers'>, meshes: readonly Mesh3D[], options: readonly ModifierOptions[]): { mesh: PolyMesh; why: string } {
  return modifiedMesh(node, meshes, options, () => shapeGeometry({ shape: node.shape, deform: node.deform }, meshes));
}
/** The geometry of a piece about its insertion point. */
export function nodeGeometry(node: Pick<Node3D, 'shape' | 'pivot' | 'smooth' | 'deform' | 'modifiers'>, meshes: readonly Mesh3D[], final = false): THREE.BufferGeometry {
  let geometry = shapeGeometry(node, meshes, final);
  if (node.smooth === false) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    if (flat !== geometry) geometry.dispose();
    flat.computeVertexNormals();
    geometry = flat;
  }
  return geometry.translate(-node.pivot[0], -node.pivot[1], -node.pivot[2]);
}
/** Geometry as a scene stores it, with an index whether it had one or not. */
export function storedMesh(id: string, geometry: THREE.BufferGeometry): Mesh3D {
  const read = (name: string, width: number) => {
    const attribute = geometry.getAttribute(name);
    if (!attribute) return undefined;
    const values = new Float32Array(attribute.count * width), get = [attribute.getX, attribute.getY, attribute.getZ];
    for (let i = 0; i < attribute.count; i++) for (let part = 0; part < width; part++) values[i * width + part] = get[part].call(attribute, i);
    return packNumbers(values);
  };
  const count = geometry.getAttribute('position').count, index = geometry.index ? geometry.index.array : Uint32Array.from({ length: count - (count % 3) }, (_, i) => i);
  const normals = read('normal', 3), uvs = read('uv', 2), colors = read('color', 3);
  return { id, positions: read('position', 3)!, indices: packNumbers(index, 'index'), ...(normals ? { normals } : {}), ...(uvs ? { uvs } : {}), ...(colors ? { colors } : {}) };
}
