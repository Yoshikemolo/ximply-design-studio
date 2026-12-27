import type { MaterialGraph, NodeValue, Stop } from "./material-graph";
import type { Material3D } from "./scene3d";

/**
 * The collection of ready materials (SC-0195). Each is an ordinary graph, drawn for a piece one unit
 * long, with a few values offered by name. Lengths of patterns are parts of that unit.
 */
export const MATERIAL_FAMILIES = ["basic", "glass", "stone", "concrete", "marble", "wood", "metal", "ceramic", "plastic", "leather", "rough", "ice"] as const;
export type MaterialFamily = (typeof MATERIAL_FAMILIES)[number];
export interface ReadyMaterial { id: string; name: string; family: MaterialFamily; look: Partial<Omit<Material3D, "graph">>; graph?: MaterialGraph }

class Socket { constructor(readonly node: string, readonly output: string) {} }
type Given = NodeValue | Socket;
type Surface = Partial<Record<"color" | "metalness" | "roughness" | "height" | "glow" | "opacity" | "transmission" | "clearcoat", Socket>> & { relief?: number };
/** Writes a graph as nested calls: a socket given as a value is a link. */
class Sketch {
  private readonly graph: MaterialGraph = { nodes: [], links: [], controls: [] };
  private add(kind: string, given: Record<string, Given | undefined>): string {
    const id = `${kind}-${this.graph.nodes.length + 1}`, values: Record<string, NodeValue> = {};
    for (const [name, value] of Object.entries(given)) if (value instanceof Socket) this.graph.links.push({ from: [value.node, value.output], to: [id, name] }); else if (value !== undefined) values[name] = value;
    this.graph.nodes.push({ id, kind, at: [0, 0], values });
    return id;
  }
  node(kind: string, output: string, given: Record<string, Given | undefined> = {}): Socket { return new Socket(this.add(kind, given), output); }
  of(socket: Socket, output: string): Socket { return new Socket(socket.node, output); }
  place(way = "object", more: Record<string, Given> = {}) { const at = this.node("coordinates", "place", { way, size: 1, ...more }); this.control("Size", at, "size", 0.01, 10); return at; }
  noise(at: Socket, scale: number, detail = 3, roughness = 0.5, warp = 0) { return this.node("noise", "value", { at, scale, detail, roughness, warp }); }
  cells(at: Socket, scale: number, output: "distance" | "edge" | "shade" = "distance", disorder = 1) { return this.node("cells", output, { at, scale, disorder }); }
  ramp(value: Socket, stops: Stop[], blend = "linear") { return this.node("ramp", "color", { value, stops, blend }); }
  range(value: Socket, from: number, to: number, low = 0, high = 1, blend = "linear") { return this.node("range", "value", { value, from, to, low, high, blend }); }
  mix(a: Given, b: Given, amount: Given, way = "mix") { return this.node("mix", "color", { a, b, amount, way }); }
  math(way: string, a: Given, b?: Given, c?: Given) { return this.node("math", "value", { way, a, b, c }); }
  control(name: string, at: Socket, input: string, min?: number, max?: number) { this.graph.controls.push({ name, node: at.node, input, ...(min === undefined ? {} : { min, max }) }); return at; }
  tones(at: Socket, ...names: (string | null)[]) { names.forEach((name, stop) => { if (name) this.graph.controls.push({ name, node: at.node, input: "stops", stop }); }); return at; }
  end(surface: Surface): MaterialGraph { this.graph.nodes.push(...[]); const id = this.add("surface", surface as Record<string, Given>); if (surface.height) this.graph.controls.push({ name: "Relief", node: id, input: "relief", min: 0, max: 0.1 }); return arranged(this.graph); }
}
/** Nodes in columns, from what they need to the surface, for whoever opens the graph. */
function arranged(graph: MaterialGraph): MaterialGraph {
  const depth = new Map<string, number>(), deep = (id: string): number => { const known = depth.get(id); if (known !== undefined) return known; const value = Math.max(-1, ...graph.links.filter((link) => link.from[0] === id).map((link) => deep(link.to[0]))) + 1; depth.set(id, value); return value; }, rows = new Map<number, number>();
  return { ...graph, nodes: graph.nodes.map((node) => { const column = deep(node.id), row = rows.get(column) ?? 0; rows.set(column, row + 1); return { ...node, at: [-240 * column, 210 * row] }; }) };
}
const list: ReadyMaterial[] = [];
const plain = (family: MaterialFamily, id: string, name: string, look: ReadyMaterial["look"]) => { list.push({ id, name, family, look }); };
const made = (family: MaterialFamily, id: string, name: string, look: ReadyMaterial["look"], draw: (g: Sketch) => MaterialGraph) => { list.push({ id, name, family, look, graph: draw(new Sketch()) }); };

