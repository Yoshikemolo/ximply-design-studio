import table from "./material-nodes.json";
import { GLSL } from "./material-glsl";

/**
 * Procedural materials (ADR-0046): a graph of nodes that ends in one Surface. What the graph gives
 * takes the place of the fixed values of the material; what it leaves unlinked keeps them.
 */
export type SocketType = "number" | "color" | "vector";
export type Stop = [position: number, color: string];
export type NodeValue = number | string | number[] | Stop[];
export interface MaterialNode { id: string; kind: string; at: [number, number]; values: Record<string, NodeValue> }
/** From an output to an input; an input takes one link at most. */
export interface MaterialLink { from: [node: string, output: string]; to: [node: string, input: string] }
/** A value of a node offered in the panel by a name a person understands. */
export interface MaterialControl { name: string; node: string; input: string; stop?: number; min?: number; max?: number }
export interface MaterialGraph { nodes: MaterialNode[]; links: MaterialLink[]; controls: MaterialControl[] }

type InputSpec = ["number", number, number, number] | ["vector", number[], number, number] | ["color", string] | ["place"] | ["link", SocketType];
export interface NodeSpec { in: Record<string, InputSpec>; out: Record<string, SocketType>; options?: Record<string, string[]>; stops?: boolean }
export const NODE_KINDS = table.nodes as unknown as Readonly<Record<string, NodeSpec>>;
export const GRAPH_LIMITS = table.limits;
export const DEFAULT_STOPS: Stop[] = [[0, "#000000"], [1, "#ffffff"]];

const HEX = /^#[0-9a-f]{6}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const exact = (value: unknown, needed: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> =>
  isRecord(value) && needed.every((key) => Object.hasOwn(value, key)) && Object.keys(value).every((key) => needed.includes(key) || optional.includes(key));
const finite = (value: unknown, min = -1e6, max = 1e6): value is number => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const words = (value: unknown, max = 100): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
const specOf = (kind: unknown): NodeSpec | undefined => (typeof kind === "string" && Object.hasOwn(NODE_KINDS, kind) ? NODE_KINDS[kind] : undefined);

function validValue(spec: NodeSpec, name: string, value: unknown): boolean {
  if (spec.options && Object.hasOwn(spec.options, name)) return typeof value === "string" && spec.options[name].includes(value);
  if (spec.stops && name === "stops") return Array.isArray(value) && value.length >= 2 && value.length <= GRAPH_LIMITS.stops
    && value.every((stop, i) => Array.isArray(stop) && stop.length === 2 && finite(stop[0], 0, 1) && typeof stop[1] === "string" && HEX.test(stop[1]) && (!i || stop[0] >= value[i - 1][0]));
  const input = Object.hasOwn(spec.in, name) ? spec.in[name] : undefined;
  if (input?.[0] === "number") return finite(value, input[2], input[3]);
  if (input?.[0] === "vector") return Array.isArray(value) && value.length === 3 && value.every((one) => finite(one, input[2], input[3]));
  return input?.[0] === "color" && typeof value === "string" && HEX.test(value);
}
const pair = (value: unknown): value is [string, string] => Array.isArray(value) && value.length === 2 && words(value[0]) && words(value[1]);

/** The nodes with each after those it needs, or null when links go round in a circle. */
export function orderedNodes(graph: Pick<MaterialGraph, "nodes" | "links">): MaterialNode[] | null {
  const waiting = new Map(graph.nodes.map((node) => [node.id, 0])), next = new Map<string, string[]>(), by = new Map(graph.nodes.map((node) => [node.id, node]));
  for (const { from, to } of graph.links) { waiting.set(to[0], (waiting.get(to[0]) ?? 0) + 1); next.set(from[0], [...(next.get(from[0]) ?? []), to[0]]); }
  const ready = graph.nodes.filter((node) => !waiting.get(node.id)), out: MaterialNode[] = [];
  for (let node = ready.shift(); node; node = ready.shift()) {
    out.push(node);
    for (const id of next.get(node.id) ?? []) { const left = waiting.get(id)! - 1; waiting.set(id, left); if (!left) ready.push(by.get(id)!); }
  }
  return out.length === graph.nodes.length ? out : null;
}

