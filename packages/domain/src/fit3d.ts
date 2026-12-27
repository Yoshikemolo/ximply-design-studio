import { type Body, type SidePicture, type Sight, type Station, type Turn, fillTriangle, sightOf } from "./project3d";
import type { Vec3 } from "./scene3d";
import { shade } from "./sculpt3d";

/**
 * Makes the outline of a body the outline drawn of it from each side (SC-0198). The edges of the
 * body are drawn towards the edges of the drawings, and all that lies between moves along through
 * one smooth field, so that no ridge or fold appears.
 */
const TALL = 288, ROUNDS = [6, 6, 10, 10, 16, 16, 24, 24, 32, 32];
/** No point moves further than this part of the body in all: beyond it the drawing shows something else. */
const MOST = 0.14;
export interface Outline { side: SidePicture; mask: Uint8Array; wide: number; tall: number; scale: number; nearest: Int32Array; out: Float32Array }

/** The nearest set cell of each cell of a grid, by two passes over its neighbours. */
export function nearestOf(set: Uint8Array, wide: number, tall: number): Int32Array {
  const near = new Int32Array(set.length).fill(-1);
  for (let at = 0; at < set.length; at++) if (set[at]) near[at] = at;
  const far = (at: number, x: number, y: number) => (near[at] < 0 ? Infinity : (near[at] % wide - x) ** 2 + (Math.floor(near[at] / wide) - y) ** 2);
  const pass = (backwards: boolean) => {
    const by = backwards ? 1 : -1, steps = [[by, 0], [0, by], [1, by], [-1, by]];
    for (let j = 0; j < tall; j++) for (const flip of [false, true]) for (let i = 0; i < wide; i++) {
      const y = backwards ? tall - 1 - j : j, x = backwards !== flip ? wide - 1 - i : i, at = y * wide + x;
      let best = far(at, x, y);
      for (const [dx, dy] of flip ? [[-by, 0]] : steps) {
        const u = x + dx, v = y + dy;
        if (u < 0 || v < 0 || u >= wide || v >= tall || near[v * wide + u] < 0) continue;
        const other = near[v * wide + u], d = (other % wide - x) ** 2 + (Math.floor(other / wide) - y) ** 2;
        if (d < best) { best = d; near[at] = other; }
      }
    }
  };
  pass(false); pass(true);
  return near;
}
function rim(mask: Uint8Array, wide: number, tall: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 1; y < tall - 1; y++) for (let x = 1; x < wide - 1; x++) { const at = y * wide + x; if (mask[at] && !(mask[at - 1] && mask[at + 1] && mask[at - wide] && mask[at + wide])) out[at] = 1; }
  return out;
}
/** Which way is out of a mask at each cell of its rim, from how it thins out around it. */
function outward(mask: Uint8Array, edge: Uint8Array, wide: number, tall: number): Float32Array {
  const out = new Float32Array(mask.length * 2), reach = 3;
  for (let at = 0; at < mask.length; at++) if (edge[at]) {
    const x = at % wide, y = Math.floor(at / wide);
    let nx = 0, ny = 0;
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) if (mask[(y + dy) * wide + x + dx]) { nx -= dx; ny -= dy; }
    const long = Math.hypot(nx, ny) || 1;
    out[at * 2] = nx / long; out[at * 2 + 1] = ny / long;
  }
  return out;
}
/** Room for a body that is larger than its drawing, as far as it may be moved. */
const MARGIN = 48;
/** The outline of a drawing on a grid of its own, with room around it. */
export function outlineOf(side: SidePicture): Outline | null {
  if (!side.mask) return null;
  const { box, pixels } = side, scale = TALL / Math.max(box.height, box.width), wide = Math.ceil(box.width * scale) + MARGIN * 2, tall = Math.ceil(box.height * scale) + MARGIN * 2, mask = new Uint8Array(wide * tall);
  for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) {
    const px = Math.floor(box.x + (x - MARGIN + 0.5) / scale), py = Math.floor(box.y + (y - MARGIN + 0.5) / scale);
    if (px >= 0 && py >= 0 && px < pixels.width && py < pixels.height && side.mask[py * pixels.width + px]) mask[y * wide + x] = 1;
  }
  const edge = rim(mask, wide, tall);
  return { side, mask, wide, tall, scale, nearest: nearestOf(edge, wide, tall), out: outward(mask, edge, wide, tall) };
}