// ---- Basic --------------------------------------------------------------------------------------
plain("basic", "matte", "Matte", { color: "#b9c2d0", roughness: 0.9 });
plain("basic", "clay", "Clay", { color: "#c9855f", roughness: 0.85 });
plain("basic", "glowing", "Glowing", { color: "#1a1a1a", emissive: "#4da3ff", emissiveIntensity: 3 });
made("basic", "checker", "Checker", { color: "#ffffff", roughness: 0.6 }, (g) => { const at = g.place("box"), c = g.node("checker", "value", { at, scale: 8 }); g.control("Squares", c, "scale", 1, 40); return g.end({ color: g.tones(g.ramp(c, [[0, "#30343c"], [1, "#e8eaee"]]), "First colour", "Second colour") }); });

// ---- Glass --------------------------------------------------------------------------------------
const GLASS = { color: "#ffffff", roughness: 0.02, transmission: 1, ior: 1.5 };
plain("glass", "glass", "Polished glass", GLASS);
plain("glass", "glass-green", "Bottle glass", { ...GLASS, color: "#5f9d6e" });
plain("glass", "glass-amber", "Amber glass", { ...GLASS, color: "#d98a2b" });
made("glass", "glass-frosted", "Frosted glass", { ...GLASS, roughness: 0.42 }, (g) => { const at = g.place(), fine = g.noise(at, 90, 2); return g.end({ roughness: g.range(fine, 0.2, 0.8, 0.34, 0.5), height: fine, relief: 0.0004 }); });
made("glass", "glass-acid", "Acid-etched glass", { ...GLASS, color: "#f2f8f6", roughness: 0.6 }, (g) => { const at = g.place(), spots = g.noise(at, 5, 5, 0.6, 0.6), fine = g.noise(at, 140, 1), r = g.control("Etching", g.range(spots, 0.35, 0.62, 0.22, 0.68), "high", 0, 1); return g.end({ roughness: r, height: g.math("multiply", fine, r), relief: 0.0012 }); });
made("glass", "glass-milky", "Translucent glass", { ...GLASS, color: "#eef3f5", roughness: 0.5 }, (g) => { const at = g.place(), cloud = g.noise(at, 2.5, 4); return g.end({ transmission: g.control("Light through", g.range(cloud, 0.2, 0.8, 0.45, 0.72), "high", 0, 1), roughness: g.range(cloud, 0, 1, 0.4, 0.55) }); });
made("glass", "glass-hammered", "Hammered glass", { ...GLASS, roughness: 0.05 }, (g) => { const at = g.place(), c = g.cells(at, 14); g.control("Dents", c, "scale", 2, 60); return g.end({ height: g.math("multiply", c, c), relief: 0.02 }); });
made("glass", "glass-reeded", "Reeded glass", { ...GLASS, roughness: 0.04 }, (g) => { const at = g.place("box"), w = g.node("waves", "value", { at, scale: 16 }); g.control("Ribs", w, "scale", 2, 60); return g.end({ height: w, relief: 0.012 }); });
made("glass", "glass-crackled", "Crackled glass", { ...GLASS, color: "#eefaff", roughness: 0.03 }, (g) => { const at = g.place(), crack = g.range(g.cells(at, 7, "edge"), 0, 0.05, 0, 1, "smooth"); return g.end({ height: crack, roughness: g.range(crack, 0, 1, 0.5, 0.03), relief: 0.006 }); });

