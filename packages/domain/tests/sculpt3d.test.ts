import { describe, expect, it, vi } from 'vitest';
import { type Sculpt, type SculptForm, SculptField, rgbOf, sculptMesh } from '../src/sculpt3d';
import { unwrap } from '../src/unwrap3d';
import { type Pixels4, type StraightSide, SIDE_AXES, toScreen } from '../src/project3d';
import { bumpsOf, cleanSide, makeSkins } from '../src/skin3d';

// Each case builds and measures dense bodies, which takes minutes with coverage on a shared runner; what is checked stays the same.
vi.setConfig({ testTimeout: 180_000 });

/** SC-0197: organic bodies of one skin, unwrapped and coloured from the pictures of their sides. */
const ball = (at: [number, number, number], radius: number, extra: Partial<SculptForm> = {}) =>
  ({ kind: 'ball', at, radii: [radius, radius, radius], rotation: [0, 0, 0], op: 'add', blend: 0, mirror: false, ...extra }) as SculptForm;
const body = (forms: SculptForm[], extra: Partial<Sculpt> = {}): Sculpt => ({ color: '#808080', detail: 48, paint: [], forms, ...extra });
const corner = (mesh: { positions: Float32Array }, at: number) => [mesh.positions[at * 3], mesh.positions[at * 3 + 1], mesh.positions[at * 3 + 2]];
/** Edges with other than two faces: none in a closed body. */
function open(indices: Uint32Array): number {
  const edges = new Map<string, number>();
  for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < 3; k++) { const a = indices[i + k], b = indices[i + ((k + 1) % 3)], key = a < b ? `${a},${b}` : `${b},${a}`; edges.set(key, (edges.get(key) ?? 0) + 1); }
  return [...edges.values()].filter((count) => count !== 2).length;
}
function volume({ positions: p, indices }: { positions: Float32Array; indices: Uint32Array }): number {
  let sum = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
    sum += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
  }
  return sum;
}
/** How many separate skins a mesh has. */
function skins({ positions, indices }: { positions: Float32Array; indices: Uint32Array }): number {
  const parent = Array.from({ length: positions.length / 3 }, (_, i) => i), root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let i = 0; i < indices.length; i += 3) { parent[root(indices[i])] = root(indices[i + 1]); parent[root(indices[i + 1])] = root(indices[i + 2]); }
  return new Set(Array.from(new Set(indices), root)).size;
}

describe('sculpting', () => {
  it('makes a closed ball of its real size, facing out', () => {
    const mesh = sculptMesh(body([ball([0.2, 1, 0], 0.5)]));
    expect(open(mesh.indices)).toBe(0);
    expect(volume(mesh)).toBeGreaterThan(((4 / 3) * Math.PI * 0.125) * 0.97);
    expect(volume(mesh)).toBeLessThan(((4 / 3) * Math.PI * 0.125) * 1.03);
    for (let i = 0; i < mesh.positions.length / 3; i += 7) {
      const [x, y, z] = corner(mesh, i), out = [x - 0.2, y - 1, z], long = Math.hypot(...out);
      expect(Math.abs(long - 0.5)).toBeLessThan(0.01);
      expect((out[0] * mesh.normals[i * 3] + out[1] * mesh.normals[i * 3 + 1] + out[2] * mesh.normals[i * 3 + 2]) / long).toBeGreaterThan(0.95);
    }
  });
  it('melts forms into one skin, repeats them on the other side and takes away what is carved', () => {
    const pair = sculptMesh(body([ball([0.3, 0, 0], 0.4, { mirror: true, blend: 0.1 })]));
    expect([open(pair.indices), skins(pair)]).toEqual([0, 1]);
    expect(skins(sculptMesh(body([ball([1, 0, 0], 0.4, { mirror: true })])))).toBe(2);
    const whole = sculptMesh(body([ball([0, 0, 0], 0.5)])), bitten = sculptMesh(body([ball([0, 0, 0], 0.5), ball([0, 0, 0.5], 0.25, { op: 'carve' })]));
    expect(volume(bitten)).toBeLessThan(volume(whole) * 0.96);
    expect(open(bitten.indices)).toBe(0);
  });
  it('follows the radii of a limb', () => {
    const mesh = sculptMesh(body([{ kind: 'limb', path: [0, 0, 0, 0, 1, 0], radii: [0.3, 0.1], flat: 1, facing: [0, 0, 1], op: 'add', blend: 0, mirror: false }]));
    const wide = (from: number, to: number) => { let most = 0; for (let i = 0; i < mesh.positions.length / 3; i++) { const [x, y, z] = corner(mesh, i); if (y > from && y < to) most = Math.max(most, Math.hypot(x, z)); } return most; };
    expect(wide(-0.05, 0.05)).toBeCloseTo(0.3, 1);
    expect(wide(0.95, 1)).toBeLessThan(0.14);
  });
  it('gives the tone painted there, and the tone of the body elsewhere', () => {
    const field = new SculptField(body([ball([0, 0, 0], 0.5)], { paint: [{ at: [0, 0, 0.5], radii: [0.2, 0.2, 0.2], rotation: [0, 0, 0], color: '#ff0000', soft: 0.02, mirror: false }] }));
    expect(field.tone(0, 0, 0.5, 0.01).map(toScreen)).toEqual([255, 0, 0]);
    expect(field.tone(0, 0, -0.5, 0.01).map(toScreen)).toEqual([128, 128, 128]);
    expect(rgbOf('#ffffff')).toEqual([1, 1, 1]);
  });
});

