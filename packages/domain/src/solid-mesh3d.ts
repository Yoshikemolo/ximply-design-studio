/**
 * What a triangle mesh encloses (SC-0175). A stored mesh is a list of triangles: its corners may be
 * repeated for each face, its faces wound any way, and it may hold several bodies or cavities. This
 * finds the closed surfaces in it, so the solid kernel can take each one as a solid, and says when
 * the mesh is open. It repairs only what leaves the surface as it is: it never fills a hole.
 */
import { mendCaps } from "./cap-repair3d";

export interface ClosedSurface {
  /** Three corners for each triangle, wound so that its normal leaves the material of this surface. */
  triangles: number[];
  /** For each side of the triangles, in the same order, the side of the neighbour it meets. */
  mates: Int32Array;
  /** The surface bounds a cavity of the others: what it encloses is taken away from them. */
  cavity: boolean;
  /** How many of the triangles lie flat against a neighbour. */
  flat: number;
}
export interface ClosedMesh { points: Float64Array; surfaces: ClosedSurface[] }

/** Corners nearer than this part of the size of the mesh are one: some ten steps of the 32-bit numbers it is stored in. */
const WELD = 1e-6;
/** Comparisons allowed while looking for corners along open edges; a mesh that needs more is taken as open. */
const MAX_SEARCH = 5e7;

/** The closed surfaces of a mesh, or null when it is open, or encloses nothing. Corners nearer than `least` are always joined. */
export function closedSurfaces(positions: ArrayLike<number>, indices: ArrayLike<number>, least = 0): ClosedMesh | null {
  // An extruded drawing whose bevel crossed itself is untangled first.
  const mended = mendCaps(positions, indices);
  if (mended) ({ positions, indices } = mended);
  const box = boundsOf(positions), size = Math.hypot(box[3] - box[0], box[4] - box[1], box[5] - box[2]);
  if (!(size > 0)) return null;
  // Far from the origin the stored numbers are coarser than the size of the mesh tells.
  const reach = Math.max(...box.map(Math.abs)), tolerance = Math.max(size * WELD, reach * 2.5e-7, least);
  const { points, names } = weld(positions, tolerance);
  let triangles = withoutDoubles(cleaned(points, indices, names, tolerance));
  for (let pass = 0; pass < 4; pass++) {
    const split = splitAtCorners(points, triangles, tolerance);
    if (split === null) return null;
    if (split === triangles) break;
    triangles = withoutDoubles(split);
  }
  if (triangles.length < 12) return null;
  const mates = pairSides(points, triangles);
  const surfaces = mates && orient(points, triangles, mates, size);
  return surfaces?.length ? { points, surfaces } : null;
}

function boundsOf(p: ArrayLike<number>): number[] {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) { const axis = i % 3; box[axis] = Math.min(box[axis], p[i]); box[axis + 3] = Math.max(box[axis + 3], p[i]); }
  return box;
}
/** One corner for all those at one place, and which one each corner became. */
function weld(positions: ArrayLike<number>, tolerance: number): { points: Float64Array; names: Uint32Array } {
  const count = Math.floor(positions.length / 3), names = new Uint32Array(count), points: number[] = [];
  const exact = new Map<string, number>(), cells = new Map<string, number[]>();
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2], key = `${x},${y},${z}`;
    let name = exact.get(key);
    if (name === undefined) {
      const cx = Math.floor(x / tolerance), cy = Math.floor(y / tolerance), cz = Math.floor(z / tolerance);
      // Two near corners may fall in neighbouring cells, so those are looked at too.
      for (let n = 0; n < 27 && name === undefined; n++) {
        const near = cells.get(`${cx + (n % 3) - 1},${cy + (Math.floor(n / 3) % 3) - 1},${cz + Math.floor(n / 9) - 1}`);
        name = near?.find((other) => Math.hypot(points[other * 3] - x, points[other * 3 + 1] - y, points[other * 3 + 2] - z) <= tolerance);
      }
      if (name === undefined) {
        name = points.length / 3;
        points.push(x, y, z);
        const cell = `${cx},${cy},${cz}`, list = cells.get(cell);
        if (list) list.push(name); else cells.set(cell, [name]);
      }
      exact.set(key, name);
    }
    names[i] = name;
  }
  return { points: Float64Array.from(points), names };
}
/** The cross product of two sides of a triangle: along its normal, twice its area long. */
function normalOf(p: Float64Array, a: number, b: number, c: number): [number, number, number] {
  const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
  const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}