// ---- Stone --------------------------------------------------------------------------------------
const granite = (id: string, name: string, stops: Stop[], look: ReadyMaterial["look"]) => made("stone", id, name, { color: "#ffffff", ...look }, (g) => {
  const at = g.place(), grain = g.cells(at, 34, "shade"), small = g.cells(at, 95, "shade"), spots = g.math("mix", grain, small, 0.4), tones = g.tones(g.ramp(spots, stops, "steps"), "Dark grain", "Middle grain", "Light grain");
  return g.end({ color: g.mix(tones, "#8c8c8c", g.range(g.noise(at, 6, 4), 0.4, 0.9, 0, 0.35)), roughness: g.range(small, 0, 1, 0.12, 0.34) });
});
granite("granite-grey", "Grey granite", [[0, "#23252a"], [0.3, "#8b8d92"], [0.62, "#d4d3cf"]], { roughness: 0.25 });
granite("granite-pink", "Pink granite", [[0, "#2c2a2c"], [0.3, "#b98374"], [0.66, "#e2cdc2"]], { roughness: 0.25 });
granite("granite-black", "Black granite", [[0, "#0b0c0e"], [0.55, "#1d1f24"], [0.86, "#8d939c"]], { roughness: 0.15 });
made("stone", "sandstone", "Sandstone", { color: "#ffffff", roughness: 0.92 }, (g) => { const at = g.place(), bed = g.node("waves", "value", { at, scale: 7, axis: "y", warp: 1.3, warpScale: 2, detail: 4 }), grit = g.noise(at, 120, 2); return g.end({ color: g.mix(g.tones(g.ramp(bed, [[0, "#b98a5c"], [0.55, "#d6b083"], [1, "#e7cda6"]]), "Dark band", "Middle band", "Light band"), "#7d5a3a", g.range(grit, 0.5, 0.95, 0, 0.5)), height: g.math("mix", grit, bed, 0.35), relief: 0.004 }); });
made("stone", "slate", "Slate", { color: "#ffffff", roughness: 0.7 }, (g) => { const at = g.place("object", { stretch: [1, 5, 1] }), leaf = g.noise(at, 2.2, 7, 0.6, 0.7); return g.end({ color: g.tones(g.ramp(leaf, [[0.2, "#20262c"], [0.55, "#3f4a53"], [0.85, "#6b7780"]]), "Dark tone", "Middle tone", "Light tone"), roughness: g.range(leaf, 0, 1, 0.85, 0.5), height: leaf, relief: 0.03 }); });
made("stone", "limestone", "Limestone", { color: "#ffffff", roughness: 0.88 }, (g) => { const at = g.place(), body = g.noise(at, 4, 7, 0.62), pits = g.range(g.cells(at, 26), 0.08, 0.3, 0, 1, "smooth"); return g.end({ color: g.mix("#a39478", g.tones(g.ramp(body, [[0.25, "#cfc3a8"], [0.8, "#ece4d2"]]), "Dark tone", "Light tone"), pits), height: g.math("mix", pits, body, 0.4), relief: 0.008 }); });
made("stone", "travertine", "Travertine", { color: "#ffffff", roughness: 0.45 }, (g) => { const at = g.place("object", { stretch: [1, 4, 1] }), bed = g.noise(at, 2, 6, 0.55, 0.4), holes = g.range(g.noise(at, 9, 4, 0.6), 0.6, 0.68, 1, 0, "smooth"); return g.end({ color: g.mix("#8c6f4d", g.tones(g.ramp(bed, [[0.2, "#c9ab82"], [0.5, "#e3cfae"], [0.8, "#f2e6d0"]]), "Dark tone", "Middle tone", "Light tone"), holes), height: holes, roughness: g.range(holes, 0, 1, 0.95, 0.35), relief: 0.012 }); });
made("stone", "cobbles", "Cobbles", { color: "#ffffff", roughness: 0.8 }, (g) => { const at = g.place(), c = g.cells(at, 7, "edge", 0.8), stone = g.range(c, 0.03, 0.32, 0, 1, "smooth"), rough = g.noise(at, 28, 5); g.control("Stones", c, "scale", 2, 30); return g.end({ color: g.mix("#2f2b27", g.mix(g.tones(g.ramp(g.of(c, "shade"), [[0, "#6d6a66"], [0.5, "#8f8a82"], [1, "#b4aca0"]]), "Dark stone", "Middle stone", "Light stone"), "#4b4945", g.range(rough, 0.4, 0.9, 0, 0.5)), g.range(c, 0.03, 0.09)), height: g.math("mix", stone, rough, 0.12), relief: 0.05 }); });

// ---- Concrete -----------------------------------------------------------------------------------
made("concrete", "concrete", "Smooth concrete", { color: "#ffffff", roughness: 0.75 }, (g) => { const at = g.place(), stain = g.noise(at, 2.4, 7, 0.6, 0.5), pore = g.range(g.cells(at, 24), 0.05, 0.13, 0, 1, "smooth"); return g.end({ color: g.mix("#5c5d5e", g.tones(g.ramp(stain, [[0.2, "#8b8d8e"], [0.8, "#b9bab8"]]), "Dark tone", "Light tone"), pore), roughness: g.range(stain, 0, 1, 0.65, 0.88), height: pore, relief: 0.003 }); });
made("concrete", "concrete-rough", "Rough concrete", { color: "#ffffff", roughness: 0.95 }, (g) => { const at = g.place(), body = g.noise(at, 9, 8, 0.65), hole = g.range(g.cells(at, 13), 0.1, 0.32, 0, 1, "smooth"); return g.end({ color: g.mix("#4e4e4d", g.tones(g.ramp(body, [[0.25, "#7f807f"], [0.75, "#aaa9a4"]]), "Dark tone", "Light tone"), hole), height: g.math("mix", hole, body, 0.55), relief: 0.02 }); });
made("concrete", "concrete-boards", "Board-marked concrete", { color: "#ffffff", roughness: 0.85 }, (g) => { const at = g.place("box"), board = g.node("bricks", "joint", { at, width: 40, height: 0.16, joint: 0.004, bevel: 0.006, shift: 0 }), vein = g.noise(g.node("shift", "place", { at: g.place("box", { stretch: [1, 14, 1] }), by: [0, 0, 1], amount: g.of(board, "shade") }), 2.5, 5, 0.55); return g.end({ color: g.mix(g.mix("#8f9191", "#b0b1ae", vein), "#5e6060", g.math("maximum", board, g.range(g.of(board, "shade"), 0, 1, 0, 0.35))), height: g.math("subtract", g.math("multiply", vein, 0.35), board), relief: 0.01 }); });
made("concrete", "aggregate", "Exposed aggregate", { color: "#ffffff", roughness: 0.8 }, (g) => { const at = g.place(), c = g.cells(at, 20), stone = g.range(c, 0.3, 0.42, 1, 0, "smooth"); return g.end({ color: g.mix("#9b9a95", g.tones(g.ramp(g.of(c, "shade"), [[0, "#5a5148"], [0.35, "#8d7b68"], [0.65, "#b7ab9a"], [1, "#d9d5cd"]]), "Dark stone", null, null, "Light stone"), stone), height: g.math("multiply", stone, g.math("subtract", 1, c)), roughness: g.range(stone, 0, 1, 0.95, 0.5), relief: 0.03 }); });

