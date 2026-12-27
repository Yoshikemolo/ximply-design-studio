/**
 * Repairs extruded drawings whose bevel is larger than some corner or tip allows (SC-0175). Moving
 * the outline inwards then makes it run back over itself, and the flat cap made from it has gaps.
 * Such a mesh is a pile of rings along x, y or z: every ring that crosses itself is untangled by
 * drawing the points of the loose loop together where it crosses, and the caps are made again.
 */
/** `from` names the triangle each one was, corner for corner, or -1 for those of the new caps. */
export interface MendedMesh { positions: Float64Array; indices: Uint32Array; from: Int32Array }
/** A triangle, and which one of the mesh it is. */
type Tri = [number, number, number, number];
type P2 = readonly [number, number];

/** Rings of more points than this are left alone: the search compares every side with every other. */
const MAX_RING = 1500;
/**
 * How much of its ring may go. A loop that runs against the ring is what a bevel leaves past a tip,
 * and holds no material; one that runs along with it is a piece of the drawing, so only a trace may go.
 */
const MAX_AGAINST = 0.3, MAX_ALONG = 0.002;

const cross = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const apart = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const areaOf = (ring: readonly P2[]) => ring.reduce((sum, p, i) => { const q = ring[(i + 1) % ring.length]; return sum + (p[0] - ring[0][0]) * (q[1] - ring[0][1]) - (p[1] - ring[0][1]) * (q[0] - ring[0][0]); }, 0) / 2;

/** The mesh without its crossings, or null when it is not such a pile of rings or has nothing to repair. */
export function mendCaps(positions: ArrayLike<number>, indices: ArrayLike<number>): MendedMesh | null {
  const box = [0, 1, 2].map((axis) => { let low = Infinity, high = -Infinity; for (let i = axis; i < positions.length; i += 3) { low = Math.min(low, positions[i]); high = Math.max(high, positions[i]); } return high - low; });
  const near = Math.hypot(...box) * 2e-6;
  if (!(near > 0) || !Number.isFinite(near)) return null;
  // Corners at one place are one point.
  const cells = new Map<string, number>(), points: number[][] = [], names: number[] = [];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const p = [positions[i], positions[i + 1], positions[i + 2]], cell = p.map((v) => Math.floor(v / near));
    let name: number | undefined;
    for (let n = 0; n < 27 && name === undefined; n++) {
      const found = cells.get(`${cell[0] + (n % 3) - 1},${cell[1] + (Math.floor(n / 3) % 3) - 1},${cell[2] + Math.floor(n / 9) - 1}`);
      if (found !== undefined && Math.hypot(...p.map((v, axis) => v - points[found][axis])) <= near) name = found;
    }
    if (name === undefined) { name = points.length; points.push(p); cells.set(cell.join(), name); }
    names.push(name);
  }
  const triangles: Tri[] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const t: Tri = [names[indices[i]], names[indices[i + 1]], names[indices[i + 2]], i / 3];
    if (t[0] !== t[1] && t[1] !== t[2] && t[2] !== t[0]) triangles.push(t);
  }
  for (const axis of [2, 1, 0]) { const mended = mendAlong(axis, points, triangles, near); if (mended !== undefined) return mended; }
  return null;
}