/** Whether a graph may be stored and drawn. The API checks the same with the same table. */
export function validGraph(value: unknown): value is MaterialGraph {
  if (!exact(value, ["nodes", "links", "controls"])) return false;
  const { nodes, links, controls } = value;
  if (!Array.isArray(nodes) || !Array.isArray(links) || !Array.isArray(controls) || nodes.length > GRAPH_LIMITS.nodes || links.length > GRAPH_LIMITS.links || controls.length > GRAPH_LIMITS.controls) return false;
  const kinds = new Map<string, NodeSpec>();
  let surfaces = 0;
  for (const node of nodes) {
    const spec = exact(node, ["id", "kind", "at", "values"]) ? specOf(node["kind"]) : undefined;
    if (!spec || !words(node.id) || kinds.has(node.id) || !Array.isArray(node.at) || node.at.length !== 2 || !node.at.every((one: unknown) => finite(one, -100000, 100000)) || !isRecord(node.values)) return false;
    if (!Object.entries(node.values).every(([name, one]) => validValue(spec, name, one))) return false;
    kinds.set(node.id, spec);
    if (node.kind === "surface") surfaces++;
  }
  if (surfaces !== 1) return false;
  const taken = new Set<string>();
  for (const link of links) {
    if (!exact(link, ["from", "to"]) || !pair(link["from"]) || !pair(link["to"])) return false;
    const [a, output] = link["from"], [b, input] = link["to"], key = JSON.stringify([b, input]), source = kinds.get(a), target = kinds.get(b);
    if (!source || !target || !Object.hasOwn(source.out, output) || !Object.hasOwn(target.in, input) || taken.has(key)) return false;
    taken.add(key);
  }
  for (const item of controls) {
    if (!exact(item, ["name", "node", "input"], ["stop", "min", "max"]) || !words(item["name"], 60) || !words(item["node"]) || !words(item["input"])) return false;
    const spec = kinds.get(item["node"]), stops = !!spec?.stops && item["input"] === "stops", type = spec && Object.hasOwn(spec.in, item["input"]) ? spec.in[item["input"]][0] : "";
    if (!stops && type !== "number" && type !== "color") return false;
    if (stops ? !(Number.isInteger(item["stop"]) && finite(item["stop"], 0, GRAPH_LIMITS.stops - 1)) : Object.hasOwn(item, "stop")) return false;
    if (["min", "max"].some((key) => Object.hasOwn(item, key) && !finite(item[key]))) return false;
  }
  return !!orderedNodes({ nodes, links } as MaterialGraph) && slotCount(value as unknown as MaterialGraph) <= GRAPH_LIMITS.slots;
}

/** The value of an input or an option as it stands, with what the node starts with. */
export function nodeValue(node: MaterialNode, name: string): NodeValue {
  if (Object.hasOwn(node.values, name)) return node.values[name];
  const spec = NODE_KINDS[node.kind], input = spec.in[name];
  if (spec.options?.[name]) return spec.options[name][0];
  if (name === "stops" && spec.stops) return DEFAULT_STOPS;
  return input?.[0] === "number" || input?.[0] === "vector" || input?.[0] === "color" ? input[1] : 0;
}
export function changeNode(graph: MaterialGraph, id: string, values: Record<string, NodeValue>): MaterialGraph {
  return { ...graph, nodes: graph.nodes.map((node) => (node.id === id ? { ...node, values: { ...node.values, ...values } } : node)) };
}
export function controlValue(graph: MaterialGraph, control: MaterialControl): number | string {
  const node = graph.nodes.find((item) => item.id === control.node)!, value = nodeValue(node, control.input);
  return control.stop === undefined ? (value as number | string) : ((value as Stop[])[control.stop]?.[1] ?? "#000000");
}
/** The controls to show: those with the same name move together, as the size of the veins and of the pores of a wood. */
export const shownControls = (graph: MaterialGraph): MaterialControl[] => graph.controls.filter((item, i) => graph.controls.findIndex((other) => other.name === item.name) === i);
export const setControl = (graph: MaterialGraph, control: MaterialControl, value: number | string): MaterialGraph =>
  graph.controls.filter((item) => item.name === control.name && (item.stop === undefined) === (control.stop === undefined)).reduce((made, item) => setOne(made, item, value), setOne(graph, control, value));