// ---- Marble -------------------------------------------------------------------------------------
const marble = (id: string, name: string, body: [string, string], vein: string, scale: number, wide: number, gold?: string) => made("marble", id, name, { color: "#ffffff", roughness: 0.12, clearcoat: 0.4 }, (g) => {
  const at = g.place(), n = g.noise(at, scale, 8, 0.52, 1.4), veins = g.range(g.math("absolute", g.math("subtract", n, 0.5)), 0, wide, 1, 0, "smooth"), second = g.range(g.math("absolute", g.math("subtract", g.noise(g.node("shift", "place", { at, by: [5.3, 1.7, 3.1], amount: 1 }), scale * 2.3, 7, 0.55, 1), 0.5)), 0, wide * 0.45, 0.6, 0, "smooth");
  const ground = g.tones(g.ramp(g.noise(at, 1.6, 6, 0.6, 0.8), [[0.25, body[0]], [0.75, body[1]]]), "Ground", "Ground clouds"), strong = g.control("Vein colour", g.mix(ground, vein, veins), "b");
  return g.end({ color: g.mix(strong, gold ?? vein, second), roughness: g.range(veins, 0, 1, 0.1, 0.2) });
});
marble("marble-carrara", "Carrara marble", ["#e3e5e7", "#f7f7f5"], "#8d949c", 1.7, 0.05);
marble("marble-calacatta", "Calacatta gold marble", ["#eeebe5", "#fbfaf7"], "#a59a8b", 1.2, 0.07, "#c49a56");
marble("marble-black", "Nero Marquina marble", ["#08090b", "#16181c"], "#e9e7e2", 1.5, 0.022);
marble("marble-green", "Green marble", ["#0f2b20", "#23513c"], "#b9d3bf", 2.1, 0.035);
marble("marble-brown", "Emperador marble", ["#3a251a", "#6a4630"], "#d9bf9d", 2.4, 0.03);
marble("marble-rose", "Rose marble", ["#cf9a8b", "#ebc8bb"], "#8b4a43", 1.9, 0.045);