/** How much room the bodies take as a side sees them. */
function seenBox(side: SidePicture, bodies: readonly Body[]): { low: number[]; high: number[] } {
  const sight = sightOf(side), low = [Infinity, Infinity], high = [-Infinity, -Infinity], at = [0, 0, 0, 0];
  for (const { positions: p } of bodies) for (let i = 0; i < p.length; i += 3) { sight.see(p[i], p[i + 1], p[i + 2], at); for (let k = 0; k < 2; k++) { if (at[k] < low[k]) low[k] = at[k]; if (at[k] > high[k]) high[k] = at[k]; } }
  return { low, high };
}
/** How the grid of a drawing lies on the object: by its height, or its depth from above, and its middle. */
interface Laid { u0: number; v0: number; unit: number }
function lay(outline: Outline, bodies: readonly Body[], depth: number | null): Laid {
  const { low, high } = seenBox(outline.side, bodies);
  // One measure for both ways: a drawing keeps its proportions, and the body takes them.
  const unit = (outline.side.side === "top" && depth ? depth : high[1] - low[1]) / Math.max(1, outline.tall - MARGIN * 2);
  return { unit, u0: (low[0] + high[0]) / 2 - (unit * outline.wide) / 2, v0: outline.side.side === "top" ? (low[1] + high[1]) / 2 - (unit * outline.tall) / 2 : low[1] - unit * MARGIN };
}
/** Where a point of a drawing lies, across and up in the axes of its side. */
function spotOf(outline: Outline, bodies: readonly Body[], depth: number | null, across: number, down: number): [number, number] {
  const { u0, v0, unit } = lay(outline, bodies, depth), { side: { box }, scale, tall } = outline;
  return [u0 + (across * box.width * scale + MARGIN) * unit, v0 + (tall - down * box.height * scale - MARGIN) * unit];
}
/** The same before anything is moved. */
export function spotsOn(bodies: readonly Body[]): (side: SidePicture, across: number, down: number) => [number, number] | null {
  const known = new Map<SidePicture, Outline | null>();
  return (side, across, down) => { if (!known.has(side)) known.set(side, outlineOf(side)); const outline = known.get(side)!; return outline ? spotOf(outline, bodies, null, across, down) : null; };
}
/** The point that several sides see each at a place of its own, starting from where it was thought to be: that settles what none of them shows. */
export function meet(start: Vec3, seen: readonly { sight: Sight; spot: readonly [number, number] }[]): Vec3 {
  const at = [...start] as Vec3, view = [0, 0, 0, 1];
  for (let turn = 0; turn < 8; turn++) {
    // Least squares, held a little to the first guess along what is not seen.
    const m = [[1e-3, 0, 0], [0, 1e-3, 0], [0, 0, 1e-3]], r = at.map((value, axis) => (start[axis] - value) * 1e-3);
    for (const { sight, spot } of seen) {
      sight.see(...at, view);
      for (const [k, axis] of [sight.right, sight.up].entries()) {
        // A near camera also sees a point move across when it comes closer.
        const way = sight.toward(...at), lean = axis.reduce((sum, value, n) => sum + value * way[n], 0) / Math.max(0.2, sight.from.reduce((sum, value, n) => sum + value * way[n], 0));
        const row = axis.map((value, n) => value - lean * sight.from[n]), off = (spot[k] - view[k]) / view[3];
        for (let i = 0; i < 3; i++) { r[i] += row[i] * off; for (let j = 0; j < 3; j++) m[i][j] += row[i] * row[j]; }
      }
    }
    const step = solve3(m, r);
    for (let axis = 0; axis < 3; axis++) at[axis] += step[axis];
    if (Math.hypot(...step) < 1e-7) break;
  }
  return at;
}
function solve3([a, b, c]: number[][], r: number[]): Vec3 {
  const det = (x: number[], y: number[], z: number[]) => x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]), all = det(a, b, c) || 1e-12;
  return [0, 1, 2].map((k) => { const put = (row: number[], value: number) => row.map((old, n) => (n === k ? value : old)); return det(put(a, r[0]), put(b, r[1]), put(c, r[2])) / all; }) as Vec3;
}
/** How much of two outlines is the same, from 0 to 1. */
export function likeness(outline: Outline, bodies: readonly Body[], depth: number | null = null): number {
  const mask = maskOf(outline, bodies, lay(outline, bodies, depth));
  let both = 0, any = 0;
  for (let at = 0; at < mask.length; at++) { if (mask[at] && outline.mask[at]) both++; if (mask[at] || outline.mask[at]) any++; }
  return any ? both / any : 0;
}
function maskOf({ side, wide, tall }: Outline, bodies: readonly Body[], { u0, v0, unit }: Laid): Uint8Array {
  const sight = sightOf(side), at = [0, 0, 0, 0], mask = new Uint8Array(wide * tall), p = [[0, 0], [0, 0], [0, 0]], put = (at: number) => { mask[at] = 1; };
  for (const { positions, indices } of bodies) for (let i = 0; i < indices.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const o = indices[i + k] * 3;
      sight.see(positions[o], positions[o + 1], positions[o + 2], at);
      p[k][0] = (at[0] - u0) / unit - 0.5; p[k][1] = tall - (at[1] - v0) / unit - 0.5;
    }
    fillTriangle(p, wide, tall, put);
  }
  return mask;
}

