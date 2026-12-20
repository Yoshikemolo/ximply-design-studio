import type { Blend, Layer, StudioDocument } from "./document";

/**
 * Groups of objects (ADR-0042). Membership lives in the `groupPath` of every layer, outermost
 * group first; what a group has of its own lives in the `groups` list of the document, and a
 * group without a record there has the values of `plainGroup`.
 */
export interface LayerGroup {
  id: string;
  /** Empty until the person names the group. */
  name: string;
  opacity: number;
  blend: Blend;
  visible: boolean;
  locked: boolean;
}
export type GroupPatch = Partial<Omit<LayerGroup, "id">>;
export const MAX_GROUP_DEPTH = 16;
/** As many as a full document can hold, each of its layers in groups of its own. */
export const MAX_GROUPS = 1000 * MAX_GROUP_DEPTH;
/** Written here rather than taken from the document module, which loads this one. */
const GROUP_BLENDS = ["source-over", "multiply", "screen", "overlay", "darken", "lighten"];

export const plainGroup = (id: string): LayerGroup => ({ id, name: "", opacity: 1, blend: "source-over", visible: true, locked: false });
const isPlain = (group: LayerGroup) => group.name === "" && group.opacity === 1 && group.blend === "source-over" && group.visible && !group.locked;
export const groupRecord = (document: Pick<StudioDocument, "groups">, id: string): LayerGroup =>
  document.groups?.find((group) => group.id === id) ?? plainGroup(id);
/** The name of a group: its own, or the identity an older imported drawing gave it, or empty for the interface to say. */
export const groupTitle = (group: Pick<LayerGroup, "id" | "name">): string => group.name || (/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(group.id) ? "" : group.id);
export const inGroup = (layer: Layer, prefix: readonly string[]): boolean => prefix.every((id, index) => layer.groupPath?.[index] === id);

/** A strict check of a stored list: known fields only, one record per group. */
export function validGroups(value: unknown): value is LayerGroup[] {
  if (!Array.isArray(value) || value.length > MAX_GROUPS) return false;
  const ids = new Set<string>();
  return value.every((group) => {
    if (typeof group !== "object" || group === null || Object.keys(group).length !== 6) return false;
    const g = group as Record<string, unknown>;
    if (typeof g["id"] !== "string" || g["id"].length < 1 || g["id"].length > 100 || ids.has(g["id"])) return false;
    ids.add(g["id"]);
    return typeof g["name"] === "string" && g["name"].length <= 150
      && typeof g["opacity"] === "number" && g["opacity"] >= 0 && g["opacity"] <= 1
      && GROUP_BLENDS.includes(g["blend"] as string) && typeof g["visible"] === "boolean" && typeof g["locked"] === "boolean";
  });
}

/** The document with the records that say something of a group that still has members. */
export function pruneGroups(document: StudioDocument): StudioDocument {
  if (!document.groups) return document;
  const used = new Set(document.layers.flatMap((layer) => layer.groupPath ?? []));
  const kept = document.groups.filter((group) => used.has(group.id) && !isPlain(group));
  if (kept.length === document.groups.length && kept.length) return document;
  const { groups: _groups, ...rest } = document;
  return kept.length ? { ...rest, groups: kept } : rest;
}

/**
 * Layers as they act: hidden when a group holding them is hidden and locked when one is locked.
 * The stored layers keep their own marks, so showing or unlocking the group gives them back.
 */
export function resolveGroups(document: StudioDocument): StudioDocument {
  const hidden = new Set<string>(), locked = new Set<string>();
  for (const group of document.groups ?? []) {
    if (!group.visible) hidden.add(group.id);
    if (group.locked) locked.add(group.id);
  }
  if (!hidden.size && !locked.size) return document;
  return { ...document, layers: document.layers.map((layer) => {
    const hide = layer.visible && !!layer.groupPath?.some((id) => hidden.has(id));
    const lock = !layer.locked && !!layer.groupPath?.some((id) => locked.has(id));
    return hide || lock ? { ...layer, visible: layer.visible && !hide, locked: layer.locked || lock } : layer;
  }) };
}