/** Undefined when the mesh is not a pile of rings along the axis; null when it is one with nothing to repair, or beyond repair. */
function mendAlong(axis: number, points: readonly number[][], triangles: readonly Tri[], near: number): MendedMesh | null | undefined {
  // The heights at which points lie; a pile has few, each shared by a whole ring.
  const sorted = points.map((p, id) => ({ id, h: p[axis] })).sort((a, b) => a.h - b.h), level = new Int32Array(points.length);
  let top = 0;
  sorted.forEach((item, i) => { if (i && item.h - sorted[i - 1].h > near * 2) top++; level[item.id] = top; });
  if (top < 1 || (top + 1) * 3 > points.length) return undefined;
  // Turned so that the drawing is seen from above, its outline counter-clockwise.
  const flat = points.map((p): P2 => [p[(axis + 1) % 3], p[(axis + 2) % 3]]);
  const walls: Tri[] = [], runs = Array.from({ length: top + 1 }, () => new Map<number, number>());
  for (const t of triangles) {
    const levels = [level[t[0]], level[t[1]], level[t[2]]], low = Math.min(...levels), high = Math.max(...levels);
    if (low === high) { if (low !== 0 && low !== top) return undefined; continue; }
    if (high - low !== 1) return undefined;
    walls.push(t);
    for (let k = 0; k < 3; k++) {
      const a = t[k], b = t[(k + 1) % 3], c = t[(k + 2) % 3];
      if (level[a] !== level[b]) continue;
      // Each ring is read from the wall below it, and the lowest one from the wall above, which runs the way of the outline.
      if (level[c] < level[a] ? true : level[a] === 0) { const [from, to] = level[c] < level[a] ? [b, a] : [a, b]; if (runs[level[a]].has(from)) return null; runs[level[a]].set(from, to); }
    }
  }
  const moved = flat.map((p) => p), rings: number[][][] = [];
  let changed = false;
  for (const next of runs) {
    const found: number[][] = [];
    while (next.size) {
      const start = next.keys().next().value as number, ring: number[] = [];
      let at: number | undefined = start;
      while (at !== undefined && next.has(at)) { ring.push(at); const to: number = next.get(at)!; next.delete(at); at = to; }
      if (at !== start || ring.length < 3) return null;
      const outcome = untangle(ring, moved, near);
      if (outcome === null) return null;
      changed ||= outcome;
      found.push(ring);
    }
    if (!found.length) return null;
    rings.push(found);
  }
  if (!changed) return null;
  const out: Tri[] = [...walls], all = points.map((p) => [...p]);
  moved.forEach((p, id) => { all[id][(axis + 1) % 3] = p[0]; all[id][(axis + 2) % 3] = p[1]; });
  for (const [at, up] of [[0, false], [top, true]] as const) {
    const cap = capOf(rings[at], moved, near);
    if (!cap) return null;
    for (const [a, b, c] of cap) out.push(up ? [a, b, c, -1] : [a, c, b, -1]);
  }
  // Points drawn together leave triangles with no size behind.
  const place = new Map<string, number>(), same = all.map((p, id) => { const key = p.join(); if (!place.has(key)) place.set(key, id); return place.get(key)!; });
  const kept = out.map(([a, b, c, from]): Tri => [same[a], same[b], same[c], from]).filter(([a, b, c]) => a !== b && b !== c && c !== a);
  return { positions: Float64Array.from(all.flat()), indices: Uint32Array.from(kept.flatMap(([a, b, c]) => [a, b, c])), from: Int32Array.from(kept, (t) => t[3]) };
}