const between = (p: Float64Array, a: number, b: number) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
/** Triangles of three corners that are not in line. */
function cleaned(points: Float64Array, indices: ArrayLike<number>, names: Uint32Array, tolerance: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = names[indices[i]], b = names[indices[i + 1]], c = names[indices[i + 2]];
    if (a === b || b === c || c === a) continue;
    // Its height over the longest side: thinner than the tolerance, it is a line.
    if (Math.hypot(...normalOf(points, a, b, c)) > tolerance * Math.max(between(points, a, b), between(points, b, c), between(points, c, a))) out.push(a, b, c);
  }
  return out;
}
/**
 * Repeated triangles once, and none of two that lie back to back, as the wall between two bodies
 * that touch. A surface drawn wholly on both sides keeps one of them.
 */
function withoutDoubles(triangles: number[]): number[] {
  const seen = new Map<string, { at: number; sides: Set<boolean> }>();
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [triangles[i], triangles[i + 1], triangles[i + 2]], [l, m, h] = [a, b, c].sort((x, y) => x - y);
    const even = (a === l && b === m) || (b === l && c === m) || (c === l && a === m), key = `${l},${m},${h}`, found = seen.get(key);
    if (found) found.sides.add(even); else seen.set(key, { at: i, sides: new Set([even]) });
  }
  if (seen.size * 3 === triangles.length) return triangles;
  const faces = [...seen.values()], both = faces.every((face) => face.sides.size === 2);
  return faces.filter((face) => both || face.sides.size === 1).flatMap(({ at }) => triangles.slice(at, at + 3));
}
const sideKey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
/**
 * Splits the triangles whose open side passes through corners of others, so both sides meet corner
 * to corner. The same list when there is nothing to split; null when there is too much to look through.
 */
