import { type Generation, type GeneratedPiece } from "./scene3d-generation";
import type { Vec3 } from "./scene3d";
import { SculptField } from "./sculpt3d";
import { invert4, multiply4 } from "./space3d";

/**
 * Pieces that lie on a sculpted body, such as eyes, a collar or buttons, put exactly on its skin
 * (SC-0197): who describes them only knows roughly where the skin is.
 */
export function seatPieces(generation: Generation, placesOf: (generation: Generation) => (piece: string) => number[]): Generation {
  if (!generation.pieces.some((piece) => piece.seat)) return generation;
  const pieces = [...generation.pieces], byId = new Map(pieces.map((piece, index) => [piece.id, index])), fields = new Map<string, SculptField>();
  const depth = (piece: GeneratedPiece): number => (piece.parent === null ? 0 : 1 + depth(pieces[byId.get(piece.parent)!]));
  // From the root outwards, since what hangs from a piece moves with it.
  for (const { id } of [...pieces].sort((a, b) => depth(a) - depth(b))) {
    const index = byId.get(id)!, piece = pieces[index];
    // An eye goes into the socket carved for it, at the point where it is seen, and not onto the skin around.
    if (!piece.seat || (piece.seen && piece.shape?.type === "eye")) continue;
    const target = pieces[byId.get(piece.seat.on)!];
    if (target.shape?.type !== "sculpt") continue;
    const field = fields.get(target.id) ?? new SculptField(target.shape), place = placesOf({ ...generation, pieces }), body = place(target.id), own = place(piece.id), back = invert4(body), home = invert4(own);
    fields.set(target.id, field);
    if (!back || !home) continue;
    const toBody = multiply4(back, own), toPiece = multiply4(home, body), { sink } = piece.seat;
    if (piece.shape?.type === "sweep" || piece.shape?.type === "band") {
      const path: number[] = [];
      for (let i = 0; i < piece.shape.path.length; i += 3) path.push(...moved(toPiece, onSkin(field, moved(toBody, piece.shape.path.slice(i, i + 3) as Vec3), sink)));
      pieces[index] = { ...piece, shape: { ...piece.shape, path } };
    } else {
      const from = moved(own, piece.pivot), to = moved(body, onSkin(field, moved(back, from), sink)), parent = piece.parent === null ? null : invert4(place(piece.parent));
      const by: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]], step = parent ? moved(parent, by, 0) : by;
      pieces[index] = { ...piece, position: piece.position.map((value, axis) => value + step[axis]) as Vec3 };
    }
  }
  return { ...generation, pieces };
}
/**
 * Puts pieces where they are told, in the axes of the object: `targets` says where the insertion
 * point of a piece goes, `paths` where the points of a sweep go. Every other piece stays where it is,
 * even if what it hangs from moves, unless it is a part of it that `hangs` with it.
 */
export function placePieces(generation: Generation, placesOf: (generation: Generation) => (piece: string) => number[], targets: ReadonlyMap<string, Vec3>, paths: ReadonlyMap<string, ArrayLike<number>>, hangs: (piece: string) => boolean = () => false): Generation {
  const pieces = [...generation.pieces], byId = new Map(pieces.map((piece, index) => [piece.id, index])), first = placesOf(generation);
  const depth = (piece: GeneratedPiece): number => (piece.parent === null ? 0 : 1 + depth(pieces[byId.get(piece.parent)!]));
  const wanted = new Map(pieces.map((piece) => [piece.id, targets.get(piece.id) ?? moved(first(piece.id), piece.pivot)]));
  let place = first;
  for (const { id } of [...pieces].sort((a, b) => depth(a) - depth(b))) {
    const index = byId.get(id)!, piece = pieces[index], to = wanted.get(id)!, from = moved(place(id), piece.pivot), by: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    if (!hangs(id) && Math.hypot(...by) > 1e-7) {
      const parent = piece.parent === null ? null : invert4(place(piece.parent)), step = parent ? moved(parent, by, 0) : by;
      pieces[index] = { ...piece, position: piece.position.map((value, axis) => value + step[axis]) as Vec3 };
      place = placesOf({ ...generation, pieces });
    }
    const path = paths.get(id), home = path && invert4(place(id));
    if (home && (piece.shape?.type === "sweep" || piece.shape?.type === "band")) pieces[index] = { ...pieces[index], shape: { ...piece.shape, path: Array.from({ length: path!.length / 3 }, (_, i) => moved(home, [path![i * 3], path![i * 3 + 1], path![i * 3 + 2]])).flat() } };
  }
  return { ...generation, pieces };
}
/** The point of the skin nearest to one, or as deep below it as `sink` says. */
export function onSkin(field: SculptField, from: Vec3, sink: number): Vec3 {
  const size = Math.hypot(...field.high.map((value, axis) => value - field.low[axis])), step = size * 1e-4, far = size * 4, at = [...from] as Vec3;
  const distance = (x: number, y: number, z: number) => field.distance(x, y, z, far);
  for (let turn = 0; turn < 24; turn++) {
    const [x, y, z] = at, off = distance(x, y, z) + sink;
    const rise = [distance(x + step, y, z) - distance(x - step, y, z), distance(x, y + step, z) - distance(x, y - step, z), distance(x, y, z + step) - distance(x, y, z - step)].map((value) => value / (2 * step)), steep = Math.hypot(...rise);
    if (Math.abs(off) < size * 1e-4 || steep < 1e-3) break;
    // Not further than a tenth of the body at once, since melted forms only nearly tell the distance.
    const by = Math.max(-size / 10, Math.min(size / 10, off / steep));
    for (let axis = 0; axis < 3; axis++) at[axis] -= (rise[axis] / steep) * by;
  }
  return at;
}
const moved = (m: readonly number[], [x, y, z]: Vec3, w = 1) => [0, 1, 2].map((row) => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row] * w) as Vec3;