/** An outline as x, y pairs without the small loops where it crosses itself, or null when it has none or they are too large to go. */
export function untangled(outline: readonly number[]): number[] | null {
  const at = Array.from({ length: outline.length >> 1 }, (_, i): P2 => [outline[i * 2], outline[i * 2 + 1]]), wide = [0, 1].map((axis) => { let low = Infinity, high = -Infinity; for (const p of at) { low = Math.min(low, p[axis]); high = Math.max(high, p[axis]); } return high - low; });
  return untangle(at.map((_, i) => i), at, Math.hypot(wide[0], wide[1]) * 2e-6) ? at.flatMap((p) => [...p]) : null;
}
/** Draws the loose loops of a ring together at the place where it meets itself. Whether it changed, or null when what would go is too large. */
function untangle(ring: readonly number[], at: P2[], near: number): boolean | null {
  if (ring.length > MAX_RING) return null;
  const total = areaOf(ring.map((id) => at[id])), whole = Math.abs(total);
  if (!(whole > near * near)) return null;
  let changed = false, against = 0, along = 0;
  for (let pass = 0; pass < ring.length * 4; pass++) {
    // The ring as places, each with the points drawn together there.
    const spots: { p: P2; ids: number[] }[] = [];
    for (const id of ring) { const last = spots.at(-1); if (last && apart(last.p, at[id]) <= near) last.ids.push(id); else spots.push({ p: at[id], ids: [id] }); }
    while (spots.length > 1 && apart(spots[0].p, spots.at(-1)!.p) <= near) spots[0].ids.unshift(...spots.pop()!.ids);
    const n = spots.length;
    if (n < 3) return null;
    const meeting = firstMeeting(spots.map((spot) => spot.p), near);
    if (!meeting) return changed;
    // The spots after side i up to the start of side j are one loop; the others are the second one.
    const { i, j, place } = meeting, inner = Array.from({ length: j - i }, (_, k) => i + 1 + k), outer = Array.from({ length: n - (j - i) }, (_, k) => (j + 1 + k) % n);
    const size = (list: readonly number[]) => areaOf([place, ...list.map((k) => spots[k].p)]) * Math.sign(total), loose = size(inner) <= size(outer) ? inner : outer, gone = size(loose);
    if (gone < 0) against -= gone; else along += gone;
    if (against > whole * MAX_AGAINST || along > whole * MAX_ALONG) return null;
    for (const k of loose) for (const id of spots[k].ids) at[id] = place;
    changed = true;
  }
  return null;
}
/** The first two sides of a ring that cross, touch or run back over each other, and where. */
function firstMeeting(p: readonly P2[], near: number): { i: number; j: number; place: P2 } | null {
  const n = p.length;
  // A corner where the ring turns straight back.
  for (let b = 0; b < n; b++) {
    const a = p[(b + n - 1) % n], c = p[(b + 1) % n], back = (a[0] - p[b][0]) * (c[0] - p[b][0]) + (a[1] - p[b][1]) * (c[1] - p[b][1]);
    if (back <= 0) continue;
    const short = Math.min(apart(a, p[b]), apart(c, p[b])), long = Math.max(apart(a, p[b]), apart(c, p[b]));
    if (Math.abs(cross(p[b], a, c)) / long > near || short <= 0) continue;
    const place = apart(a, p[b]) < apart(c, p[b]) ? a : c;
    // Only the corner itself goes: the loop between the side before it and the side after it.
    return b > 0 ? { i: b - 1, j: b, place } : { i: 0, j: n - 1, place };
  }
  const low = p.map((a, i) => [Math.min(a[0], p[(i + 1) % n][0]), Math.min(a[1], p[(i + 1) % n][1])]), high = p.map((a, i) => [Math.max(a[0], p[(i + 1) % n][0]), Math.max(a[1], p[(i + 1) % n][1])]);
  // Sides are filed by the squares their boxes touch, so that each is compared only with those near it.
  const least = [0, 1].map((axis) => low.reduce((v, q) => Math.min(v, q[axis]), Infinity)), most = [0, 1].map((axis) => high.reduce((v, q) => Math.max(v, q[axis]), -Infinity));
  const across = Math.max(1, Math.ceil(Math.sqrt(n))), step = Math.max(near, (Math.max(most[0] - least[0], most[1] - least[1]) + near * 4) / across), cells: number[][] = Array.from({ length: across * across }, () => []);
  const square = (value: number, axis: number) => Math.max(0, Math.min(across - 1, Math.floor((value - least[axis] + near * 2) / step)));
  const squares = low.map((from, i) => { const out: number[] = []; for (let x = square(from[0] - near, 0); x <= square(high[i][0] + near, 0); x++) for (let y = square(from[1] - near, 1); y <= square(high[i][1] + near, 1); y++) out.push(x * across + y); return out; });
  squares.forEach((list, i) => { for (const cell of list) cells[cell].push(i); });
  for (let i = 0; i < n; i++) for (const j of [...new Set(squares[i].flatMap((cell) => cells[cell]))].sort((a, b) => a - b)) {
    if (j < i + 2 || (i === 0 && j === n - 1) || low[i][0] > high[j][0] + near || low[j][0] > high[i][0] + near || low[i][1] > high[j][1] + near || low[j][1] > high[i][1] + near) continue;
    const place = meet(p[i], p[i + 1], p[j], p[(j + 1) % n], near);
    if (place) return { i, j, place };
  }
  return null;
}
/** Where two sides cross or touch. */
function meet(a: P2, b: P2, c: P2, d: P2, near: number): P2 | null {
  for (const [q, from, to] of [[a, c, d], [b, c, d], [c, a, b], [d, a, b]] as const) {
    const long = apart(from, to), t = ((q[0] - from[0]) * (to[0] - from[0]) + (q[1] - from[1]) * (to[1] - from[1])) / long;
    if (t >= -near && t <= long + near && Math.abs(cross(from, to, q)) / long <= near) return q;
  }
  const s = cross(c, d, a), t = cross(c, d, b), u = cross(a, b, c), v = cross(a, b, d);
  if (s * t >= 0 || u * v >= 0) return null;
  const k = s / (s - t);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

/** The region between rings as triangles that use every one of their points, or null when it cannot be told. */
function capOf(rings: readonly (readonly number[])[], at: readonly P2[], near: number): number[][] | null {
  const loops = rings.map((ring) => ring.filter((id, i) => apart(at[id], at[ring[(i + ring.length - 1) % ring.length]]) > 0)).filter((ring) => ring.length > 2).map((ring) => ({ ring, area: areaOf(ring.map((id) => at[id])) }));
  const outlines = loops.filter((loop) => loop.area > 0).sort((a, b) => a.area - b.area).map((loop) => ({ ...loop, holes: [] as number[][] })), out: number[][] = [];
  for (const hole of loops.filter((loop) => loop.area < 0)) {
    const home = outlines.find((outline) => outline.area > -hole.area && within(at[hole.ring[0]], outline.ring.map((id) => at[id])));
    if (!home) return null;
    home.holes.push(hole.ring);
  }
  for (const { ring, holes } of outlines) {
    const joined = bridge(ring, holes, at), cut = joined && clip(joined, at, near);
    if (!cut) return null;
    out.push(...cut);
  }
  return out;
}
function within(q: P2, ring: readonly P2[]): boolean {
  let inside = false;
  ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; if (a[1] > q[1] !== b[1] > q[1] && q[0] < a[0] + ((q[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside; });
  return inside;
}
/** One loop through an outline and its holes, joined by the shortest cuts that cross nothing. */
function bridge(outline: readonly number[], holes: readonly (readonly number[])[], at: readonly P2[]): number[] | null {
  let loop = [...outline];
  const left = holes.map((hole) => [...hole]);
  while (left.length) {
    const pairs: { hole: number; i: number; j: number; long: number }[] = [];
    left.forEach((hole, which) => loop.forEach((a, i) => { let j = 0; for (let k = 1; k < hole.length; k++) if (apart(at[a], at[hole[k]]) < apart(at[a], at[hole[j]])) j = k; pairs.push({ hole: which, i, j, long: apart(at[a], at[hole[j]]) }); }));
    pairs.sort((a, b) => a.long - b.long);
    const free = pairs.find(({ hole, i, j }) => {
      const a = at[loop[i]], b = at[left[hole][j]];
      return [loop, ...left].every((ring) => ring.every((id, k) => {
        const c = at[id], d = at[ring[(k + 1) % ring.length]];
        if ([c, d].some((q) => (q[0] === a[0] && q[1] === a[1]) || (q[0] === b[0] && q[1] === b[1]))) return true;
        return !(cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0);
      }));
    });
    if (!free) return null;
    const [hole] = left.splice(free.hole, 1);
    loop = [...loop.slice(0, free.i + 1), ...hole.slice(free.j), ...hole.slice(0, free.j + 1), ...loop.slice(free.i)];
  }
  return loop;
}
/** Ears cut from a loop, the fairest first; no point is left on a side without being its corner. */
function clip(loop: number[], at: readonly P2[], near: number): number[][] | null {
  const out: number[][] = [], equal = (a: P2, b: P2) => a[0] === b[0] && a[1] === b[1];
  const fair = (i: number): number => {
    const n = loop.length, [a, b, c] = [at[loop[(i + n - 1) % n]], at[loop[i]], at[loop[(i + 1) % n]]], own = cross(a, b, c), long = Math.max(apart(a, b), apart(b, c), apart(c, a));
    if (own <= long * near * 0.1) return -1;
    const left = Math.min(a[0], b[0], c[0]) - near, right = Math.max(a[0], b[0], c[0]) + near, under = Math.min(a[1], b[1], c[1]) - near, over = Math.max(a[1], b[1], c[1]) + near;
    for (const id of loop) {
      const q = at[id];
      if (q[0] < left || q[0] > right || q[1] < under || q[1] > over || equal(q, a) || equal(q, b) || equal(q, c)) continue;
      if (cross(a, b, q) >= 0 && cross(b, c, q) >= 0 && cross(c, a, q) >= -long * near * 0.1) return -1;
    }
    return own / (long * long);
  };
  let scores = loop.map((_, i) => fair(i));
  while (loop.length > 3) {
    const n = loop.length, i = scores.reduce((best, score, k) => (score > scores[best] ? k : best), 0);
    if (scores[i] < 0) return null;
    out.push([loop[(i + n - 1) % n], loop[i], loop[(i + 1) % n]]);
    loop.splice(i, 1); scores.splice(i, 1);
    // Cutting an ear changes its two neighbours, and may free ears that its corner was in the way of.
    if (loop.length < 60 || Math.max(...scores) < 0) scores = loop.map((_, k) => fair(k)); else for (const k of [(i + n - 2) % (n - 1), i % (n - 1)]) scores[k] = fair(k);
  }
  if (cross(at[loop[0]], at[loop[1]], at[loop[2]]) > 0) out.push(loop);
  return out;
}
