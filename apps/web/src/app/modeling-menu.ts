import type { LatticeKind } from "../../../../packages/domain/src/ffd3d";
import type { Node3D, Scene3D } from "../../../../packages/domain/src/scene3d";

/**
 * What can be done with the chosen pieces of the 3D workspace (SC-0187): one list for the menu a
 * right press opens and for Object in the menu bar. The labels are the English texts.
 */
export interface ModelingEntry {
  id: string;
  label: string;
  section: string;
  disabled?: boolean;
  shortcut?: string;
  destructive?: boolean;
  /** Names given by the person, or by the features of a part, are shown as they are. */
  named?: boolean;
  /** Whether what the entry turns on and off is on. */
  checked?: boolean;
  children?: ModelingEntry[];
}
export interface ModelingMenuState {
  scene: Scene3D;
  /** The chosen pieces, in the order they were chosen: the last one is the active one. */
  chosen: readonly string[];
  /** The piece whose deformation points are being edited. */
  lattice: string | null;
  /** The piece whose mesh is being edited. */
  editing?: string | null;
  busy: boolean;
}
const LATTICES: readonly { id: LatticeKind; label: string }[] = [{ id: "ffd2", label: "FFD 2×2×2" }, { id: "ffd3", label: "FFD 3×3×3" }, { id: "ffd4", label: "FFD 4×4×4" }, { id: "box", label: "FFD Box" }];

/** Whether a piece still has something to give up to become a plain mesh. */
export const canBecomeMesh = (node: Node3D): boolean => !!node.shape && (node.shape.type !== "mesh" || !!node.deform || !!node.modifiers);

/** The modifiers a piece has, in the order they act: the features of a part, its deformation, and then the changes of its mesh. */
function applied(node: Node3D | undefined, state: ModelingMenuState): ModelingEntry[] {
  if (!node?.shape) return [];
  const features = node.shape.type === "part" ? node.shape.features.map((feature, index): ModelingEntry => ({
    id: `feature:${index}`, label: feature.name, named: true, section: "features", disabled: state.busy || feature.type === "body" || feature.type === "loft", checked: !feature.suppressed,
  })) : [];
  const changes = (node.modifiers ?? []).map((item): ModelingEntry => ({
    id: `modifier:${item.id}`, label: item.options.how === "subdivide" ? "Subdivision surface" : "Simplify (Decimate)", section: "changes", disabled: state.busy || node.locked, children: [
      { id: `modifier-on:${item.id}`, label: "Modifier on", section: "on", checked: item.on }, { id: `modifier-adjust:${item.id}`, label: "Adjust", section: "on" }, { id: `modifier-remove:${item.id}`, label: "Remove", section: "remove", destructive: true },
    ],
  }));
  if (!node.deform) return [...features, ...changes];
  const editing = state.lattice === node.id;
  return [...features,
    { id: "ffd-on", label: "Deformation on", section: "ffd", checked: node.deform.on },
    { id: "ffd-edit", label: editing ? "Stop editing points" : "Edit points", section: "ffd" },
    { id: "ffd-reset", label: "Reset the deformation", section: "ffd" },
    { id: "ffd-apply", label: "Apply the deformation", section: "ffd" },
    { id: "ffd-remove", label: "Remove the deformation", section: "ffd", destructive: true },
    ...changes,
  ];
}
export function modelingMenu(state: ModelingMenuState): ModelingEntry[] {
  const { scene, busy } = state, nodes = state.chosen.flatMap((id) => scene.nodes.find((node) => node.id === id) ?? []);
  const active = nodes.at(-1), shaped = !!active?.shape, none = !nodes.length, modifiers = applied(active, state);
  const entries: ModelingEntry[] = [];
  if (modifiers.length) entries.push({ id: "modifiers", label: "Modifiers", section: "modify", children: modifiers });
  entries.push(
    { id: "add-modifier", label: "Add a modifier", section: "modify", disabled: !shaped || busy, children: [
      // A second box of points would take the place of the first one, and its work with it.
      ...(active?.deform ? [] : LATTICES.map((kind): ModelingEntry => ({ id: `ffd:${kind.id}`, label: kind.label, section: "deform" }))),
      ...(active?.locked ? [] : [{ id: "remesh:subdivide", label: "Subdivision surface", section: "changes" }, { id: "remesh:simplify", label: "Simplify (Decimate)", section: "changes" }]),
      { id: "fillet", label: "Round the edges", section: "edges" }, { id: "chamfer", label: "Bevel the edges", section: "edges" },
      { id: "shell", label: "Hollow out", section: "solid" }, { id: "mirror", label: "Mirror", section: "solid" }, { id: "pattern", label: "Repeat", section: "solid" }, { id: "thread", label: "Thread", section: "solid" },
    ] },
    { id: "boolean", label: "Boolean", section: "modify", disabled: nodes.filter((node) => node.shape).length < 2 || busy, children: [
      { id: "union", label: "Union", section: "boolean" }, { id: "subtract", label: "Subtract", section: "boolean" }, { id: "intersect", label: "Intersect", section: "boolean" },
    ] },
    { id: "edit-mesh", label: state.editing ? "Leave Edit mode" : "Edit the mesh", section: "convert", shortcut: "Tab", disabled: busy || !shaped || !!active?.deform || !!active?.locked },
    { id: "remesh", label: "Remesh", section: "convert", disabled: busy || !shaped || !!active?.locked, children: [
      { id: "remesh:voxel", label: "Even remesh (voxels)", section: "remesh" }, { id: "remesh:retopology", label: "Automatic retopology", section: "remesh" }, { id: "remesh:draw", label: "Draw a retopology on the surface", section: "remesh" },
      { id: "remesh:subdivide", label: "Subdivision surface", section: "refine" }, { id: "remesh:simplify", label: "Simplify (Decimate)", section: "refine" },
    ] },
    { id: "mesh", label: "Convert to mesh", section: "convert", disabled: busy || !nodes.some(canBecomeMesh) },
    { id: "rename", label: "Rename", section: "arrange", shortcut: "F2", disabled: nodes.length !== 1 },
    { id: "duplicate", label: "Duplicate", section: "arrange", shortcut: "Shift+D", disabled: none },
    { id: "group", label: "Group", section: "arrange", shortcut: "Ctrl+G", disabled: none },
    { id: "unlink", label: "Unlink", section: "arrange", shortcut: "Alt+P", disabled: !nodes.some((node) => node.parent) },
    { id: "frame", label: "Frame what is chosen", section: "view", shortcut: "F", disabled: none },
    { id: "visible", label: nodes.some((node) => node.visible) || none ? "Hide" : "Show", section: "view", shortcut: "H", disabled: none },
    { id: "show-all", label: "Show all", section: "view", shortcut: "Alt+H", disabled: scene.nodes.every((node) => node.visible) },
    { id: "locked", label: nodes.some((node) => node.locked) ? "Unlock" : "Lock", section: "view", disabled: none },
    { id: "delete", label: "Delete", section: "delete", shortcut: "Delete / X", destructive: true, disabled: none },
  );
  return entries;
}
/** Every entry that does something, those inside others included. */
export const menuActions = (entries: readonly ModelingEntry[]): ModelingEntry[] => entries.flatMap((entry) => (entry.children ? (entry.disabled ? [] : menuActions(entry.children)) : [entry]));
