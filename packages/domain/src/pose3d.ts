import type { Vec3 } from "./scene3d";
import type { SculptForm, SculptPaint } from "./sculpt3d";
import { degreesFromQuat, decompose4, localMatrix, multiply4, quatFromDegrees } from "./space3d";

/**
 * Parts of a body made straight and then turned at a joint (SC-0198): a head that looks aside, a
 * raised paw. Their forms are written in the axes of the joint, where left and right are still alike.
 */
export interface SculptJoint { id: string; /** Where it is, and how it turns, in the axes of the joint it hangs from. */ at: Vec3; rotation: Vec3; on: string | null }
type Held<T> = T & { joint?: string };
/** A form on the other side of X = 0. */
export const flip = <T extends SculptForm | SculptPaint>(item: T): T => {
  const over = ([x, y, z]: Vec3): Vec3 => [-x, y, z], base = { ...item, mirror: false };
  // A turn seen in a mirror keeps its part about X and changes the others.
  if ("path" in base) return { ...base, path: base.path.map((value, i) => (i % 3 ? value : -value)), facing: over(base.facing) };
  const [x, y, z] = degreesFromQuat(((q) => [q[0], -q[1], -q[2], q[3]] as [number, number, number, number])(quatFromDegrees(base.rotation)));
  return { ...base, at: over(base.at), rotation: [x, y, z] };
};
/** Whether a form is its own reflection. */
function centred(form: SculptForm): boolean {
  if (form.kind === "limb") { const wide = Math.max(...form.radii) * 0.05; return form.path.every((value, i) => i % 3 !== 0 || Math.abs(value) <= wide); }
  const wide = form.kind === "ball" ? form.radii[0] : form.size[0] / 2;
  return Math.abs(form.at[0]) <= wide * 0.05 && Math.abs(form.rotation[1]) < 1 && Math.abs(form.rotation[2]) < 1;
}
/** The forms and tones of a body in its own axes, with every joint turned. */
export function posed(joints: readonly SculptJoint[], forms: readonly Held<SculptForm>[], paint: readonly Held<SculptPaint>[]): { forms: SculptForm[]; paint: SculptPaint[]; planes?: number[][]; parts?: (number | null)[] } {
  const byId = new Map(joints.map((joint) => [joint.id, joint]));
  const matrixOf = (id: string): number[] => { const { at, rotation, on } = byId.get(id)!, own = localMatrix({ position: at, rotation: quatFromDegrees(rotation), scale: [1, 1, 1] }); return on === null ? own : multiply4(matrixOf(on), own); };
  const matrices = new Map(joints.map(({ id }) => [id, matrixOf(id)]));
  // What is written once for both sides of a middle, or lies on it, has a pair there (SC-0200).
  const middles = [undefined, ...joints.map(({ id }) => id)].filter((joint) => forms.some((form) => form.joint === joint && form.mirror));
  const twinOf = (form: Held<SculptForm>) => { const group = middles.indexOf(form.joint); return group >= 0 && (form.mirror || centred(form)) ? { twin: group } : {}; };
  const partOf = ({ joint }: { joint?: string }) => { const part = joints.findIndex(({ id }) => id === joint); return part < 0 ? {} : { part }; };
  const place = <T extends SculptForm | SculptPaint>({ joint, ...item }: Held<T>): T[] => {
    const plain = item as unknown as T, m = joint === undefined ? undefined : matrices.get(joint);
    if (!m) return [plain];
    const point = ([x, y, z]: readonly number[], w = 1) => [0, 1, 2].map((row) => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row] * w) as Vec3;
    return (plain.mirror ? [{ ...plain, mirror: false }, flip(plain)] : [plain]).map((one) => {
      if ("path" in one) return { ...one, path: Array.from({ length: one.path.length / 3 }, (_, i) => point(one.path.slice(i * 3, i * 3 + 3))).flat(), facing: point(one.facing, 0) };
      return { ...one, at: point(one.at), rotation: degreesFromQuat(decompose4(multiply4(m, localMatrix({ position: [0, 0, 0], rotation: quatFromDegrees(one.rotation), scale: [1, 1, 1] }))).rotation) };
    });
  };
  const whole = localMatrix({ position: [0, 0, 0], rotation: quatFromDegrees([0, 0, 0]), scale: [1, 1, 1] });
  return { ...(middles.length ? { planes: middles.map((joint) => (joint === undefined ? whole : matrices.get(joint)!)), parts: middles.map((joint) => (joint === undefined ? null : joints.findIndex(({ id }) => id === joint))) } : {}), forms: forms.flatMap((form) => place({ ...form, ...twinOf(form), ...partOf(form) })), paint: paint.flatMap((spot) => place({ ...spot, ...partOf(spot) })) };
}
