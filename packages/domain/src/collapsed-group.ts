import { hitTest, newLayer, type Layer, type Point, type StudioDocument } from "./document";
import { affineLayers } from "./affine";
import { selectionBounds } from "./arrange";
import { worldPoint } from "./curves";
import { materializeEnvelopes } from "./envelope";
import { copiedGroups, groupRecord, inGroup, isPaintedGroup, paintedTree, plainGroup, pruneGroups, resolveGroups, validGroups, type LayerGroup } from "./groups";
import { materializeProcedural } from "./procedural";

/**
 * A group collapsed into a single object (ADR-0042): one layer that holds the objects and the
 * inner groups whole. It is drawn by putting them back in its place under its own opacity and
 * blend mode, so it looks as the group did, and the frame of the layer carries them when it
 * moves, turns or changes size.
 */
export interface CollapsedGroup {
  layers: Layer[];
  groups: LayerGroup[];
  /** The frame the layer had on the page when it was made, which the objects are placed by. */
  source: { x: number; y: number; width: number; height: number };
}
export const SPLIT_GROUP = "Other objects lie between the ones of this group; ungroup it and group them again first.";
const BLENDED_GROUP = "This group is part of a blend; expand the blend first.";

/** Why a group cannot become one entry in its place, whatever the entry is, or null. */
export function groupObstacle(document: StudioDocument, path: readonly string[]): string | null {
  const places = document.layers.flatMap((layer, index) => inGroup(layer, path) ? [index] : []);
  if (!places.length) return "This group is empty.";
  if (places.at(-1)! - places[0] !== places.length - 1) return SPLIT_GROUP;
  if (document.blends?.some((blend) => path.slice(0, -1).includes(blend.groupId))) return BLENDED_GROUP;
  if (document.layers.some((layer) => layer.envelope?.editing === "contents" && (layer.envelope.group === path[0] || inGroup(layer, path))))
    return "Finish editing the contents of the envelope first.";
  return null;
}

/** Puts one layer in the place of a group, under the groups that held it. */
export function replaceGroup(document: StudioDocument, path: readonly string[], layer: Layer): StudioDocument {
  const at = document.layers.findIndex((item) => inGroup(item, path)), parent = path.slice(0, -1);
  const gone = new Set(document.layers.filter((item) => inGroup(item, path)).flatMap((item) => item.groupPath!.slice(parent.length)));
  const { groupPath: _path, ...rest } = layer;
  const layers = document.layers.filter((item) => !inGroup(item, path));
  layers.splice(at, 0, { ...rest, ...(parent.length ? { groupPath: parent } : {}) });
  return pruneGroups({ ...document, layers, ...(document.blends ? { blends: document.blends.filter((blend) => !gone.has(blend.groupId)) } : {}) });
}

/** The document with the group as one object, or the reason it cannot be one. */
export function collapseGroup(document: StudioDocument, path: readonly string[], id: string, name: string): StudioDocument | string {
  const obstacle = groupObstacle(document, path);
  if (obstacle) return obstacle;
  const members = document.layers.filter((layer) => inGroup(layer, path));
  if (members.some((layer) => layer.dimension || layer.procedural))
    return "Dimensions and floor-plan objects cannot go into a single object; collapse the group into an image instead.";
  const record = groupRecord(document, path.at(-1)!);
  // What the group holds already collapsed goes in as a group, so a single object never holds another.
  const flat = materializeCollapsed({ ...document, layers: members });
  // The inner groups are known only here, so short identities do.
  const inner = new Map<string, string>();
  for (const layer of flat.layers) for (const group of layer.groupPath!.slice(path.length)) if (!inner.has(group)) inner.set(group, `${inner.size + 1}`);
  const layers = flat.layers.map((layer) => {
    const { groupPath: _path, regroupPath: _regroup, symbolId: _symbol, traceSourceId: _trace, ...rest } = structuredClone(layer);
    const own = layer.groupPath!.slice(path.length).map((group) => inner.get(group)!);
    return { ...rest, ...(own.length ? { groupPath: own } : {}) };
  });
  const groups = copiedGroups(flat.groups, inner);
  const drawn = resolveGroups({ ...document, layers, groups }).layers.filter((layer) => layer.visible);
  const box = selectionBounds(drawn.length ? drawn : layers);
  const source = { ...box, width: Math.max(0.01, box.width), height: Math.max(0.01, box.height) };
  if (source.width > 16384 || source.height > 16384) return "The group is too large for a single object; collapse it into an image instead.";
  const { name: own, opacity, blend, visible, locked } = record;
  const holder: Layer = { ...newLayer("path", id, box, "none", "none", 0), width: source.width, height: source.height, text: "",
    name: (own || name).slice(0, 150), opacity, blend, visible, locked, collapsed: { layers, groups, source } };
  return replaceGroup(document, path, holder);
}

/** The objects a collapsed group holds, where its layer shows them. */
function placedContents(layer: Layer): Layer[] {
  const { layers, source } = layer.collapsed!;
  const same = layer.x === source.x && layer.y === source.y && layer.width === source.width && layer.height === source.height
    && layer.rotation % 360 === 0 && !layer.skewX && !layer.flipX && !layer.flipY;
  if (same) return layers;
  const at = (x: number, y: number) => worldPoint(layer, { x, y });
  const o = at(0, 0), x = at(layer.width, 0), y = at(0, layer.height);
  const a = (x.x - o.x) / source.width, b = (x.y - o.y) / source.width, c = (y.x - o.x) / source.height, d = (y.y - o.y) / source.height;
  return affineLayers(layers, { a, b, c, d, e: o.x - a * source.x - c * source.y, f: o.y - b * source.x - d * source.y });
}

