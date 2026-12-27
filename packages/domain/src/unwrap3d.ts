/**
 * Texture coordinates for a body of any form (SC-0197): its skin is cut into patches that face one
 * of six sides, each laid flat without folding and packed in one square picture.
 */
export interface Unwrapped { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array; /** The corner of the first mesh each corner comes from. */ from: Uint32Array }
const SIDES = [[1, 2, 0, 1], [1, 2, 0, -1], [2, 0, 1, 1], [2, 0, 1, -1], [0, 1, 2, 1], [0, 1, 2, -1]] as const;

export function unwrap(positions: ArrayLike<number>, normals: ArrayLike<number>, indices: ArrayLike<number>, size: number, padding = 3): Unwrapped {
  const faces = indices.length / 3, side = new Int8Array(faces), next = neighbours(indices);
  for (let face = 0; face < faces; face++) {
    const n = [0, 1, 2].map((axis) => normals[indices[face * 3] * 3 + axis] + normals[indices[face * 3 + 1] * 3 + axis] + normals[indices[face * 3 + 2] * 3 + axis]), big = [0, 1, 2].reduce((best, axis) => (Math.abs(n[axis]) > Math.abs(n[best]) ? axis : best), 0);
    side[face] = big * 2 + (n[big] < 0 ? 1 : 0);
  }
  // Ragged borders take the side most of their neighbours have, if the face does look that way.
  for (let turn = 0; turn < 4; turn++) for (let face = 0; face < faces; face++) {
    const [a, b, c] = [next[face * 3], next[face * 3 + 1], next[face * 3 + 2]].map((other) => (other < 0 ? -1 : side[other])), most = a === b || a === c ? a : b === c ? b : -1;
    if (most >= 0 && most !== side[face] && facing(normals, indices, face, most) > 0.3) side[face] = most;
  }
  const patch = new Int32Array(faces).fill(-1), patches: { side: number; faces: number[] }[] = [];
  const grow = (first: number) => {
    const list = [first], made = patches.length;
    patch[first] = made;
    for (let at = 0; at < list.length; at++) for (let k = 0; k < 3; k++) { const other = next[list[at] * 3 + k]; if (other >= 0 && patch[other] < 0 && side[other] === side[first]) { patch[other] = made; list.push(other); } }
    return list;
  };
  for (let face = 0; face < faces; face++) if (patch[face] < 0) patches.push({ side: side[face], faces: grow(face) });
  const laid = patches.map(({ side: way, faces: list }) => {
    const [u, v] = SIDES[way]; let low = [Infinity, Infinity], high = [-Infinity, -Infinity];
    for (const face of list) for (let k = 0; k < 3; k++) { const at = indices[face * 3 + k] * 3, p = [positions[at + u], positions[at + v]]; low = low.map((value, i) => Math.min(value, p[i])); high = high.map((value, i) => Math.max(value, p[i])); }
    return { list, u, v, low, wide: high[0] - low[0], tall: high[1] - low[1], x: 0, y: 0 };
  }).sort((a, b) => b.tall - a.tall);
  // The largest scale at which all the patches fit, in rows from the tallest.
  const fits = (scale: number) => {
    let x = 0, y = 0, row = 0;
    for (const item of laid) {
      const w = Math.ceil(item.wide * scale) + padding * 2 + 1, h = Math.ceil(item.tall * scale) + padding * 2 + 1;
      if (w > size) return false;
      if (x + w > size) { x = 0; y += row; row = 0; }
      if (y + h > size) return false;
      item.x = x + padding + 0.5; item.y = y + padding + 0.5; x += w; row = Math.max(row, h);
    }
    return true;
  };
  let low = 0, high = 1;
  while (fits(high) && high < 1e9) { low = high; high *= 2; }
  for (let turn = 0; turn < 30; turn++) { const middle = (low + high) / 2; if (fits(middle)) low = middle; else high = middle; }
  fits(low);
  const out = { positions: [] as number[], normals: [] as number[], uvs: [] as number[], indices: [] as number[], from: [] as number[] };
  for (const { list, u, v, low: at, x, y } of laid) {
    const known = new Map<number, number>();
    for (const face of list) for (let k = 0; k < 3; k++) {
      const corner = indices[face * 3 + k];
      let made = known.get(corner);
      if (made === undefined) {
        known.set(corner, (made = out.from.length));
        out.from.push(corner);
        for (let axis = 0; axis < 3; axis++) { out.positions.push(positions[corner * 3 + axis]); out.normals.push(normals[corner * 3 + axis]); }
        out.uvs.push((x + (positions[corner * 3 + u] - at[0]) * low) / size, 1 - (y + (positions[corner * 3 + v] - at[1]) * low) / size);
      }
      out.indices.push(made);
    }
  }
  return { positions: new Float32Array(out.positions), normals: new Float32Array(out.normals), uvs: new Float32Array(out.uvs), indices: new Uint32Array(out.indices), from: new Uint32Array(out.from) };
}
function facing(normals: ArrayLike<number>, indices: ArrayLike<number>, face: number, side: number): number {
  const [, , axis, sign] = SIDES[side];
  return ((normals[indices[face * 3] * 3 + axis] + normals[indices[face * 3 + 1] * 3 + axis] + normals[indices[face * 3 + 2] * 3 + axis]) / 3) * sign;
}
/** The face across each side of each triangle, or -1. */
function neighbours(indices: ArrayLike<number>): Int32Array {
  const across = new Int32Array(indices.length).fill(-1), open = new Map<number, number>(), many = 2 ** 26;
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i], b = indices[i - (i % 3) + ((i + 1) % 3)], other = open.get(b * many + a);
    if (other === undefined) open.set(a * many + b, i);
    else { across[i] = Math.floor(other / 3); across[other] = Math.floor(i / 3); open.delete(b * many + a); }
  }
  return across;
}