describe('unwrapping', () => {
  it('keeps every triangle inside the picture and none over another', () => {
    const mesh = sculptMesh(body([ball([0, 0, 0], 0.5)], { detail: 24 })), size = 512, flat = unwrap(mesh.positions, mesh.normals, mesh.indices, size);
    expect(flat.indices.length).toBe(mesh.indices.length);
    expect(Math.min(...flat.uvs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...flat.uvs)).toBeLessThanOrEqual(1);
    const seen = new Set<number>();
    let clashes = 0;
    for (let i = 0; i < flat.indices.length; i += 3) {
      // The centre of each triangle is in a pixel that no other triangle has its centre in, but for the smallest.
      const [u, v] = [0, 1].map((k) => (flat.uvs[flat.indices[i] * 2 + k] + flat.uvs[flat.indices[i + 1] * 2 + k] + flat.uvs[flat.indices[i + 2] * 2 + k]) / 3), at = Math.floor(v * size) * size + Math.floor(u * size);
      if (seen.has(at)) clashes++;
      seen.add(at);
    }
    expect(clashes).toBeLessThan(flat.indices.length / 3 / 20);
  });
});

/** A picture of a disc of one colour on white, with a mark of another colour towards one side. */
function disc(color: number[], mark?: { at: number; color: number[] }, clear = false): Pixels4 {
  const size = 200, data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const inside = Math.hypot(x - 99.5, y - 99.5) < 80, at = (y * size + x) * 4;
    if (inside) data.set(mark && Math.abs(x - mark.at) < 12 ? mark.color : color, at);
    else if (clear) data.set([0, 255, 0, 0], at);
  }
  return { width: size, height: size, data };
}
describe('laying pictures on a body', () => {
  const colors: Record<StraightSide, number[]> = { front: [200, 0, 0], right: [0, 200, 0], back: [0, 0, 200], left: [200, 200, 0], top: [200, 0, 200] };
  const sources = (Object.keys(colors) as StraightSide[]).map((side) => ({ side, pixels: disc(colors[side]), mirrored: false }));
  const job = { id: 'a', sculpt: body([ball([0, 0, 0], 0.5)]), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], projected: true, relief: 0.5 };
  /** The colour of the skin where it looks a given way. */
  const facing = (skin: ReturnType<typeof makeSkins>[number], way: readonly number[]) => {
    let best = -1, found = 0;
    for (let i = 0; i < skin.normals.length / 3; i++) { const d = skin.normals[i * 3] * way[0] + skin.normals[i * 3 + 1] * way[1] + skin.normals[i * 3 + 2] * way[2]; if (d > best) { best = d; found = i; } }
    const x = Math.min(skin.size! - 1, Math.floor(skin.uvs![found * 2] * skin.size!)), y = Math.min(skin.size! - 1, Math.floor((1 - skin.uvs![found * 2 + 1]) * skin.size!));
    return Array.from(skin.color!.slice((y * skin.size! + x) * 4, (y * skin.size! + x) * 4 + 3));
  };
  it('gives each side the colours of its picture, and never the white around it', () => {
    const [skin] = makeSkins([job], sources, 512);
    expect(skin.size).toBe(512);
    for (const side of Object.keys(colors) as StraightSide[]) facing(skin, SIDE_AXES[side].from).forEach((value, k) => expect(Math.abs(value - colors[side][k]), side).toBeLessThan(12));
    let white = 0;
    for (let at = 0; at < 512 * 512; at++) if (skin.color![at * 4 + 3] && skin.color![at * 4] > 230 && skin.color![at * 4 + 1] > 230 && skin.color![at * 4 + 2] > 230) white++;
    expect(white).toBe(0);
    expect(skin.bumps).toHaveLength(512 * 512 * 4);
  });
  it('puts a mark on the side it is drawn on, and on the other when the drawing looks the other way', () => {
    // The right side is seen with the front towards the left edge, so a mark on the left is at the front.
    const right = (mirrored: boolean) => makeSkins([job], [{ side: 'right', pixels: disc([0, 200, 0], { at: 50, color: [0, 0, 0] }), mirrored }], 512)[0];
    const front = [Math.sqrt(1 - 0.6 ** 2), 0, 0.6], back = [Math.sqrt(1 - 0.6 ** 2), 0, -0.6];
    expect([facing(right(false), front)[1] < 60, facing(right(false), back)[1] > 150]).toEqual([true, true]);
    expect([facing(right(true), front)[1] > 150, facing(right(true), back)[1] < 60]).toEqual([true, true]);
  });
  it('leaves a body without pictures or tones without a texture, and hands back nothing for one that only hides others', () => {
    const [plain] = makeSkins([{ ...job, projected: false }], [], 512);
    expect([plain.color, plain.uvs]).toEqual([undefined, undefined]);
    const { sculpt, ...rest } = job, mesh = sculptMesh(sculpt);
    expect(makeSkins([{ ...rest, projected: false, mesh }], sources, 512)).toEqual([]);
  });
});

describe('preparing a picture', () => {
  it('finds the object by its edges, with a plain or a clear background', () => {
    for (const clear of [false, true]) {
      const side = cleanSide({ side: 'front', pixels: disc([90, 60, 30], undefined, clear), mirrored: false })!;
      expect([side.box.x, side.box.y, side.box.width, side.box.height]).toEqual([20, 20, 160, 160]);
      expect(Array.from(side.pixels.data.slice(0, 4))).toEqual([90, 60, 30, 255]);
    }
  });
  it('gives nothing for an empty picture, and flat bumps for a flat colour', () => {
    expect(cleanSide({ side: 'front', pixels: { width: 40, height: 40, data: new Uint8ClampedArray(6400).fill(255) }, mirrored: false })).toBeNull();
    const flat = bumpsOf(new Uint8ClampedArray(64 * 64 * 4).fill(120), 64, 1);
    expect(Array.from(flat.slice(4 * (64 * 32 + 32), 4 * (64 * 32 + 32) + 4))).toEqual([128, 128, 255, 255]);
  });
});