/**
 * The document with a change in what one group has of its own. Drawings imported by earlier
 * versions name groups after the file, so two groups inside different ones may share an
 * identity: the one that changes takes a new identity first.
 */
export function patchGroup(document: StudioDocument, prefix: readonly string[], patch: GroupPatch, makeId: () => string): { document: StudioDocument; id: string } {
  const depth = prefix.length - 1, old = prefix[depth];
  const shared = document.layers.some((layer) => layer.groupPath?.includes(old) && !inGroup(layer, prefix));
  const id = shared ? makeId() : old;
  const layers = shared
    ? document.layers.map((layer) => inGroup(layer, prefix) ? { ...layer, groupPath: layer.groupPath!.map((item, index) => index === depth ? id : item) } : layer)
    : document.layers;
  const record = { ...groupRecord(document, old), ...patch, id };
  const groups = [...(document.groups ?? []).filter((group) => group.id !== id), record];
  return { document: pruneGroups({ ...document, layers, groups }), id };
}

/** The records of copied groups under their new identities, from a map of old to new ones. */
export function copiedGroups(groups: readonly LayerGroup[] | undefined, renamed: ReadonlyMap<string, string>): LayerGroup[] {
  return (groups ?? []).flatMap((group) => renamed.has(group.id) ? [{ ...group, id: renamed.get(group.id)! }] : []);
}

/** Imported layers, whose groups are known by name: each group gets an identity, and a record with that name. */
export function namedGroups(layers: readonly Layer[], makeId: () => string): { layers: Layer[]; groups: LayerGroup[] } {
  const ids = new Map<string, LayerGroup>();
  const renamed = layers.map((layer) => !layer.groupPath?.length ? layer : { ...layer, groupPath: layer.groupPath.map((name, index, path) => {
    const key = JSON.stringify(path.slice(0, index + 1));
    if (!ids.has(key)) ids.set(key, { ...plainGroup(makeId()), name });
    return ids.get(key)!.id;
  }) });
  return { layers: renamed, groups: [...ids.values()] };
}

/** What is painted in order: a layer, or a group whose members are painted together before they meet what is below. */
export type Painted = Layer | { group: LayerGroup; items: Painted[] };
export const isPaintedGroup = (item: Painted): item is { group: LayerGroup; items: Painted[] } => "items" in item;
/**
 * The layers as a tree of what must be painted together. Only a group with an opacity or a
 * blend mode of its own appears in it: the members of any other group meet the artwork below
 * one by one, as they do without the group.
 */
export function paintedTree(layers: readonly Layer[], groups: readonly LayerGroup[] | undefined): Painted[] {
  const whole = new Map((groups ?? []).filter((group) => group.opacity < 1 || group.blend !== "source-over").map((group) => [group.id, group]));
  const root: Painted[] = [];
  if (!whole.size) return [...layers];
  let open: { id: string; items: Painted[] }[] = [];
  for (const layer of layers) {
    const path = (layer.groupPath ?? []).filter((id) => whole.has(id));
    let depth = 0;
    while (depth < open.length && open[depth].id === path[depth]) depth++;
    open = open.slice(0, depth);
    for (const id of path.slice(depth)) {
      const items: Painted[] = [];
      (open.at(-1)?.items ?? root).push({ group: whole.get(id)!, items });
      open.push({ id, items });
    }
    (open.at(-1)?.items ?? root).push(layer);
  }
  return root;
}

/** Brings the given layers together just below where the topmost of them is, as Illustrator stacks a new group. */
export function gatherLayers(layers: readonly Layer[], ids: ReadonlySet<string>): Layer[] {
  const top = layers.reduce((last, layer, index) => ids.has(layer.id) ? index : last, -1);
  return layers.flatMap((layer, index) => index === top ? layers.filter((item) => ids.has(item.id)) : ids.has(layer.id) ? [] : [layer]);
}