function setOne(graph: MaterialGraph, control: MaterialControl, value: number | string): MaterialGraph {
  if (control.stop === undefined) return changeNode(graph, control.node, { [control.input]: value });
  const stops = nodeValue(graph.nodes.find((item) => item.id === control.node)!, "stops") as Stop[];
  return changeNode(graph, control.node, { stops: stops.map((stop, i): Stop => (i === control.stop ? [stop[0], String(value)] : stop)) });
}
/** Ready materials are drawn for a piece one unit long; this fits the pattern and its relief to another. */
export function fitGraph(graph: MaterialGraph, size: number): MaterialGraph {
  return { ...graph, nodes: graph.nodes.map((node) => {
    const name = node.kind === "coordinates" ? "size" : node.kind === "surface" ? "relief" : "";
    return name ? { ...node, values: { ...node.values, [name]: Number(((nodeValue(node, name) as number) * size).toPrecision(6)) } } : node;
  }) };
}
export const graphLinks = (graph: MaterialGraph | undefined, input: string): boolean => !!graph?.links.some(({ to }) => to[1] === input && graph.nodes.find((node) => node.id === to[0])?.kind === "surface");

/** One colour for the whole pattern, for lists and for files that cannot carry it: the middle tone of what makes its colour. */
export function plainColor(graph: MaterialGraph): string | null {
  const surface = graph.nodes.find((node) => node.kind === "surface")!, found: Stop[][] = [], colours: string[] = [], seen = new Set<string>();
  const visit = (id: string, input?: string) => {
    if (seen.has(id)) return;
    if (!input) seen.add(id);
    const node = graph.nodes.find((item) => item.id === id)!;
    if (NODE_KINDS[node.kind].stops) found.push(nodeValue(node, "stops") as Stop[]);
    for (const [name, spec] of Object.entries(NODE_KINDS[node.kind].in)) if (spec[0] === "color" && !graph.links.some(({ to }) => to[0] === id && to[1] === name)) colours.push(nodeValue(node, name) as string);
    for (const { from, to } of graph.links) if (to[0] === id && (!input || to[1] === input)) visit(from[0]);
  };
  visit(surface.id, "color");
  const stops = found[0];
  return stops ? stops[Math.floor(stops.length / 2)][1] : (colours[0] ?? null);
}