// ---- Wood ---------------------------------------------------------------------------------------
const wood = (id: string, name: string, tones: [string, string, string], rings: number, warp: number, look: ReadyMaterial["look"] = {}, pores = 0.5) => made("wood", id, name, { color: "#ffffff", roughness: 0.55, ...look }, (g) => {
  // The trunk lies along x, a little turned and off its middle, so that boards show arches and lines.
  const long = g.place("object", { turn: [0, 4, 3], offset: [0, -0.42, 0.13], stretch: [0.12, 1, 1] });
  const ring = g.node("waves", "value", { at: long, scale: rings, shape: "rings", axis: "x", profile: "saw", warp, warpScale: 2.2, detail: 3 }), fibre = g.noise(g.place("object", { stretch: [3, 90, 90] }), 1, 3, 0.6), pore = g.range(g.noise(g.place("object", { stretch: [7, 150, 150] }), 1, 1), 0.58, 0.72, 0, pores, "smooth");
  g.control("Rings", ring, "scale", 1, 60); g.control("Waviness", ring, "warp", 0, 12);
  const grain = g.math("mix", ring, fibre, 0.35), color = g.tones(g.ramp(grain, [[0.1, tones[0]], [0.55, tones[1]], [0.95, tones[2]]], "smooth"), "Light wood", "Middle wood", "Dark wood");
  return g.end({ color: g.mix(color, tones[2], pore), roughness: g.range(grain, 0, 1, 0.48, 0.68), height: g.math("subtract", g.math("multiply", fibre, 0.5), pore), relief: 0.0025 });
});
wood("oak", "Oak", ["#d3ab74", "#b98a52", "#8a5f33"], 16, 2.2, {}, 0.7);
wood("walnut", "Walnut", ["#8a6243", "#5f3f29", "#38231a"], 13, 3.4);
wood("pine", "Pine", ["#edcf98", "#dcb273", "#b97b3d"], 9, 1.8, {}, 0.1);
wood("cherry", "Cherry", ["#c98358", "#ab6240", "#7d3f28"], 14, 2.8, { roughness: 0.4 }, 0.25);
wood("ebony", "Ebony", ["#3a2c26", "#1e1714", "#0b0908"], 26, 1.6, { roughness: 0.35 }, 0.3);
wood("beech", "Beech", ["#e6c49b", "#d5a978", "#bb8656"], 24, 1.1, {}, 0.35);
wood("olive", "Olive wood", ["#d9b777", "#a87b3f", "#4d3218"], 10, 7.5, { roughness: 0.4 }, 0.15);
made("wood", "planks", "Floorboards", { color: "#ffffff", roughness: 0.5, clearcoat: 0.2 }, (g) => {
  const at = g.place("box"), plank = g.node("bricks", "joint", { at, width: 0.9, height: 0.12, joint: 0.002, bevel: 0.003, shift: 0.37 }), each = g.of(plank, "shade"), moved = g.node("shift", "place", { at, by: [3.1, 0.7, 9.7], amount: each });
  const veins = g.node("waves", "value", { at: moved, scale: 30, axis: "y", warp: 5, warpScale: 1.6, detail: 3 }), color = g.tones(g.ramp(g.math("mix", veins, each, 0.45), [[0, "#7c5230"], [0.5, "#a87545"], [1, "#cc9d68"]]), "Dark board", "Middle board", "Light board");
  g.control("Board width", plank, "height", 0.02, 0.5); g.control("Board length", plank, "width", 0.1, 4);
  return g.end({ color: g.mix(color, "#1f130b", plank), roughness: g.range(veins, 0, 1, 0.38, 0.58), height: g.math("subtract", g.math("multiply", veins, 0.06), plank), relief: 0.004 });
});