/** One entry of the stack: an object, or a group with everything in it. */
export type StackItem = { layerId: string } | { group: readonly string[] };
export type StackPlace = "above" | "below" | "inside";
/** The groups an entry is inside of. */
const holders = (layers: readonly Layer[], item: StackItem): readonly string[] =>
  "group" in item ? item.group.slice(0, -1) : layers.find((layer) => layer.id === item.layerId)?.groupPath ?? [];
export const stackMembers = (layers: readonly Layer[], item: StackItem): Layer[] =>
  layers.filter((layer) => "group" in item ? inGroup(layer, item.group) : layer.id === item.layerId);

/**
 * Moves entries of the stack beside another one or to the front of a group, each group as one
 * block that joins the groups of its new place and leaves the old ones. Returns null when the
 * place is inside what moves, when the groups would nest too deep, or when nothing changes.
 */
export function moveInStack(layers: readonly Layer[], items: readonly StackItem[], target: StackItem, place: StackPlace): Layer[] | null {
  const parent = place === "inside" && "group" in target ? target.group : holders(layers, target);
  const moved = new Map<string, Layer>();
  for (const item of items) {
    if ("group" in item && item.group.every((id, index) => parent[index] === id)) return null;
    const depth = holders(layers, item).length;
    for (const layer of stackMembers(layers, item)) {
      if (moved.has(layer.id)) continue;
      const groupPath = [...parent, ...(layer.groupPath ?? []).slice(depth)];
      if (groupPath.length > MAX_GROUP_DEPTH || new Set(groupPath).size !== groupPath.length || (layer.guide && groupPath.length)) return null;
      const { regroupPath: _regroup, groupPath: _path, ...rest } = layer;
      const stays = groupPath.length === (layer.groupPath?.length ?? 0) && groupPath.every((id, index) => layer.groupPath![index] === id);
      moved.set(layer.id, stays ? layer : { ...rest, ...(groupPath.length ? { groupPath } : {}) });
    }
  }
  const anchor = new Set(stackMembers(layers, target).map((layer) => layer.id));
  const remaining = layers.filter((layer) => !moved.has(layer.id));
  const places = remaining.flatMap((layer, index) => anchor.has(layer.id) ? [index] : []);
  if (!moved.size || !places.length) return null;
  const at = place === "below" ? places[0] : places.at(-1)! + 1;
  const result = [...remaining.slice(0, at), ...layers.filter((layer) => moved.has(layer.id)).map((layer) => moved.get(layer.id)!), ...remaining.slice(at)];
  return result.every((layer, index) => layer === layers[index]) ? null : result;
}

/** A row of the Layers panel, topmost first. */
export type StackRow =
  | { kind: "layer"; key: string; depth: number; layer: Layer }
  | { kind: "group"; key: string; depth: number; path: string[]; group: LayerGroup; members: Layer[]; expanded: boolean };
/**
 * The stack as the panel lists it, with the content of the expanded groups, known by their path, under each. A group
 * whose members are not together, which older documents may hold, has one row per stretch.
 */
export function stackRows(document: StudioDocument, expanded: ReadonlySet<string>): StackRow[] {
  const records = new Map((document.groups ?? []).map((group) => [group.id, group]));
  const rows: StackRow[] = [];
  const list = (layers: readonly Layer[], path: readonly string[]) => {
    for (let index = 0; index < layers.length;) {
      const layer = layers[index], id = layer.groupPath?.[path.length];
      if (id === undefined) { rows.push({ kind: "layer", key: layer.id, depth: path.length, layer }); index++; continue; }
      const start = index;
      while (index < layers.length && layers[index].groupPath?.[path.length] === id) index++;
      const members = layers.slice(start, index), own = [...path, id], open = expanded.has(own.join("/"));
      rows.push({ kind: "group", key: `${own.join("/")}:${members[0].id}`, depth: path.length, path: own, group: records.get(id) ?? plainGroup(id), members, expanded: open });
      if (open) list(members, own);
    }
  };
  list([...document.layers].reverse(), []);
  return rows;
}
