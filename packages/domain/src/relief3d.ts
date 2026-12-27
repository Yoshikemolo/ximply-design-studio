import { fillTriangle, type Sight, sightOf, type Sighted } from "./project3d";

/** A fold, a hollow or a swelling traced on a picture of the object (SC-0198); a path of one point is a dent or a bump. */
export interface Stroke { /** Across and up in the axes of the side, in metres. */ path: [number, number][]; /** Across the whole of it, in metres. */ width: number; /** How far it stands out, or goes in if negative. */ depth: number }
const GRID = 700;
/** Tells which points of the skin a camera sees, and nothing else in front of them. */
export function seenFrom(bodies: readonly { positions: Float32Array; indices: Uint32Array }[], sight: Sight): (x: number, y: number, z: number, nx: number, ny: number, nz: number) => boolean {
  const { near, wide, unit, low } = depths(bodies, sight), at4 = [0, 0, 0, 1];
  return (x, y, z, nx, ny, nz) => {
    const way = sight.toward(x, y, z), front = way[0] * nx + way[1] * ny + way[2] * nz;
    if (front < 0.02) return false;
    sight.see(x, y, z, at4);
    return near[Math.round((at4[1] - low[1]) / unit) * wide + Math.round((at4[0] - low[0]) / unit)] - at4[2] <= (unit * 6) / Math.max(0.1, front);
  };
}
/** How near the skin is in each cell of a grid over what a side sees; the grid is that of `over`, if given, to compare both. */
export function depths(bodies: readonly { positions: Float32Array; indices: Uint32Array }[], sight: Sight, over: readonly { positions: Float32Array }[] = bodies) {
  const low = [Infinity, Infinity], high = [-Infinity, -Infinity], at4 = [0, 0, 0, 1];
  let larger = 1;
  for (const { positions: p } of over) for (let i = 0; i < p.length; i += 3) { sight.see(p[i], p[i + 1], p[i + 2], at4); larger = Math.max(larger, at4[3]); for (let k = 0; k < 2; k++) { low[k] = Math.min(low[k], at4[k]); high[k] = Math.max(high[k], at4[k]); } }
  const unit = Math.max(high[0] - low[0], high[1] - low[1], 1e-9) / GRID, wide = Math.ceil((high[0] - low[0]) / unit) + 2, tall = Math.ceil((high[1] - low[1]) / unit) + 2, near = new Float32Array(wide * tall).fill(-Infinity);
  for (const { positions: p, indices } of bodies) for (let i = 0; i < indices.length; i += 3) {
    const corners = [0, 1, 2].map((k) => { const o = indices[i + k] * 3; sight.see(p[o], p[o + 1], p[o + 2], at4); return [(at4[0] - low[0]) / unit, (at4[1] - low[1]) / unit, at4[2]]; });
    fillTriangle(corners, wide, tall, (at, a, b, c) => { near[at] = Math.max(near[at], a * corners[0][2] + b * corners[1][2] + c * corners[2][2]); });
  }
  return { near, wide, unit, low, larger };
}
/** Raises or sinks, along the way it faces, the skin that a side sees under some strokes: they lie on it wherever it is. */
export function traceRelief(bodies: readonly { positions: Float32Array; normals: Float32Array; indices: Uint32Array }[], side: Sighted, strokes: readonly Stroke[]): void {
  if (!strokes.length || !bodies.length) return;
  const sight = sightOf(side), { near, wide, unit, low, larger } = depths(bodies, sight), at4 = [0, 0, 0, 1];
  const boxes = strokes.map(({ path, width }) => ({ low: [0, 1].map((k) => Math.min(...path.map((point) => point[k])) - (width * larger) / 2), high: [0, 1].map((k) => Math.max(...path.map((point) => point[k])) + (width * larger) / 2) }));
  for (const { positions: p, normals: n } of bodies) for (let i = 0; i < p.length; i += 3) {
    const way = sight.toward(p[i], p[i + 1], p[i + 2]), front = way[0] * n[i] + way[1] * n[i + 1] + way[2] * n[i + 2];
    if (front < 0.1) continue;
    sight.see(p[i], p[i + 1], p[i + 2], at4);
    const [u, v, deep, scale] = at4, cell = Math.round((v - low[1]) / unit) * wide + Math.round((u - low[0]) / unit);
    // What is behind something else is not what was traced.
    if (near[cell] - deep > (unit * 6) / front) continue;
    let step = 0;
    for (const [k, { path, width, depth }] of strokes.entries()) {
      const box = boxes[k];
      if (u < box.low[0] || v < box.low[1] || u > box.high[0] || v > box.high[1]) continue;
      // A fold starts and ends in nothing, thinner and lower to both ends.
      const { away, along } = distanceTo(path, u, v), end = tapered(path, along), far = away / ((width * scale * (0.4 + 0.6 * end)) / 2);
      if (far < 1) step += depth * end * (1 - far * far) ** 2;
    }
    if (step) { const share = Math.min(1, front * 2); for (let axis = 0; axis < 3; axis++) p[i + axis] += n[i + axis] * step * share; }
  }
}
/** How much of a stroke there is at a part of its way: all of it but near its ends, unless it comes back to where it starts. */
function tapered(path: readonly [number, number][], along: number): number {
  if (path.length < 2) return 1;
  const [a, b] = [path[0], path[path.length - 1]], long = path.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0), 0);
  if (path.length > 2 && Math.hypot(a[0] - b[0], a[1] - b[1]) < long * 0.05) return 1;
  const t = Math.min(1, Math.min(along, 1 - along) / 0.35);
  return t * t * (3 - 2 * t);
}
/** How far a point is from a path and which part of its way is the nearest. */
function distanceTo(path: readonly [number, number][], u: number, v: number): { away: number; along: number } {
  if (path.length === 1) return { away: Math.hypot(u - path[0][0], v - path[0][1]), along: 0.5 };
  let least = Infinity, at = 0, gone = 0;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], dx = path[i][0] - ax, dy = path[i][1] - ay, t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1)));
    const away = Math.hypot(u - ax - dx * t, v - ay - dy * t), long = Math.hypot(dx, dy);
    if (away < least) { least = away; at = gone + long * t; }
    gone += long;
  }
  return { away: least, along: gone ? at / gone : 0.5 };
}
/** Splits the faces of a mesh where a form is finer than they are, so that it has points enough; the mesh stays closed. */
export function densify(body: { positions: Float32Array; normals: Float32Array; indices: Uint32Array; /** Other values of each point. */ values?: Float32Array[] }, wanted: (x: number, y: number, z: number, long: number) => boolean, turns = 2, most = 400_000): void {
  for (let turn = 0; turn < turns && body.indices.length / 3 < most; turn++) {
    const { positions: p, normals: n, indices } = body, count = p.length / 3, middles = new Map<number, number>(), ends: number[] = [], points: number[] = [], ways: number[] = [], faces: number[] = [];
    const middle = (a: number, b: number): number => {
      const key = Math.min(a, b) * count + Math.max(a, b), known = middles.get(key);
      if (known !== undefined) return known;
      const at = [0, 1, 2].map((k) => (p[a * 3 + k] + p[b * 3 + k]) / 2), long = Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
      const made = wanted(at[0], at[1], at[2], long) ? count + points.length / 3 : -1;
      if (made >= 0) { points.push(...at); ends.push(a, b); const way = [0, 1, 2].map((k) => n[a * 3 + k] + n[b * 3 + k]), size = Math.hypot(...way) || 1; ways.push(...way.map((value) => value / size)); }
      middles.set(key, made);
      return made;
    };
    for (let i = 0; i < indices.length; i += 3) {
      const corners = [indices[i], indices[i + 1], indices[i + 2]], cut = [0, 1, 2].map((k) => middle(corners[k], corners[(k + 1) % 3])), many = cut.filter((at) => at >= 0).length;
      if (!many) { faces.push(...corners); continue; }
      if (many === 3) { faces.push(corners[0], cut[0], cut[2], cut[0], corners[1], cut[1], cut[2], cut[1], corners[2], cut[0], cut[1], cut[2]); continue; }
      // Turned so that the first edge is cut, and with two of them the second one too.
      const start = many === 1 ? cut.findIndex((at) => at >= 0) : [0, 1, 2].find((k) => cut[k] >= 0 && cut[(k + 1) % 3] >= 0)!, [a, b, c] = [0, 1, 2].map((k) => corners[(start + k) % 3]), x = cut[start], y = cut[(start + 1) % 3];
      if (many === 1) faces.push(a, x, c, x, b, c); else faces.push(x, b, y, a, x, y, a, y, c);
    }
    if (!points.length) return;
    const join = (old: Float32Array, more: number[]) => { const out = new Float32Array(old.length + more.length); out.set(old); out.set(more, old.length); return out; };
    body.positions = join(p, points); body.normals = join(n, ways); body.indices = Uint32Array.from(faces);
    body.values = body.values?.map((list) => join(list, Array.from({ length: ends.length / 2 }, (_, i) => (list[ends[i * 2]] + list[ends[i * 2 + 1]]) / 2)));
  }
}
/**
 * Takes the small spikes out of a skin and leaves its forms: each turn goes towards the middle of its
 * neighbours and then a little more back, so that nothing shrinks.
 */