// ---- The shader ----------------------------------------------------------------------------------
/** The text depends only on how the graph is built; its numbers and colours travel apart, so that a slider needs no new shader. */
export interface CompiledGraph { code: string; values: [number, number, number, number][]; outputs: string[] }
const linear = (hex: string): [number, number, number] => [1, 3, 5].map((at) => { const c = parseInt(hex.slice(at, at + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
const GL: Record<SocketType, string> = { number: "float", color: "vec3", vector: "vec4" };
const convert = (text: string, from: SocketType, to: SocketType): string => {
  if (from === to) return text;
  if (to === "number") return `dot(${text}${from === "vector" ? ".xyz" : ""}, vec3(0.2126, 0.7152, 0.0722))`;
  return to === "vector" ? (from === "number" ? `vec4(vec3(${text}), 0.0)` : `vec4(${text}, 0.0)`) : from === "number" ? `vec3(${text})` : `${text}.xyz`;
};

function layout(graph: MaterialGraph) {
  const linked = new Map(graph.links.map(({ from, to }) => [JSON.stringify(to), from])), kinds = new Map(graph.nodes.map((node) => [node.id, node.kind]));
  const values: [number, number, number, number][] = [], place = new Map<string, string>();
  let loose = -1, part = 4;
  const number = (value: number) => { if (part === 4) { loose = values.push([0, 0, 0, 0]) - 1; part = 0; } values[loose][part] = value; return `xdsValues[${loose}].${"xyzw"[part++]}`; };
  const whole = (value: number[]) => `xdsValues[${values.push([value[0], value[1], value[2], value[3] ?? 0]) - 1}]`;
  for (const node of graph.nodes) {
    const spec = NODE_KINDS[node.kind];
    for (const [name, input] of Object.entries(spec.in)) {
      const key = JSON.stringify([node.id, name]);
      if (linked.has(key) || input[0] === "place" || input[0] === "link") continue;
      const value = nodeValue(node, name);
      place.set(key, input[0] === "number" ? number(value as number) : whole(input[0] === "color" ? linear(value as string) : (value as number[])) + ".xyz");
    }
    if (spec.stops) (nodeValue(node, "stops") as Stop[]).forEach(([at, color], i) => place.set(JSON.stringify([node.id, "stops", i]), whole([...linear(color), at])));
  }
  return { linked, kinds, values, place };
}
const slotCount = (graph: MaterialGraph): number => layout(graph).values.length;

export function compileGraph(graph: MaterialGraph): CompiledGraph {
  const { linked, kinds, values, place } = layout(graph), order = orderedNodes(graph)!, index = new Map(order.map((node, i) => [node.id, i])), surface = order.find((node) => node.kind === "surface")!;
  const used = new Set<string>();
  const input = (node: MaterialNode, name: string): string => {
    const spec = NODE_KINDS[node.kind].in[name], key = JSON.stringify([node.id, name]), from = linked.get(key), type: SocketType = spec[0] === "place" ? "vector" : spec[0] === "link" ? spec[1] : spec[0];
    if (from) { const text = convert(`n${index.get(from[0])}_${from[1]}`, NODE_KINDS[kinds.get(from[0])!].out[from[1]], type); return spec[0] === "vector" ? `${text}.xyz` : text; }
    return spec[0] === "place" ? "at.place" : place.get(key)!;
  };
  const call = (node: MaterialNode): string => {
    const i = index.get(node.id)!, spec = NODE_KINDS[node.kind], names = Object.keys(spec.in), args = names.map((name) => input(node, name)), option = (name: string) => nodeValue(node, name) as string;
    used.add(node.kind);
    if (node.kind === "ramp") {
      const stops = nodeValue(node, "stops") as Stop[], stop = (k: number) => place.get(JSON.stringify([node.id, "stops", k]))!, blend = { linear: "xdsStep", smooth: "xdsSmooth", steps: "xdsSharp" }[option("blend")];
      return `  vec3 n${i}_color = ${stop(0)}.rgb;\n` + stops.slice(1).map((_, k) => `  n${i}_color = mix(n${i}_color, ${stop(k + 1)}.rgb, ${blend}(${stop(k)}.w, ${stop(k + 1)}.w, ${args[0]}));\n`).join("");
    }
    // Options choose the text of the call, so a shader never carries the ways it does not use.
    const ways = Object.keys(spec.options ?? {}).map((name) => { const list = spec.options![name], way = option(name); return String(list.indexOf(way)); });
    const outs = Object.keys(spec.out);
    if (node.kind === "coordinates" || node.kind === "facing") args.unshift("at");
    if (outs.length === 1) return `  ${GL[spec.out[outs[0]]]} n${i}_${outs[0]} = xds_${node.kind}(${[...args, ...ways].join(", ")});\n`;
    return outs.map((name) => `  ${GL[spec.out[name]]} n${i}_${name};\n`).join("") + `  xds_${node.kind}(${[...args, ...ways, ...outs.map((name) => `n${i}_${name}`)].join(", ")});\n`;
  };
  /** The nodes some outputs need. */
  const needs = (names: readonly string[]): Set<string> => {
    const needed = new Set<string>(), visit = (id: string) => { if (needed.has(id)) return; needed.add(id); for (const { from, to } of graph.links) if (to[0] === id) visit(from[0]); };
    for (const name of names) visit(linked.get(JSON.stringify([surface.id, name]))![0]);
    return needed;
  };
  const outputs = Object.entries(NODE_KINDS["surface"].in).filter(([name, spec]) => spec[0] === "link" && linked.has(JSON.stringify([surface.id, name]))).map(([name]) => name), looks = outputs.filter((name) => name !== "height");
  // The height is asked for three places and the rest for one; each node is written once for both.
  const raised = needs(outputs.filter((name) => name === "height")), rest = needs(looks);
  const lines = (which: (id: string) => boolean) => order.filter((node) => which(node.id)).map(call).join("");
  const main = `float xdsSurface(XdsAt at, bool whole, inout XdsSurface s) {\n${lines((id) => raised.has(id))}  if (whole) {\n${lines((id) => rest.has(id) && !raised.has(id))}${looks.map((name) => `  s.${name} = ${input(surface, name)};\n`).join("")}  }\n  return ${outputs.includes("height") ? `${input(surface, "height")} * ${input(surface, "relief")}` : "0.0"};\n}\n`;
  if (!values.length) values.push([0, 0, 0, 0]);
  return { code: `uniform vec4 xdsValues[${values.length}];\nuniform ivec3 xdsCounts;\n${GLSL.base}${Object.entries(GLSL.nodes).filter(([kind]) => used.has(kind)).map(([, text]) => text).join("")}${main}`, values, outputs };
}