// ---- Metal --------------------------------------------------------------------------------------
const METAL = { metalness: 1, roughness: 0.12 };
plain("metal", "metal-polished", "Polished metal", { ...METAL, color: "#d7dbe2" });
plain("metal", "gold", "Gold", { ...METAL, color: "#f2b84b", roughness: 0.2 });
plain("metal", "copper", "Copper", { ...METAL, color: "#d8805a", roughness: 0.28 });
plain("metal", "brass", "Brass", { ...METAL, color: "#cfa85a", roughness: 0.24 });
const brushed = (id: string, name: string, color: string) => made("metal", id, name, { ...METAL, color, roughness: 0.35 }, (g) => { const lines = g.noise(g.place("box", { stretch: [1.2, 60, 1] }), 1, 5, 0.75); return g.end({ roughness: g.control("Roughness", g.range(lines, 0.2, 0.8, 0.22, 0.5), "high", 0, 1), height: lines, relief: 0.0012 }); });
brushed("metal-brushed", "Brushed steel", "#b9bec6");
brushed("aluminium-brushed", "Brushed aluminium", "#dfe2e6");
made("metal", "metal-scratched", "Scratched steel", { ...METAL, color: "#c3c8d0" }, (g) => {
  const line = (turn: number, scale: number) => g.range(g.noise(g.node("coordinates", "place", { way: "box", size: 1, turn: [0, 0, turn], stretch: [1.4, scale, 1] }), 1, 1), 0.7, 0.8, 0, 1, "smooth");
  const at = g.place(), all = g.math("maximum", g.math("maximum", line(17, 105), line(-38, 85)), line(74, 120)), wear = g.noise(at, 3, 5);
  return g.end({ roughness: g.math("maximum", g.range(wear, 0.3, 0.8, 0.12, 0.32), g.math("multiply", all, 0.6)), height: g.math("subtract", 1, all), relief: 0.0005 });
});
made("metal", "metal-galvanized", "Galvanized steel", { ...METAL, color: "#ffffff" }, (g) => { const c = g.cells(g.place(), 11, "shade"); g.control("Crystals", c, "scale", 2, 60); return g.end({ color: g.tones(g.ramp(g.math("mix", c, g.noise(g.place(), 24, 4), 0.35), [[0.1, "#8f989f"], [0.9, "#cfd6da"]]), "Dark crystal", "Light crystal"), roughness: g.range(c, 0, 1, 0.24, 0.55) }); });
made("metal", "metal-hammered", "Hammered copper", { ...METAL, color: "#cf7d55", roughness: 0.25 }, (g) => { const c = g.cells(g.place(), 13); g.control("Blows", c, "scale", 2, 50); return g.end({ height: g.math("multiply", c, c), relief: 0.03 }); });
made("metal", "metal-rust", "Rusted iron", { color: "#ffffff", roughness: 0.8 }, (g) => { const at = g.place(), n = g.noise(at, 3.2, 9, 0.62, 0.7), rust = g.control("Rust", g.range(n, 0.42, 0.56, 0, 1, "smooth"), "from", 0, 1), fine = g.noise(at, 40, 4); return g.end({ color: g.mix("#8a8e93", g.tones(g.ramp(fine, [[0.2, "#4a1f10"], [0.55, "#8d4018"], [0.85, "#c46f2c"]]), "Dark rust", "Middle rust", "Light rust"), rust), metalness: g.math("subtract", 1, rust), roughness: g.range(rust, 0, 1, 0.32, 0.95), height: g.math("multiply", rust, fine), relief: 0.02 }); });
made("metal", "metal-patina", "Aged bronze", { color: "#ffffff", roughness: 0.5 }, (g) => { const at = g.place(), n = g.control("Patina", g.range(g.noise(at, 2.8, 8, 0.6, 0.6), 0.45, 0.68, 0, 1, "smooth"), "to", 0.1, 1); return g.end({ color: g.mix("#7d5a35", g.mix("#3f8573", "#7fbfa6", g.noise(at, 22, 4)), n), metalness: g.range(n, 0, 1, 1, 0.1), roughness: g.range(n, 0, 1, 0.3, 0.9) }); });
made("metal", "metal-plate", "Tread plate", { ...METAL, color: "#aeb4bb", roughness: 0.35 }, (g) => { const a = (turn: number, dx: number) => g.range(g.node("bricks", "joint", { at: g.node("coordinates", "place", { way: "box", size: 1, turn: [0, 0, turn], offset: [dx, 0, 0] }), width: 0.14, height: 0.14, joint: 0.095, bevel: 0.02, shift: 0.5 }), 0, 1, 1, 0), size = g.place(); return g.end({ height: g.math("maximum", g.math("multiply", a(45, 0), 1), g.math("multiply", a(-45, 0.07), 1)), roughness: g.range(g.noise(size, 5, 6), 0.3, 0.8, 0.25, 0.5), relief: 0.012 }); });

// ---- Ceramic ------------------------------------------------------------------------------------
plain("ceramic", "porcelain", "White porcelain", { color: "#f6f4ee", roughness: 0.12, clearcoat: 1 });
made("ceramic", "porcelain-tile", "Porcelain tiles", { color: "#ffffff", roughness: 0.15, clearcoat: 0.8 }, (g) => { const t = g.node("bricks", "joint", { at: g.place("box"), width: 0.2, height: 0.2, joint: 0.006, bevel: 0.006, shift: 0 }); g.control("Tile width", t, "width", 0.02, 2); g.control("Tile height", t, "height", 0.02, 2); return g.end({ color: g.control("Joint colour", g.mix(g.tones(g.ramp(g.of(t, "shade"), [[0, "#dfe6e8"], [1, "#f6f8f8"]]), "First tile", "Second tile"), "#8d9296", t), "b"), roughness: g.range(t, 0, 1, 0.1, 0.9), clearcoat: g.math("subtract", 1, t), height: g.math("subtract", 1, t), relief: 0.006 }); });
made("ceramic", "metro-tile", "Glazed brick tiles", { color: "#ffffff", roughness: 0.1, clearcoat: 1 }, (g) => { const at = g.place("box"), t = g.node("bricks", "joint", { at, width: 0.24, height: 0.1, joint: 0.004, bevel: 0.016, shift: 0.5 }); return g.end({ color: g.control("Joint colour", g.mix(g.tones(g.ramp(g.math("mix", g.of(t, "shade"), g.noise(at, 6, 3), 0.4), [[0.1, "#0c4b52"], [0.9, "#2a8a8d"]]), "Dark glaze", "Light glaze"), "#d8d6cf", g.range(t, 0.86, 0.98)), "b"), height: g.math("subtract", 1, t), relief: 0.012 }); });
made("ceramic", "crackle", "Crackle glaze", { color: "#ffffff", roughness: 0.12, clearcoat: 1 }, (g) => { const at = g.place(), c = g.cells(at, 9, "edge"), line = g.range(c, 0, 0.035, 1, 0, "smooth"); g.control("Cracks", c, "scale", 2, 40); return g.end({ color: g.control("Crack colour", g.mix(g.tones(g.ramp(g.noise(at, 2, 4), [[0.2, "#a9cdbf"], [0.8, "#d8ebe0"]]), "Dark glaze", "Light glaze"), "#4a4133", line), "b") }); });
made("ceramic", "terracotta", "Terracotta", { color: "#ffffff", roughness: 0.9 }, (g) => { const at = g.place(), n = g.noise(at, 5, 7, 0.6); return g.end({ color: g.tones(g.ramp(n, [[0.2, "#9c4e2e"], [0.8, "#cd7b52"]]), "Dark tone", "Light tone"), height: g.noise(at, 60, 3), relief: 0.002 }); });
made("ceramic", "stoneware", "Speckled stoneware", { color: "#ffffff", roughness: 0.35, clearcoat: 0.5 }, (g) => { const at = g.place(), dots = g.range(g.cells(at, 26), 0.1, 0.17, 1, 0, "smooth"); return g.end({ color: g.control("Speckles", g.mix(g.tones(g.ramp(g.noise(at, 2, 5), [[0.2, "#cfc6b4"], [0.8, "#e9e3d6"]]), "Dark tone", "Light tone"), "#4d3b2c", dots), "b") }); });

