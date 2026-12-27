import type { RemeshOptions } from "./remesh3d";

/**
 * Modifiers of a piece (SC-0193): subdivision surface and Decimate kept apart from the shape, which
 * act one after another on what is seen, after its free-form deformation. They can be changed, turned
 * off, put in another order and taken away at any time.
 */
export type ModifierOptions = Extract<RemeshOptions, { how: "subdivide" | "simplify" }>;
export interface Modifier3D {
  id: string;
  /** Off leaves it out without losing its options. */
  on: boolean;
  options: ModifierOptions;
  /** The levels of a subdivision on the page, in the Rendered view and in files; those of its options are for the other views. */
  render?: number;
}
export const MAX_MODIFIERS = 8;
export const isModifier = (options: RemeshOptions): options is ModifierOptions => options.how === "subdivide" || options.how === "simplify";
/** What acts in a view, or in the final picture; a subdivision of no levels does nothing. */
export function acting(modifiers: readonly Modifier3D[] | undefined, final: boolean): ModifierOptions[] {
  return (modifiers ?? []).flatMap(({ on, options, render }) => {
    if (!on) return [];
    const next = options.how === "subdivide" && final && render !== undefined ? { ...options, levels: render } : options;
    return next.how === "subdivide" && next.levels < 1 ? [] : [next];
  });
}
/** Stored modifiers: known options with values within their limits, and names that are not repeated. */
export function validModifiers(value: unknown): value is Modifier3D[] {
  const fields = (item: unknown, checks: Record<string, (field: unknown) => boolean>, optional: readonly string[] = []) => typeof item === "object" && item !== null && !Array.isArray(item)
    && Object.keys(item).every((key) => Object.hasOwn(checks, key)) && Object.entries(checks).every(([key, check]) => (Object.hasOwn(item, key) ? check((item as Record<string, unknown>)[key]) : optional.includes(key)));
  const flag = (v: unknown) => typeof v === "boolean", within = (low: number, high: number) => (v: unknown) => typeof v === "number" && v >= low && v <= high, whole = (low: number, high: number) => (v: unknown) => Number.isInteger(v) && within(low, high)(v), is = (...names: unknown[]) => (v: unknown) => names.includes(v);
  const options = (v: unknown) => fields(v, { how: is("subdivide"), levels: whole(0, 6), smooth: flag, angle: (a) => a === null || within(0, 180)(a), corners: flag, limit: flag })
    || fields(v, { how: is("simplify"), by: is("collapse"), ratio: (r) => within(0, 1)(r) && (r as number) > 0, symmetry: is(null, "x", "y", "z"), triangulate: flag })
    || fields(v, { how: is("simplify"), by: is("unsubdivide"), iterations: whole(1, 20) })
    || fields(v, { how: is("simplify"), by: is("planar"), angle: (a) => within(0, 90)(a) && (a as number) < 90, all: flag });
  return Array.isArray(value) && value.length > 0 && value.length <= MAX_MODIFIERS && new Set(value.map((item) => item?.id)).size === value.length
    && value.every((item) => fields(item, { id: (v) => typeof v === "string" && v.length > 0 && v.length <= 100, on: flag, options, render: whole(0, 6) }, ["render"]) && (item.render === undefined || item.options.how === "subdivide"));
}
