import { PolyMesh, drawn } from "./polymesh3d";
import type { Mesh3D, Vec3 } from "./scene3d";
import { packNumbers, packedLength, unpackFloats, unpackIndices } from "./space3d";

/**
 * The faces, points and loose edges of a mesh as a scene stores them beside its triangles
 * (ADR-0045): packed lists, as the rest of its geometry. `sizes` has the sides of each face and
 * `corners` the points of all their loops one after another; `edges` has pairs of points.
 */
export interface Polygons3D { points: string; sizes: string; corners: string; edges: string }

/** A mesh as a scene stores it, with the triangles that draw it. */
export function packPolyMesh(id: string, mesh: PolyMesh, angle = 30): Mesh3D {
  const { positions, normals, indices } = drawn(mesh, angle);
  return {
    id, positions: packNumbers(positions), indices: packNumbers(indices, "index"), normals: packNumbers(normals),
    polygons: { points: packNumbers(mesh.points.flat()), sizes: packNumbers(mesh.faces.map((face) => face.length), "index"), corners: packNumbers(mesh.faces.flat(), "index"), edges: packNumbers(mesh.edges.flat(), "index") },
  };
}
export function readPolygons({ points, sizes, corners, edges }: Polygons3D): PolyMesh {
  const at = unpackFloats(points), sides = unpackIndices(sizes), loops = unpackIndices(corners), lines = unpackIndices(edges), faces: number[][] = [];
  let from = 0;
  for (const size of sides) { faces.push(Array.from(loops.subarray(from, from + size))); from += size; }
  return {
    points: Array.from({ length: at.length / 3 }, (_, i): Vec3 => [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]]), faces,
    edges: Array.from({ length: lines.length / 2 }, (_, i): [number, number] => [lines[i * 2], lines[i * 2 + 1]]),
  };
}
/** Whether stored polygons hold together: whole lists, loops of three different points or more, and points that exist and are finite. The API checks the same. */
export function validPolygons(value: Polygons3D, most: number): boolean {
  const count = packedLength(value.points) / 3, lines = packedLength(value.edges) / 2;
  if (!Number.isInteger(count) || count < 1 || count > most || !Number.isInteger(lines) || lines > most || packedLength(value.corners) > most * 6) return false;
  const sizes = unpackIndices(value.sizes), corners = unpackIndices(value.corners), edges = unpackIndices(value.edges);
  let from = 0;
  // The face that last used each point: a loop does not go through one twice.
  const seen = new Uint32Array(count);
  for (let face = 0; face < sizes.length; face++) {
    if (sizes[face] < 3 || from + sizes[face] > corners.length) return false;
    for (const end = from + sizes[face]; from < end; from++) { const point = corners[from]; if (point >= count || seen[point] === face + 1) return false; seen[point] = face + 1; }
  }
  if (from !== corners.length) return false;
  for (let i = 0; i < edges.length; i += 2) if (edges[i] >= count || edges[i + 1] >= count || edges[i] === edges[i + 1]) return false;
  return unpackFloats(value.points).every(Number.isFinite);
}