// ---- Plastic ------------------------------------------------------------------------------------
plain("plastic", "plastic", "Glossy plastic", { color: "#2f6fed", roughness: 0.18, clearcoat: 0.5 });
plain("plastic", "plastic-matte", "Matte plastic", { color: "#e2574c", roughness: 0.6 });
plain("plastic", "plastic-clear", "Clear plastic", { color: "#f4f9ff", roughness: 0.08, transmission: 0.95, ior: 1.46 });
plain("plastic", "rubber", "Rubber", { color: "#23262d", roughness: 0.95 });
made("plastic", "plastic-grained", "Grained plastic", { color: "#3a3f47", roughness: 0.55 }, (g) => { const c = g.cells(g.place(), 60); g.control("Grain", c, "scale", 10, 200); return g.end({ height: c, roughness: g.range(c, 0, 0.8, 0.4, 0.65), relief: 0.006 }); });
made("plastic", "carbon", "Carbon fibre", { color: "#ffffff", roughness: 0.3, clearcoat: 1 }, (g) => { const at = g.place("box"), weave = g.node("checker", "value", { at, scale: 28 }), across = g.node("waves", "value", { at, scale: 168, axis: "x" }), along = g.node("waves", "value", { at, scale: 168, axis: "y" }), thread = g.math("mix", across, along, weave); g.control("Weave", weave, "scale", 4, 80); return g.end({ color: g.mix("#0d0f12", "#3a3f46", g.math("mix", thread, weave, 0.5)), roughness: g.range(weave, 0, 1, 0.28, 0.5), height: thread, relief: 0.001 }); });

// ---- Leather ------------------------------------------------------------------------------------
const leather = (id: string, name: string, dark: string, light: string, look: ReadyMaterial["look"]) => made("leather", id, name, { color: "#ffffff", roughness: 0.5, ...look }, (g) => { const at = g.place(), c = g.cells(at, 42, "edge"), fold = g.range(c, 0, 0.3, 0, 1, "smooth"), wear = g.noise(at, 3, 5); g.control("Grain", c, "scale", 8, 150); return g.end({ color: g.mix(dark, g.tones(g.ramp(wear, [[0.2, dark], [0.8, light]]), "Dark tone", "Light tone"), g.range(fold, 0, 1, 0.35, 1)), roughness: g.range(fold, 0, 1, 0.78, 0.42), height: g.math("mix", fold, wear, 0.25), relief: 0.008 }); });
leather("leather-brown", "Brown leather", "#4a2817", "#8e5733", {});
leather("leather-black", "Black leather", "#0d0d0f", "#26272b", {});
leather("leather-tan", "Natural leather", "#a8703f", "#d8a873", {});
made("leather", "suede", "Suede", { color: "#ffffff", roughness: 1 }, (g) => { const at = g.place(), nap = g.noise(at, 80, 4, 0.7), cloud = g.noise(at, 4, 4, 0.5, 0.8); return g.end({ color: g.mix(g.tones(g.ramp(g.math("mix", nap, cloud, 0.6), [[0.25, "#6d4a34"], [0.75, "#a27a5c"]]), "Dark tone", "Light tone"), "#d8b99e", g.math("multiply", g.node("facing", "value", { power: 3 }), 0.6)), height: nap, relief: 0.004 }); });