function splitAtCorners(p: Float64Array, triangles: number[], tolerance: number): number[] | null {
  const uses = new Map<string, number>();
  for (let i = 0; i < triangles.length; i++) { const key = sideKey(triangles[i], triangles[i % 3 === 2 ? i - 2 : i + 1]); uses.set(key, (uses.get(key) ?? 0) + 1); }
  const open: number[] = [], corners = new Set<number>();
  for (let i = 0; i < triangles.length; i++) {
    const a = triangles[i], b = triangles[i % 3 === 2 ? i - 2 : i + 1];
    if (uses.get(sideKey(a, b)) === 1) { open.push(i); corners.add(a); corners.add(b); }
  }
  if (!open.length) return triangles;
  if (open.length * corners.size > MAX_SEARCH) return null;
  const cuts = new Map<number, { side: number; along: number[] }>();
  for (const side of open) {
    const face = Math.floor(side / 3), a = triangles[side], b = triangles[side % 3 === 2 ? side - 2 : side + 1];
    // One side of a triangle at a time: another pass takes the rest.
    if (cuts.has(face)) continue;
    const d = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]], long = d[0] * d[0] + d[1] * d[1] + d[2] * d[2], along: { corner: number; t: number }[] = [];
    for (const corner of corners) {
      if (corner === a || corner === b) continue;
      const q = [p[corner * 3] - p[a * 3], p[corner * 3 + 1] - p[a * 3 + 1], p[corner * 3 + 2] - p[a * 3 + 2]], t = (q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / long;
      if (t > 0 && t < 1 && Math.hypot(q[0] - t * d[0], q[1] - t * d[1], q[2] - t * d[2]) <= tolerance) along.push({ corner, t });
    }
    if (along.length) cuts.set(face, { side: side % 3, along: along.sort((x, y) => x.t - y.t).map(({ corner }) => corner) });
  }
  if (!cuts.size) return triangles;
  const out: number[] = [];
  for (let face = 0; face * 3 < triangles.length; face++) {
    const cut = cuts.get(face), at = face * 3;
    if (!cut) { out.push(triangles[at], triangles[at + 1], triangles[at + 2]); continue; }
    const a = triangles[at + cut.side], b = triangles[at + ((cut.side + 1) % 3)], c = triangles[at + ((cut.side + 2) % 3)], line = [a, ...cut.along.filter((corner) => corner !== c), b];
    for (let i = 0; i + 1 < line.length; i++) out.push(line[i], line[i + 1], c);
  }
  return out;
}
/** Which side each side meets, or null when one meets none or the surface cannot be told apart there. */
function pairSides(p: Float64Array, triangles: number[]): Int32Array | null {
  const at = new Map<string, number[]>(), mates = new Int32Array(triangles.length).fill(-1);
  const end = (side: number) => triangles[side % 3 === 2 ? side - 2 : side + 1], third = (side: number) => triangles[side - (side % 3) + ((side + 2) % 3)];
  for (let side = 0; side < triangles.length; side++) { const key = sideKey(triangles[side], end(side)), list = at.get(key); if (list) list.push(side); else at.set(key, [side]); }
  for (const sides of at.values()) {
    if (sides.length % 2) return null;
    if (sides.length === 2) { mates[sides[0]] = sides[1]; mates[sides[1]] = sides[0]; continue; }
    // Bodies that touch along an edge: going around it, each face pairs with the next one across the material.
    const a = Math.min(triangles[sides[0]], end(sides[0])), b = Math.max(triangles[sides[0]], end(sides[0]));
    const axis = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]], long = Math.hypot(...axis), e = axis.map((value) => value / long);
    const first = normalOf(p, a, b, third(sides[0])), size = Math.hypot(...first), y = first.map((value) => value / size), x = [y[1] * e[2] - y[2] * e[1], y[2] * e[0] - y[0] * e[2], y[0] * e[1] - y[1] * e[0]];
    const turn = (side: number) => { const c = third(side), q = [0, 1, 2].map((i) => p[c * 3 + i] - p[a * 3 + i]); return Math.atan2(q[0] * y[0] + q[1] * y[1] + q[2] * y[2], q[0] * x[0] + q[1] * x[1] + q[2] * x[2]); };
    const around = sides.map((side) => ({ side, turn: turn(side), forward: triangles[side] === a })).sort((s, t) => s.turn - t.turn);
    // The normal of a forward face points on around the edge, so its material lies before it.
    const start = around.findIndex((item, i) => item.forward && !around[(i + around.length - 1) % around.length].forward), from = start < 0 ? 0 : start - 1;
    for (let i = 0; i < around.length; i += 2) {
      const one = around[(from + i + around.length) % around.length].side, other = around[(from + i + 1 + around.length) % around.length].side;
      mates[one] = other; mates[other] = one;
    }
  }
  return mates;
}
function volumeOf(p: Float64Array, t: number[], o: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i], t[i + 1], t[i + 2]].map((k) => [p[k * 3] - o[0], p[k * 3 + 1] - o[1], p[k * 3 + 2] - o[2]]);
    sum += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return sum / 6;
}
/** Whether a point lies inside a closed surface: the solid angle the surface covers around it. */
function inside(p: Float64Array, t: number[], q: readonly number[]): boolean {
  let sum = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i], t[i + 1], t[i + 2]].map((k) => [p[k * 3] - q[0], p[k * 3 + 1] - q[1], p[k * 3 + 2] - q[2]]), la = Math.hypot(...a), lb = Math.hypot(...b), lc = Math.hypot(...c);
    const triple = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]), dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    sum += 2 * Math.atan2(triple, la * lb * lc + dot(a, b) * lc + dot(b, c) * la + dot(c, a) * lb);
  }
  return Math.abs(sum) > 2 * Math.PI;
}
/**
 * Winds each connected surface one way, keeping the way most of its faces had, and tells bodies
 * from cavities: a surface inside another that faces the other way is a cavity of it. Null when a
 * surface has no inside, as a Klein bottle, or none encloses a volume.
 */