/** Puts the objects of every collapsed group in its place, under a group with what the layer has. */
export function materializeCollapsed(document: StudioDocument): StudioDocument {
  if (!document.layers.some((layer) => layer.collapsed)) return document;
  const groups = [...(document.groups ?? [])];
  const layers = document.layers.flatMap((layer) => {
    if (!layer.collapsed) return [layer];
    // Copies of one object hold the same inner groups, so their identities are told apart.
    const inner = (id: string) => `${layer.id}/${id}`;
    groups.push({ ...plainGroup(layer.id), name: layer.name, opacity: layer.opacity, blend: layer.blend, visible: layer.visible, locked: layer.locked },
      ...layer.collapsed.groups.map((group) => ({ ...group, id: inner(group.id) })));
    return placedContents(layer).map((item, index) => ({ ...item, id: `${layer.id}::${index}`,
      groupPath: [...(layer.groupPath ?? []), layer.id, ...(item.groupPath ?? []).map(inner)] }));
  });
  return { ...document, layers, groups };
}

/** The document with a collapsed group as a group again, with what its layer has now, and the path of that group. */
export function restoreCollapsed(document: StudioDocument, id: string, makeId: () => string): { document: StudioDocument; path: string[] } | null {
  const layer = document.layers.find((item) => item.id === id);
  if (!layer?.collapsed) return null;
  const path = [...(layer.groupPath ?? []), makeId()], ids = new Map<string, string>();
  for (const item of layer.collapsed.layers) for (const group of item.groupPath ?? []) if (!ids.has(group)) ids.set(group, makeId());
  const contents = placedContents(layer).map((item) => ({ ...structuredClone(item), id: makeId(), groupPath: [...path, ...(item.groupPath ?? []).map((group) => ids.get(group)!)] }));
  const groups = [...(document.groups ?? []), { id: path.at(-1)!, name: layer.name, opacity: layer.opacity, blend: layer.blend, visible: layer.visible, locked: layer.locked },
    ...layer.collapsed.groups.map((group) => ({ ...group, id: ids.get(group.id) ?? makeId() }))];
  return { document: pruneGroups({ ...document, groups, layers: document.layers.flatMap((item) => item.id === id ? contents : [item]) }), path };
}

/** Whether a point is on something a collapsed group shows. */
export function hitsCollapsed(layer: Layer, point: Point): boolean {
  const shown = resolveGroups({ layers: placedContents(layer), groups: layer.collapsed!.groups } as unknown as StudioDocument).layers;
  return shown.some((item) => hitTest({ ...item, locked: false }, point));
}

/** The layers themselves, or what they hold when they are collapsed groups: what has pictures, patterns or strokes. */
export const heldLayers = (layers: readonly Layer[]): Layer[] => layers.flatMap((layer) => layer.collapsed ? layer.collapsed.layers : [layer]);

/** The stored field without its layers, which the document checks with the others. Null when it is invalid. */
export function collapsedShell(value: unknown): unknown[] | null {
  if (typeof value !== "object" || value === null || Object.keys(value).sort().join(",") !== "groups,layers,source") return null;
  const { layers, groups, source } = value as Record<string, unknown>;
  const finite = (n: unknown, min: number, max: number) => typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
  if (typeof source !== "object" || source === null || Object.keys(source).length !== 4) return null;
  const s = source as Record<string, unknown>;
  if (!finite(s["x"], -100000, 100000) || !finite(s["y"], -100000, 100000) || !finite(s["width"], 0.01, 16384) || !finite(s["height"], 0.01, 16384)) return null;
  if (!validGroups(groups) || !Array.isArray(layers) || layers.length < 1 || layers.length > 1000) return null;
  const held = layers as Record<string, unknown>[];
  return held.every((layer) => typeof layer === "object" && layer !== null &&
    ["collapsed", "symbolId", "traceSourceId", "guide", "dimension", "procedural", "regroupPath"].every((key) => layer[key] === undefined) &&
    (layer["envelope"] as { editing?: unknown } | undefined)?.editing !== "contents") ? held : null;
}

/** The document as it is drawn and exported: what is hidden by its groups resolved, and every kind of holder replaced by its artwork. */
export function drawnDocument(document: StudioDocument): StudioDocument {
  return materializeEnvelopes(materializeProcedural(resolveGroups(materializeCollapsed(document))));
}

/** Whether something in a group blends with what is below the group, which a picture of it could not do. */
export function blendsWithBelow(document: StudioDocument, path: readonly string[]): boolean {
  const record = groupRecord(document, path.at(-1)!);
  if (record.opacity < 1 || record.blend !== "source-over") return false;
  const drawn = drawnDocument({ ...document, layers: document.layers.filter((layer) => inGroup(layer, path)), groups: document.groups?.map((group) => path.slice(0, -1).includes(group.id) ? plainGroup(group.id) : group) });
  return paintedTree(drawn.layers.filter((layer) => layer.visible), drawn.groups).some((item) => (isPaintedGroup(item) ? item.group.blend : item.blend) !== "source-over");
}