/** How far the angle and the lens said of a view may be from the true ones, in degrees. */
const ASKEW = 16, WIDEST = 70;
/** Where a camera is that sees the bodies under some angle. */
export function stationOf(side: SidePicture, bodies: readonly Body[], lens: number): Station | undefined {
  if (!(lens > 0.5)) return undefined;
  const low: Vec3 = [Infinity, Infinity, Infinity], high: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const { positions: p } of bodies) for (let i = 0; i < p.length; i++) { low[i % 3] = Math.min(low[i % 3], p[i]); high[i % 3] = Math.max(high[i % 3], p[i]); }
  const box = seenBox({ ...side, station: undefined }, bodies);
  const reach = Math.max(box.high[0] - box.low[0], box.high[1] - box.low[1]);
  return { reach, mid: low.map((value, axis) => (value + high[axis]) / 2) as Vec3, far: reach / 2 / Math.tan((Math.min(WIDEST, lens) * Math.PI) / 360) };
}
/**
 * The camera near the one said from which the bodies look most like the picture: its angle, and
 * how near it was, which are hard to tell by eye. A view said to be flat stays flat.
 */
export function trueView(side: SidePicture, bodies: readonly Body[], off: (side: SidePicture) => number = () => 0): { turn: Turn; lens: number; station?: Station } {
  const said = side.turn ?? [0, 0], near = side.lens ?? 0, outline = outlineOf(side), first = stationOf(side, bodies, near);
  const station = (lens: number): Station | undefined => first && { ...first, far: first.reach / 2 / Math.tan((lens * Math.PI) / 360) };
  if (!outline) return { turn: said, lens: near, station: first };
  const alike = (a: number, b: number, lens: number) => { const from = { ...side, turn: [a, b] as Turn, station: station(lens) }; return likeness({ ...outline, side: from }, bodies) - 3 * off(from) - 0.003 * Math.hypot(a - said[0], 2 * (b - said[1])) - 0.003 * Math.abs(lens - near); };
  let best = [said[0], said[1], near], most = alike(said[0], said[1], near);
  for (const step of [8, 4, 2, 1]) for (let moved = true; moved;) {
    moved = false;
    for (const by of [[step, 0, 0], [-step, 0, 0], [0, step / 2, 0], [0, -step / 2, 0], ...(first ? [[0, 0, step], [0, 0, -step]] : [])]) {
      const next = best.map((value, k) => value + by[k]);
      if (Math.hypot(next[0] - said[0], next[1] - said[1]) > ASKEW || Math.abs(next[1]) > 80 || (first && (next[2] < 1 || next[2] > WIDEST || Math.abs(next[2] - near) > ASKEW))) continue;
      const here = alike(next[0], next[1], next[2]);
      if (here > most + 1e-6) { most = here; best = next; moved = true; }
    }
  }
  return { turn: [best[0], best[1]], lens: best[2], station: station(best[2]) };
}