// ---- Rough --------------------------------------------------------------------------------------
made("rough", "plaster", "Plaster", { color: "#ffffff", roughness: 0.92 }, (g) => { const at = g.place(), n = g.noise(at, 7, 6, 0.55, 1.2); return g.end({ color: g.tones(g.ramp(n, [[0.2, "#ddd8cd"], [0.8, "#f3f0e8"]]), "Dark tone", "Light tone"), height: n, relief: 0.018 }); });
made("rough", "brick", "Brick wall", { color: "#ffffff", roughness: 0.9 }, (g) => { const at = g.place("box"), b = g.node("bricks", "joint", { at, width: 0.24, height: 0.08, joint: 0.012, bevel: 0.008, shift: 0.5 }), n = g.noise(g.place(), 26, 6, 0.6); g.control("Brick length", b, "width", 0.04, 1); g.control("Brick height", b, "height", 0.02, 0.6); return g.end({ color: g.control("Joint colour", g.mix(g.tones(g.ramp(g.math("mix", g.of(b, "shade"), n, 0.45), [[0.1, "#6b2c1f"], [0.5, "#994631"], [0.9, "#bd6a4c"]]), "Dark brick", "Middle brick", "Light brick"), "#b8b0a4", b), "b"), height: g.math("add", g.math("subtract", 1, b), g.math("multiply", n, 0.35)), relief: 0.014 }); });
made("rough", "asphalt", "Asphalt", { color: "#ffffff", roughness: 0.95 }, (g) => { const at = g.place(), c = g.cells(at, 55); return g.end({ color: g.mix(g.tones(g.ramp(g.of(c, "shade"), [[0, "#1c1d1f"], [0.75, "#3b3c3e"], [1, "#77777a"]]), "Dark tone", "Middle tone", "Light tone"), "#121314", g.range(c, 0.35, 0.7)), height: g.math("subtract", 1, c), relief: 0.016 }); });
made("rough", "sandpaper", "Sandpaper", { color: "#ffffff", roughness: 1 }, (g) => { const at = g.place(), c = g.cells(at, 130); g.control("Grit", c, "scale", 30, 300); return g.end({ color: g.tones(g.ramp(g.of(c, "shade"), [[0, "#7d5b3a"], [1, "#c39a68"]]), "Dark tone", "Light tone"), height: g.math("subtract", 1, c), relief: 0.006 }); });
made("rough", "bark", "Bark", { color: "#ffffff", roughness: 1 }, (g) => { const at = g.place("object", { stretch: [1, 0.28, 1] }), c = g.cells(at, 9, "edge"), n = g.noise(at, 16, 7, 0.62), deep = g.math("mix", g.range(c, 0, 0.35, 0, 1, "smooth"), n, 0.45); return g.end({ color: g.tones(g.ramp(deep, [[0.1, "#1d130c"], [0.5, "#533b29"], [0.9, "#8c7058"]]), "Dark tone", "Middle tone", "Light tone"), height: deep, relief: 0.06 }); });

// ---- Ice ----------------------------------------------------------------------------------------
made("ice", "ice", "Clear ice", { color: "#d9f1fb", roughness: 0.08, transmission: 1, ior: 1.31 }, (g) => { const at = g.place(), n = g.noise(at, 3, 5, 0.5, 1), crack = g.range(g.cells(at, 4, "edge"), 0, 0.03, 1, 0, "smooth"); return g.end({ color: g.mix("#cfeaf6", "#ffffff", g.math("maximum", g.range(n, 0.6, 0.9), crack)), transmission: g.range(g.math("maximum", crack, g.range(n, 0.62, 0.85)), 0, 1, 1, 0.45), roughness: g.range(n, 0.3, 0.9, 0.05, 0.5), height: n, relief: 0.02 }); });
made("ice", "frost", "Frost", { color: "#ffffff", roughness: 0.7, transmission: 0.6, ior: 1.31 }, (g) => { const at = g.place(), c = g.cells(at, 30, "edge"), n = g.noise(at, 8, 7, 0.65, 1.2); return g.end({ color: g.tones(g.ramp(n, [[0.3, "#a9cfe2"], [0.7, "#f7fcff"]]), "Ice", "Crystals"), transmission: g.range(n, 0.3, 0.6, 0.8, 0.1), roughness: g.range(n, 0.2, 0.8, 0.35, 0.95), height: g.math("mix", c, n, 0.6), relief: 0.012 }); });
made("ice", "snow", "Snow", { color: "#ffffff", roughness: 0.85 }, (g) => { const at = g.place(), n = g.noise(at, 4, 5), fine = g.noise(at, 90, 2); return g.end({ color: g.tones(g.ramp(n, [[0.2, "#d5e4f2"], [0.7, "#ffffff"]]), "Shade", "Snow"), height: g.math("mix", n, fine, 0.12), relief: 0.04 }); });

export const READY_MATERIALS: readonly ReadyMaterial[] = list;