function orient(p: Float64Array, triangles: number[], mates: Int32Array, size: number): ClosedSurface[] | null {
  const count = triangles.length / 3, flip = new Int8Array(count), box = boundsOf(p), centre = [0, 1, 2].map((axis) => (box[axis] + box[axis + 3]) / 2);
  const end = (side: number) => triangles[side % 3 === 2 ? side - 2 : side + 1];
  const parts: { faces: number[]; volume: number }[] = [];
  for (let seed = 0; seed < count; seed++) {
    if (flip[seed]) continue;
    const faces = [seed];
    flip[seed] = 1;
    for (let next = 0; next < faces.length; next++) for (let k = 0; k < 3; k++) {
      const side = faces[next] * 3 + k, mate = mates[side], other = Math.floor(mate / 3);
      // Neighbours wound alike run along their common side in opposite directions.
      const wanted = triangles[side] === end(mate) ? flip[faces[next]] : -flip[faces[next]];
      if (!flip[other]) { flip[other] = wanted; faces.push(other); } else if (flip[other] !== wanted) return null;
    }
    const kept = faces.reduce((sum, face) => sum + flip[face], 0);
    if (kept < 0) for (const face of faces) flip[face] = -flip[face];
    parts.push({ faces, volume: volumeOf(p, faces.flatMap((face) => wound(triangles, face, flip[face] < 0)), centre) });
  }
  // Slivers without a volume, such as a sheet folded on itself, bound nothing.
  const solid = parts.filter((part) => Math.abs(part.volume) > size ** 3 * 1e-12);
  const turned = solid.reduce((sum, part) => sum + part.volume, 0) < 0 ? -1 : 1;
  const bodies = solid.filter((part) => part.volume * turned > 0).map((part) => part.faces.flatMap((face) => wound(triangles, face, flip[face] < 0)));
  const place = new Int32Array(count);
  return solid.map(({ faces, volume }) => {
    const [a, b, c] = triangles.slice(faces[0] * 3, faces[0] * 3 + 3), middle = [0, 1, 2].map((axis) => (p[a * 3 + axis] + p[b * 3 + axis] + p[c * 3 + axis]) / 3);
    const cavity = volume * turned < 0 && bodies.some((body) => inside(p, body, middle));
    // Every surface is wound as a body, its volume positive; a cavity is a body taken away.
    const back = (face: number) => (flip[face] < 0) !== volume < 0;
    faces.forEach((face, index) => { place[face] = index; });
    const out: number[] = [], met = new Int32Array(faces.length * 3), normals = faces.map((face) => { const t = wound(triangles, face, back(face)), n = normalOf(p, t[0], t[1], t[2]), l = Math.hypot(...n); return n.map((value) => value / l); });
    /** Where a side goes when its triangle is wound the other way: corners a, c, b. */
    const moved = (side: number, turnedBack: boolean) => (turnedBack ? 2 - (side % 3) : side % 3);
    let flat = 0;
    faces.forEach((face, index) => {
      out.push(...wound(triangles, face, back(face)));
      let level = false;
      for (let k = 0; k < 3; k++) {
        const mate = mates[face * 3 + k], other = Math.floor(mate / 3), n = normals[index], m = normals[place[other]];
        met[index * 3 + moved(k, back(face))] = place[other] * 3 + moved(mate, back(other));
        level ||= n[0] * m[0] + n[1] * m[1] + n[2] * m[2] > 1 - 1e-12;
      }
      if (level) flat++;
    });
    return { triangles: out, mates: met, cavity, flat };
  });
}
const wound = (t: number[], face: number, back: boolean): number[] => (back ? [t[face * 3], t[face * 3 + 2], t[face * 3 + 1]] : [t[face * 3], t[face * 3 + 1], t[face * 3 + 2]]);