/** A smooth field of steps in space, known at some points and carried from them to everywhere. */
export class StepField {
  private readonly levels: { size: number; steps: Float32Array; sure: Float32Array }[] = [];
  constructor(private readonly low: Vec3, private readonly span: number, size: number) {
    for (let at = size; ; at = Math.ceil(at / 2)) { this.levels.push({ size: at, steps: new Float32Array(at ** 3 * 3), sure: new Float32Array(at ** 3 * 3) }); if (at === 1) break; }
  }
  /** One step known along some axis at a point. */
  add(at: Vec3, axis: number, step: number, sure: number): void {
    const { size, steps, sure: known } = this.levels[0], [i, j, k] = at.map((value, n) => Math.max(0, Math.min(size - 1, Math.floor(((value - this.low[n]) / this.span) * size)))), cell = (i + size * (j + size * k)) * 3 + axis;
    steps[cell] += step * sure; known[cell] += sure;
  }
  /** Carries what is known up to coarser grids and back to where nothing was. */
  settle(): void {
    for (let level = 1; level < this.levels.length; level++) {
      const fine = this.levels[level - 1], coarse = this.levels[level];
      for (let k = 0; k < fine.size; k++) for (let j = 0; j < fine.size; j++) for (let i = 0; i < fine.size; i++) for (let axis = 0; axis < 3; axis++) {
        const from = (i + fine.size * (j + fine.size * k)) * 3 + axis, to = ((i >> 1) + coarse.size * ((j >> 1) + coarse.size * (k >> 1))) * 3 + axis, share = fine.sure[from] ? Math.min(1, 4 / fine.sure[from]) : 0;
        coarse.steps[to] += fine.steps[from] * share; coarse.sure[to] += fine.sure[from] * share;
      }
    }
    for (const { steps, sure } of this.levels) for (let at = 0; at < steps.length; at++) if (sure[at]) steps[at] /= sure[at];
    for (let level = this.levels.length - 2; level >= 0; level--) {
      const { size, steps, sure } = this.levels[level], out = [0, 0, 0];
      for (let k = 0; k < size; k++) for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
        this.sample(level + 1, (i + 0.5) / size, (j + 0.5) / size, (k + 0.5) / size, out);
        for (let axis = 0; axis < 3; axis++) { const at = (i + size * (j + size * k)) * 3 + axis, trust = sure[at] / (sure[at] + 2); steps[at] = steps[at] * trust + out[axis] * (1 - trust); }
      }
    }
  }
  private sample(level: number, x: number, y: number, z: number, out: number[]): void {
    const { size, steps } = this.levels[level], at = [x, y, z].map((value) => Math.max(0, Math.min(size - 1, value * size - 0.5))), base = at.map((value) => Math.min(Math.max(0, size - 2), Math.floor(value))), part = at.map((value, n) => Math.min(1, value - base[n]));
    out[0] = out[1] = out[2] = 0;
    for (let c = 0; c < 8; c++) {
      const share = (c & 1 ? part[0] : 1 - part[0]) * (c & 2 ? part[1] : 1 - part[1]) * (c & 4 ? part[2] : 1 - part[2]);
      if (!share) continue;
      const cell = (base[0] + (c & 1) + size * (base[1] + ((c >> 1) & 1) + size * (base[2] + (c >> 2)))) * 3;
      for (let axis = 0; axis < 3; axis++) out[axis] += steps[cell + axis] * share;
    }
  }
  at(x: number, y: number, z: number, out: number[]): void { this.sample(0, (x - this.low[0]) / this.span, (y - this.low[1]) / this.span, (z - this.low[2]) / this.span, out); }
}

export interface FitBody { positions: Float32Array; normals: Float32Array; indices: Uint32Array; /** A soft body follows the drawings; one that goes along moves whole with the soft ones; one that stays only hides. */ way: "soft" | "along" | "still" }
/**
 * Moves the bodies, in the axes of the object, until their outline is the one drawn. `loose` are
 * points that move along, such as where the eyes are. Says how alike each side was and is now, and
 * where a point of a drawing lies: across and up, in the axes of its side.
 */