export function evenOut({ positions: p, indices }: { positions: Float32Array; indices: Uint32Array }, turns: number): void {
  const count = p.length / 3, sum = new Float32Array(p.length), near = new Uint16Array(count);
  for (const at of indices) near[at] += 2;
  for (let turn = 0; turn < turns * 2; turn++) {
    sum.fill(0);
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
      for (let k = 0; k < 3; k++) { sum[a + k] += p[b + k] + p[c + k]; sum[b + k] += p[a + k] + p[c + k]; sum[c + k] += p[a + k] + p[b + k]; }
    }
    const share = turn & 1 ? -0.53 : 0.5;
    for (let i = 0; i < p.length; i++) { const many = near[(i / 3) | 0]; if (many) p[i] += (sum[i] / many - p[i]) * share; }
  }
}
/** Whether a point lies under a stroke much finer than an edge there. */
export function finerThan(side: Sighted, strokes: readonly Stroke[]): (x: number, y: number, z: number, long: number) => boolean {
  const sight = sightOf(side), at = [0, 0, 0, 1];
  return (x, y, z, long) => {
    sight.see(x, y, z, at);
    return strokes.some(({ path, width }) => width < long * 5 && distanceTo(path, at[0], at[1]).away < width * at[3] * 0.7);
  };
}