export function fitToSides(bodies: readonly FitBody[], sides: readonly SidePicture[], loose: readonly Float32Array[] = [], most = MOST): { before: number[]; after: number[]; at: (side: SidePicture, across: number, down: number) => [number, number] | null } {
  const filled = bodies.filter((body) => body.indices.length), all = [...filled.map((body) => body.positions), ...loose], whole = filled.map((body) => body.way !== "soft"), sideways = (): number | null => {
    const from = outlines.find(({ side }) => side.side === "right" || side.side === "left");
    if (!from) return null;
    return lay(from, filled, null).unit * (from.wide - MARGIN * 2);
  };
  let outlines = sides.map(outlineOf).filter((outline): outline is Outline => !!outline);
  const at = (side: SidePicture, across: number, down: number): [number, number] | null => { const outline = outlines.find((item) => item.side === side); return outline ? spotOf(outline, filled, sideways(), across, down) : null; };
  const before = outlines.map((outline) => likeness(outline, filled, sideways()));
  // A drawing that has little to do with the body, in another pose for instance, would only spoil it.
  outlines = outlines.filter((_, index) => before[index] > 0.55);
  if (!outlines.length || !filled.some((body) => body.way === "soft")) return { before, after: before, at };
  const low: Vec3 = [Infinity, Infinity, Infinity], high: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const { positions: p } of filled) for (let i = 0; i < p.length; i++) { if (p[i] < low[i % 3]) low[i % 3] = p[i]; if (p[i] > high[i % 3]) high[i % 3] = p[i]; }
  const size = Math.max(...high.map((value, axis) => value - low[axis])), span = size * 1.3, origin = low.map((value, axis) => (value + high[axis]) / 2 - span / 2) as Vec3, start = all.map((p) => p.slice()), step = [0, 0, 0];
  for (const [round, cells] of ROUNDS.entries()) {
    const field = new StepField(origin, span, cells), depth = sideways(), pace = 0.8;
    for (const outline of outlines) {
      const { side, wide, tall, mask, nearest, out } = outline, sight = sightOf(side), { right, up } = sight, spot = [0, 0, 0, 0], laid = lay(outline, filled, depth), { u0, v0, unit } = laid, reach = (size * most * (round < 4 ? 1 : 0.5)) / unit;
      const own = maskOf(outline, filled, laid), edge = rim(own, wide, tall), near = nearestOf(edge, wide, tall), way = outward(own, edge, wide, tall), pull = new Float32Array(own.length * 3), drawn = rim(mask, wide, tall);
      // Each cell of the drawn edge calls the nearest cell of the edge of the body that looks the same way.
      for (let at = 0; at < drawn.length; at++) if (drawn[at] && near[at] >= 0) {
        const to = near[at], dx = (at % wide) - (to % wide), dy = Math.floor(at / wide) - Math.floor(to / wide);
        if (Math.hypot(dx, dy) > reach || way[to * 2] * out[at * 2] + way[to * 2 + 1] * out[at * 2 + 1] < 0.25) continue;
        pull[to * 3] += dx; pull[to * 3 + 1] += dy; pull[to * 3 + 2]++;
      }
      for (const { positions: p, normals: n, way: kind } of filled) if (kind === "soft") for (let i = 0; i < p.length; i += 3) {
        const way3 = sight.toward(p[i], p[i + 1], p[i + 2]);
        if (Math.abs(way3[0] * n[i] + way3[1] * n[i + 1] + way3[2] * n[i + 2]) > 0.45) continue;
        sight.see(p[i], p[i + 1], p[i + 2], spot);
        const u = (spot[0] - u0) / unit - 0.5, v = tall - (spot[1] - v0) / unit - 0.5, long = unit / spot[3], x = Math.round(u), y = Math.round(v);
        if (x < 0 || y < 0 || x >= wide || y >= tall) continue;
        const cell = near[y * wide + x];
        if (cell < 0 || Math.hypot((cell % wide) - u, Math.floor(cell / wide) - v) > 1.8) continue;
        const to = nearest[cell];
        let dx = 0, dy = 0, count = 0;
        if (to >= 0) { const a = (to % wide) - (cell % wide), b = Math.floor(to / wide) - Math.floor(cell / wide); if (Math.hypot(a, b) <= reach && way[cell * 2] * out[to * 2] + way[cell * 2 + 1] * out[to * 2 + 1] > 0.25) { dx = a; dy = b; count = 1; } }
        const called = pull[cell * 3 + 2];
        if (called) { dx = (dx + (2 * pull[cell * 3]) / called) / (count + 2); dy = (dy + (2 * pull[cell * 3 + 1]) / called) / (count + 2); count = 1; }
        if (!count) continue;
        const at: Vec3 = [p[i], p[i + 1], p[i + 2]];
        for (let axis = 0; axis < 3; axis++) { if (right[axis]) field.add(at, axis, dx * long * right[axis], 1); if (up[axis]) field.add(at, axis, -dy * long * up[axis], 1); }
      }
    }
    field.settle();
    for (const [index, p] of all.entries()) if (whole[index]) {
      if (filled[index].way === "still") continue;
      const middle = [0, 0, 0], count = p.length / 3;
      for (let i = 0; i < p.length; i++) middle[i % 3] += p[i] / count;
      field.at(middle[0], middle[1], middle[2], step);
      for (let i = 0; i < p.length; i++) p[i] += step[i % 3] * pace;
    } else for (let i = 0; i < p.length; i += 3) {
      field.at(p[i], p[i + 1], p[i + 2], step);
      const moved = [0, 1, 2].map((axis) => p[i + axis] + step[axis] * pace - start[index][i + axis]), long = Math.hypot(...moved), cut = long > size * most ? (size * most) / long : 1;
      for (let axis = 0; axis < 3; axis++) p[i + axis] = start[index][i + axis] + moved[axis] * cut;
    }
    for (const { positions, normals, indices, way: kind } of filled) if (kind === "soft") shade(positions, indices, normals);
  }
  return { before, after: outlines.map((outline) => likeness(outline, filled, sideways())), at };
}
