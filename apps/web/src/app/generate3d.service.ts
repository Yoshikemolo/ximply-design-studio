import { Injectable, computed, signal } from "@angular/core";
import { EditorService } from "./editor.service";
import { SessionService } from "./session.service";
import { AgentProvidersService } from "./agent-providers.service";
import { AgentPixelsService } from "./agent-pixels";
import { ModelingService } from "./modeling.service";
import { DEFAULT_RASTER_OPTIONS, PAGE_PPI } from "../../../../packages/domain/src/rasterize";
import { cropPicture, visualBounds, type Pixels } from "../../../../packages/domain/src/agent-surfaces";
import { emptyScene, freeName, type Mesh3D, newCamera, newLight, newNode, type Scene3D, worldMatrix } from "../../../../packages/domain/src/scene3d";
import { decompose4, invert4, multiply4, packNumbers } from "../../../../packages/domain/src/space3d";
import { placePieces, seatPieces } from "../../../../packages/domain/src/seat3d";
import { rgbOf } from "../../../../packages/domain/src/sculpt3d";
import { bandMesh } from "../../../../packages/domain/src/band3d";
import { LETTER_FACES, letterOutlines } from "../../../../packages/domain/src/lettering3d";
import { FontOutlines } from "./font-outlines";
import { eyeMesh, eyePicture, glintPicture } from "../../../../packages/domain/src/eye3d";
import { litPixels } from "../../../../packages/domain/src/light3d";
import { axesOf, type SidePicture, type Station, viewFrom } from "../../../../packages/domain/src/project3d";
import { type Shaped, type ShapeJob } from "../../../../packages/domain/src/shape3d";
import { type Skin, type SkinBody, spanOf } from "../../../../packages/domain/src/skin3d";
import type { Box } from "../../../../packages/domain/src/rasterize";
import type { AgentEvent, AgentQuality } from "../../../../packages/domain/src/agent-prompts";
import { storedQuality } from "./agent-tools.service";
import { BuiltPart, type DrawnLayer, type DrawnSide, type GeneratedSkin, type Generation, type Generation3dResult, type GenerationFocus, type Generation3dStudied, type Generation3dStudy, type Generation3dViews, generatedParts, Generation3dRequest, GenerationError, mergeGeneration, parseGeneration, plainText, textureCrops } from "../../../../packages/domain/src/scene3d-generation";
import type { Layer } from "../../../../packages/domain/src/document";

/** The longest side, in pixels, of the picture of the selection the model receives. */
export const GENERATE_3D_SIDE = 1536;
/** The longest side of a texture cut from that picture. */
const TEXTURE_SIDE = 1024;

/** The longest side of the picture laid on the largest body. */
const SKIN_SIDE = 2048;
/** What each correction looks at, so that every part has its turn: at most as many as these does the model correct what it built, by the quality chosen in AI Tools: each is one more request. */
const REVIEWS: Readonly<Record<AgentQuality, readonly GenerationFocus[][]>> = { fast: [], balanced: [["whole", "ends"], ["main", "fittings"]], best: [["whole"], ["main"], ["ends"], ["fittings"]] };
/** The longest side the regions worth seeing larger are taken from, and the size of each in the sheet they make. */
const DETAIL_SIDE = 4096, DETAIL_CELL = 512;
/** A correction whose outline is this much less like the drawings, of 1, is not kept. */
const WORSE = 0.03;
/** The longest side of the picture of an eye. */
const EYE_SIDE = 512;
/** The file of a generation: the pictures by name, as the answers name them, and each answer as it came. */
export interface GenerationRecord { format: "xds-scene3d-record"; version: 1; prompt: string; quality: AgentQuality; study?: Generation3dStudy; pictures: Record<string, string>; answers: { stage: string; focus?: GenerationFocus | GenerationFocus[]; generation: unknown }[] }
/** What an answer became: `generation` is the answer with its pieces where they were found to go. */
interface Built { generation: Generation; /** From where the picture given was taken. */ camera?: { from: [number, number, number]; station?: Station }; lights?: Shaped["lights"]; likeness: number; /** Where in the object each kind of part is, to be seen from close. */ regions: Partial<Record<GenerationFocus, Region[]>>; textures: Record<string, string>; parts: Record<string, BuiltPart>; bodies: Record<string, Omit<Mesh3D, "id">>; skins: Record<string, GeneratedSkin>; sizes: Record<string, number>; failed: number; empty: number }
/** A box given in thousandths, with some room around it, since a model measures only nearly. */
function widened([x, y, width, height]: readonly number[], wide: number, tall: number): Box {
  const left = Math.max(0, Math.floor(((x - width * 0.04) * wide) / 1000)), top = Math.max(0, Math.floor(((y - height * 0.04) * tall) / 1000));
  return { x: left, y: top, width: Math.min(wide, Math.ceil(((x + width * 1.04) * wide) / 1000)) - left, height: Math.min(tall, Math.ceil(((y + height * 1.04) * tall) / 1000)) - top };
}

/** Where the shape of each piece is, in the axes of the object. */
const placesOf = (generation: Generation) => {
  const { scene, pieces } = mergeGeneration(emptyScene(), generation, { name: generation.name, makeId: () => crypto.randomUUID() });
  return (id: string) => { const node = scene.nodes.find((item) => item.id === pieces.get(id))!, [x, y, z] = node.pivot; return multiply4(worldMatrix(scene, node.id), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1]); };
};
const through = (m: readonly number[], [x, y, z]: readonly number[]) => [0, 1, 2].map((row) => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row]) as [number, number, number];
/** Where the skin under each point of a strap looks, in the axes of the strap. */
function facesUnder(path: readonly number[], matrix: readonly number[], shaped: Shaped, place: (id: string) => number[]): Float32Array | undefined {
  const home = invert4([...matrix]), skins = shaped.bodies.map(({ id, positions, normals }) => ({ at: place(id), positions, normals }));
  if (!home || !skins.length) return undefined;
  const out = new Float32Array(path.length);
  for (let i = 0; i < path.length; i += 3) {
    const point = through(matrix, path.slice(i, i + 3));
    let least = Infinity;
    for (const { at, positions, normals } of skins) {
      const back = invert4([...at]);
      if (!back) continue;
      const [x, y, z] = through(back, point);
      let near = -1, close = Infinity;
      for (let k = 0; k < positions.length; k += 3) { const far = (positions[k] - x) ** 2 + (positions[k + 1] - y) ** 2 + (positions[k + 2] - z) ** 2; if (far < close) { close = far; near = k; } }
      if (near < 0 || close >= least) continue;
      least = close;
      const from = through(home, through(at, [0, 0, 0])), to = through(home, through(at, [normals[near], normals[near + 1], normals[near + 2]]));
      for (let axis = 0; axis < 3; axis++) out[i + axis] = to[axis] - from[axis];
    }
  }
  return out;
}
type Region = { low: [number, number, number]; high: [number, number, number]; /** From where it is seen; without it, from every side. */ from?: [number, number, number] };
/** Where the ends of the object are, and each thing that lies on it, seen from its face: first those with letters. */
function regionsOf(jobs: readonly SkinBody[], generation: Generation): Built["regions"] {
  const boxOf = (some: readonly SkinBody[]): Region | undefined => {
    const low: Region["low"] = [Infinity, Infinity, Infinity], high: Region["high"] = [-Infinity, -Infinity, -Infinity];
    for (const { mesh, matrix } of some) if (mesh) for (let i = 0; i < mesh.positions.length; i += 3) through(matrix, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]).forEach((value, axis) => { low[axis] = Math.min(low[axis], value); high[axis] = Math.max(high[axis], value); });
    return low.every((value, axis) => value <= high[axis]) ? { low, high } : undefined;
  };
  const soft = boxOf(jobs.filter((job) => job.sculpt)), all = boxOf(jobs), written = new Set(generation.letterings.map(({ into }) => into)), fittings: { region: Region; rank: number }[] = [];
  for (const job of jobs) {
    const box = job.covers && all && boxOf([job]), shape = generation.pieces.find(({ id }) => id === job.id)?.shape;
    if (!box || !shape) continue;
    const step = shape.type === "part" ? shape.features.find((feature) => feature.type === "extrude" && written.has(feature.profile)) : undefined, lettered = !!step || (shape.type === "extrude" && written.has(shape.outlines));
    // Letters are seen a little from one side: straight ahead, what is engraved looks like what is not.
    const plane = step?.type === "extrude" ? step.plane : { normal: [0, 0, 1], xAxis: [1, 0, 0] }, facing = plane.normal.map((value, axis) => value + 0.35 * plane.xAxis[axis]), origin = through(job.matrix, [0, 0, 0]), ahead = through(job.matrix, facing);
    // What has no face of its own is seen from outside the object.
    const from = (lettered ? ahead.map((value, axis) => value - origin[axis]) : box.low.map((value, axis) => (value + box.high[axis] - all.low[axis] - all.high[axis]) / 2)) as Region["low"];
    // A little of what is around it says how it is fastened.
    const margin = Math.max(...box.high.map((value, axis) => value - box.low[axis])) * 0.15;
    fittings.push({ region: { low: box.low.map((value) => value - margin) as Region["low"], high: box.high.map((value) => value + margin) as Region["high"], from: Math.hypot(...from) > 1e-9 ? from : [0, 0, 1] }, rank: lettered ? 0 : shape.type === "part" ? 1 : shape.type === "band" ? 2 : 3 });
  }
  return { ...(soft ? { ends: [{ low: soft.low, high: [soft.high[0], soft.low[1] + (soft.high[1] - soft.low[1]) * 0.4, soft.high[2]] }] } : {}), ...(fittings.length ? { fittings: fittings.sort((a, b) => a.rank - b.rank).slice(0, 6).map(({ region }) => region) } : {}) };
}
/** What a correction sees from close: its part from every side, its fittings one by one, or some of each. */
function shotsOf(regions: Built["regions"], focus: readonly GenerationFocus[]): Region[] {
  const all = focus.flatMap((name) => (regions[name] ? [regions[name]] : [])), fronts: Region["low"][] = [[0, 0, 1], [1, 0, 0], [0.62, 0.35, 1]];
  return all.length < 2 ? (all[0] ?? []) : all.flatMap((some) => (some[0].from ? some.slice(0, 3) : fronts.map((from) => ({ ...some[0], from }))));
}
/** The fine surface of a material, with the plain colour it lies on. */
const grained = (material?: Generation["materials"][number]): Pick<SkinBody, "grain" | "tint"> => (material?.grain ? { grain: material.grain, tint: rgbOf(material.color) } : {});
/** Where an eye looks in its own axes, in degrees to the right and up, from the way it looks in those of the object. */
function gazeOf(matrix: readonly number[], way: readonly number[]): [number, number] {
  const [x, y, z] = [0, 4, 8].map((at) => { const axis = [matrix[at], matrix[at + 1], matrix[at + 2]], long = Math.hypot(...axis) || 1; return (axis[0] * way[0] + axis[1] * way[1] + axis[2] * way[2]) / long; }), degrees = 180 / Math.PI;
  return [Math.atan2(x, z) * degrees, Math.asin(Math.max(-1, Math.min(1, y))) * degrees];
}
/** The colour of a light, whose three parts together give as much as white. */
const lit = (color: string): [number, number, number] => { const tone = rgbOf(color), all = Math.max(1e-3, (tone[0] + tone[1] + tone[2]) / 3); return tone.map((value) => value / all) as [number, number, number]; };
/** The lights of the picture as lights of the scene: the shadows and the shine of the object come from them. */
function lighted(scene: Scene3D, root: string, { generation, lights }: Pick<Built, "generation" | "lights">): Scene3D {
  if (!generation.lights.length) return scene;
  const given: NonNullable<Shaped["lights"]> = lights ?? { around: 0.9, suns: generation.lights.map(({ from: [round, rise], color, strength }) => ({ from: axesOf({ side: "view", turn: [round, rise] }).from, color: lit(color), intensity: (2.4 * strength) / generation.lights.length })) }, nodes = [...scene.nodes];
  for (const [index, { from, intensity }] of given.suns.entries()) if (intensity > 0.02) nodes.push(newNode(crypto.randomUUID(), freeName(nodes, `Light ${index + 1}`), { parent: root, position: from.map((value) => value * 1.5) as [number, number, number], rotation: turnedTo(from), light: newLight("sun", { color: generation.lights[index].color, intensity: Math.round(intensity * 1000) / 1000, softness: generation.lights[index].softness, shadow: true }) }));
  return { ...scene, nodes, world: { ...scene.world, environment: "soft", intensity: Math.round(given.around * 1000) / 1000 } };
}
/** The turn of a camera or a light that looks from some way towards the object. */
function turnedTo(from: readonly number[]) {
  const across = Math.hypot(from[0], from[2]), right = across > 1e-6 ? [from[2] / across, 0, -from[0] / across] : [1, 0, 0], up = [from[1] * right[2] - from[2] * right[1], from[2] * right[0] - from[0] * right[2], from[0] * right[1] - from[1] * right[0]];
  return decompose4([...right, 0, ...up, 0, ...from, 0, 0, 0, 0, 1]).rotation;
}
/** A new object is first seen as in its picture, in its light, from a camera of the scene that stays where the picture was taken. */
function filmed(plain: Scene3D, root: string, built: Built): Scene3D {
  const { camera } = built, scene = lighted(plain, root, built);
  if (!camera?.station) return scene;
  const { from, station } = camera, view = viewFrom(station, from, station.reach * 1.15);
  const node = newNode(crypto.randomUUID(), freeName(scene.nodes, "Camera of the picture"), { parent: root, position: view.position, rotation: turnedTo(from), camera: newCamera({ fov: view.fov }) });
  return { ...scene, view, nodes: [...scene.nodes, node] };
}
/** Eyes, collars and the like, moved onto the skin of the body they lie on. */
const seated = (generation: Generation) => seatPieces(generation, placesOf);

/** What a part must be understood, in per cent, not to be drawn from other angles, and how many are drawn at most, two at a time. */
const SURE = 95, UNCLEAR: Readonly<Record<AgentQuality, number>> = { fast: 0, balanced: 2, best: 4 };
/** What the drawing of each side is called in the panel. */
const SIDE_NAMES: Readonly<Record<DrawnSide | DrawnLayer, string>> = { normals: "Normals of the picture", depth: "Depth of the picture", side: "Side view", back: "Back view", top: "Top view", front: "Front view" };
/** The sides drawn for each quality. The two flanks of most things are alike, so that one is enough. */
const DRAWN: Record<AgentQuality, DrawnSide[]> = { fast: [], balanced: ["side", "back"], best: ["side", "back", "top", "front"] };
/** The layers drawn over the picture itself: how each place faces moves the skin, and how near it is helps to describe it. */
const LAYERS: Readonly<Record<AgentQuality, readonly DrawnLayer[]>> = { fast: [], balanced: ["normals"], best: ["normals", "depth"] };
export type Generate3dPhase = "idle" | "capturing" | "studying" | "views" | "detailing" | "closing" | "sending" | "building" | "reviewing";

/**
 * Generate 3D object from selection (SC-0174): the selected illustration goes, as a picture, to
 * the provider the user connected in AI Tools, with the skill that says how to build the object;
 * what comes back is checked again here and becomes a new group of 3D pieces, as one step of
 * History. Textures are cut from the same picture that was sent, never fetched or invented.
 * The provider token stays in the API.
 */
@Injectable({ providedIn: "root" })
export class Generate3dService {
  readonly phase = signal<Generate3dPhase>("idle");
  readonly message = signal<{ ok: boolean; text: string } | null>(null);
  /** The models tried by the running request, as the API names them. */
  readonly tried = signal<string[]>([]);
  /** Seconds since the running request started, shown in AI Tools while it works. */
  readonly elapsed = signal(0);
  /** Which correction is being made, of how many at most. */
  readonly pass = signal<{ done: number; total: number } | null>(null);
  /** The pictures the model drew for itself in the last request, to be looked at and kept: they are not stored anywhere else. */
  readonly drawings = signal<{ name: string; image: string }[]>([]);
  /**
   * Everything the last request sent for the model to see and all it answered, so that a result that went
   * wrong can be kept and looked into. It stays in the page until the user saves it to a file.
   */
  readonly record = signal<GenerationRecord | null>(null);
  readonly busy = computed(() => this.phase() !== "idle");
  /** Whether the command is offered at all: the user has at least one provider token saved. */
  readonly available = computed(() => this.providers.configured().length > 0);
  /** What the command would send: visible artwork of the selection that is not a 3D object already. */
  readonly subjects = computed<Layer[]>(() => this.editor.selectedLayers().filter((layer) => !layer.scene3d && !layer.guide && !layer.dimension && this.editor.isShown(layer)));
  /** Whether the command can run now; the reason is given when it is run anyway. */
  readonly enabled = computed(() => this.available() && !this.busy() && this.subjects().length > 0);
  private controller?: AbortController;

  constructor(private readonly editor: EditorService, private readonly session: SessionService, private readonly providers: AgentProvidersService,
              private readonly pixels: AgentPixelsService, private readonly modeling: ModelingService) {}

  /** Reads which providers have a token, once, so that the command knows whether to show itself. */
  async prepare(): Promise<void> {
    if (!this.providers.ready()) await this.providers.load();
  }

  cancel(): void { this.controller?.abort(); }

  /**
   * Sends the selection and adds what comes back: to the 3D object `into` when it is given and
   * can change, otherwise as a new 3D object of the page. Returns the id of that object, or null.
   */
  async generate(options: { prompt?: string; into?: string | null; quality?: AgentQuality } = {}): Promise<string | null> {
    if (this.busy()) return null;
    const problem = this.problem();
    if (problem) { this.message.set({ ok: false, text: problem }); return null; }
    const layers = this.subjects(), provider = this.providers.active()!, dataPolicy = this.providers.current()?.dataPolicy;
    const name = plainText(layers.length === 1 ? layers[0].name : "Selection").slice(0, 140) || "Selection";
    this.message.set(null);
    this.tried.set([]);
    this.elapsed.set(0);
    this.pass.set(null);
    this.drawings.set([]);
    this.record.set(null);
    this.phase.set("capturing");
    const controller = (this.controller = new AbortController());
    const clock = setInterval(() => this.elapsed.update((seconds) => seconds + 1), 1000);
    try {
      const box = visualBounds(layers), side = Math.max(box.width, box.height, 1);
      const ppi = Math.min(DEFAULT_RASTER_OPTIONS.ppi, Math.max(1, (GENERATE_3D_SIDE * PAGE_PPI) / side));
      const picture = await this.editor.rasterizePng({ ...DEFAULT_RASTER_OPTIONS, ppi }, layers.map((layer) => layer.id));
      if (!picture) throw new Error(this.editor.status() || "The selection could not be captured.");
      const quality = options.quality ?? storedQuality(), common = { provider, ...(dataPolicy ? { dataPolicy } : {}), prompt: (options.prompt ?? "").trim(), quality, selectionPng: picture.source };
      const heard = (event: AgentEvent) => { if (event.type === "trying") this.tried.update((models) => [...models, event.model]); };
      const stopped = (error: unknown) => { if (controller.signal.aborted) throw error; };
      // A provider that paints first draws the object from its sides, to measure from and to lay on it.
      const keep = (name: string, image: string) => { this.drawings.update((all) => [...all, { name, image }]); return image; };
      const drawn: Partial<Record<DrawnSide | DrawnLayer, string>> = {}, unclear: { part: number; png: string }[] = [];
      let close: string | undefined, study: Generation3dStudy | undefined, short = "";
      // First it writes down what it sees, which guides every later step; without it they still have the picture.
      if (quality !== "fast") {
        this.phase.set("studying");
        try { study = ((await this.session.generate3d({ ...common, stage: "study" }, controller.signal, heard)) as unknown as Generation3dStudied).study; }
        catch (error) { stopped(error); }
      }
      const details = study?.parts?.length ? await this.details(layers.map((layer) => layer.id), side, study.parts) : undefined;
      const known = { ...(study ? { study } : {}), ...(details ? { detailsPng: details } : {}) };
      if (quality !== "fast" && !this.providers.current()?.noBitmap) {
        this.phase.set("views");
        this.tried.set([]);
        const draw = async (side: DrawnSide | DrawnLayer) => {
          try { drawn[side] = keep(SIDE_NAMES[side], ((await this.session.generate3d({ ...common, ...known, stage: "views", draw: side, ...(drawn.side && !LAYERS.best.includes(side as DrawnLayer) ? { sidePng: drawn.side } : {}) }, controller.signal, heard)) as Generation3dViews).image); }
          catch (error) { stopped(error); }
        };
        // Its side first: the others are drawn to match it, all at once. One that fails is only missing.
        const [first, ...others] = DRAWN[quality];
        await Promise.all([draw(first), ...LAYERS[quality].map(draw)]);
        await Promise.all(others.map(draw));
        if (!DRAWN[quality].some((side) => drawn[side])) short = "The 3D object was added, but its sides could not be drawn, so it was built from the picture alone.";
        // What the study did not understand well in the picture is drawn by itself, from the angles that show it.
        const doubts = (study?.parts ?? []).map(({ sure = 100 }, part) => ({ part, sure })).filter(({ sure }) => sure < SURE).sort((a, b) => a.sure - b.sure).slice(0, UNCLEAR[quality]);
        if (doubts.length) {
          this.phase.set("detailing");
          this.tried.set([]);
          const waiting = [...doubts], one = async () => {
            for (let next = waiting.shift(); next; next = waiting.shift()) {
              try { unclear.push({ part: next.part, png: keep(study!.parts![next.part].name, ((await this.session.generate3d({ ...common, ...known, stage: "part", part: next.part, ...(drawn.side ? { sidePng: drawn.side } : {}) }, controller.signal, heard)) as Generation3dViews).image) }); }
              catch (error) { stopped(error); }
            }
          };
          await Promise.all([one(), one()]);
          unclear.sort((a, b) => a.part - b.part);
        }
        if (drawn.side && study?.close && quality === "best") {
          this.phase.set("closing");
          this.tried.set([]);
          try { close = keep(study.close, ((await this.session.generate3d({ ...common, ...known, stage: "close", sidePng: drawn.side }, controller.signal, heard)) as Generation3dViews).image); }
          catch (error) { stopped(error); }
        }
      }
      this.phase.set("sending");
      this.tried.set([]);
      const sheets: Record<string, string> = { selection: picture.source, ...drawn, ...(close ? { close } : {}) }, given = { ...known, ...Object.fromEntries(Object.entries(drawn).map(([side, image]) => [`${side}Png`, image])), ...(close ? { closePng: close } : {}), ...(unclear.length ? { partsPng: unclear } : {}) };
      this.record.set({ format: "xds-scene3d-record", version: 1, prompt: common.prompt, quality, ...(study ? { study } : {}), pictures: { ...sheets, ...(details ? { details } : {}), ...Object.fromEntries(unclear.map(({ part, png }) => [`part ${part}`, png])) }, answers: [] });
      // The service checked the answer; it is checked again, since it came from a model.
      const answered = async (request: Generation3dRequest) => {
        const { generation } = (await this.session.generate3d(request, controller.signal, heard)) as Generation3dResult;
        this.record.update((record) => record && { ...record, answers: [...record.answers, { stage: request.stage ?? "build", ...(request.stage === "review" ? { focus: request.focus } : {}), generation }] });
        // Only a review may answer that nothing is left to correct.
        if (request.stage === "review" && (generation as { done?: unknown } | null)?.done === true) return null;
        const parsed = await this.letters(parseGeneration(generation)), read = seated(parsed);
        this.phase.set("building");
        const built = await this.make(read, sheets);
        return { generation: built.generation, raw: JSON.stringify(generation), built };
      };
      let best = (await answered({ ...common, ...given, stage: "build" }))!;
      // The model compares what came of its answer with the reference, one kind of part at a time, and corrects it.
      // A pass that fails, that finds nothing, or that loses the outline drawn, leaves the one before.
      for (const [round, focus] of REVIEWS[quality].entries()) {
        try {
          this.pass.set({ done: round + 1, total: REVIEWS[quality].length });
          const merged = mergeGeneration(emptyScene(), best.generation, { name, makeId: () => crypto.randomUUID(), ...best.built }), scene = lighted(merged.scene, merged.root, best.built), render = await this.modeling.sheet(scene, undefined, best.built.camera), shots = shotsOf(best.built.regions, focus);
          const near = shots.length ? { renderClosePng: await this.modeling.sheet(scene, shots) } : {};
          this.phase.set("reviewing");
          const next = await answered({ ...common, ...given, stage: "review", focus, renderPng: render, ...near, previous: best.raw });
          if (next && next.built.likeness >= best.built.likeness - WORSE) best = next;
        } catch (error) { stopped(error); short ||= "The 3D object was added without its last correction, which could not be made."; break; }
      }
      stopped(new Error());
      const id = this.place(best.generation, name, best.built, options.into ?? null);
      if (short) this.message.set({ ok: true, text: short });
      return id;
    } catch (error) {
      const text = controller.signal.aborted ? "The request was cancelled."
        : error instanceof GenerationError ? "The model answered with a 3D object that cannot be used." : (error as Error).message;
      this.message.set({ ok: false, text });
      return null;
    } finally {
      clearInterval(clock);
      this.controller = undefined;
      this.pass.set(null);
      this.phase.set("idle");
    }
  }

  /** Why the command cannot run now, or "" when it can. */
  problem(): string {
    if (!this.available()) return "Connect an AI provider in AI Tools first.";
    if (!this.providers.active()) return "Choose the AI provider that receives the request.";
    return this.subjects().length ? "" : "Select the illustration to build in 3D.";
  }

  private readonly fonts = new FontOutlines();
  /** The words of an answer as the outlines of their letters, from the faces the editor carries. */
  private async letters(generation: Generation): Promise<Generation> {
    for (const lettering of generation.letterings) {
      const { font } = await this.fonts.face(LETTER_FACES[lettering.font], lettering.bold ? 700 : 400, lettering.italic ? "italic" : "normal"), capital = font.charToGlyph("H").getBoundingBox().y2 * (1000 / font.unitsPerEm);
      const outlines = letterOutlines(this.fonts.paths(font, lettering.text, 1000, 0, 0), capital, lettering);
      if (outlines.length) lettering.into.splice(0, lettering.into.length, ...outlines);
    }
    return generation;
  }
  /** The regions of the selection the study asks to see larger, taken as finely as the drawing has them, on one sheet. */
  private async details(ids: string[], side: number, parts: NonNullable<Generation3dStudy["parts"]>): Promise<string | undefined> {
    const fine = await this.editor.rasterizePng({ ...DEFAULT_RASTER_OPTIONS, ppi: Math.max(1, Math.min(DEFAULT_RASTER_OPTIONS.ppi, (DETAIL_SIDE * PAGE_PPI) / side)) }, ids);
    if (!fine) return undefined;
    const whole = await this.pixels.read(fine.source), columns = Math.min(3, parts.length), rows = Math.ceil(parts.length / columns), sheet: Pixels = { width: columns * DETAIL_CELL, height: rows * DETAIL_CELL, data: new Uint8ClampedArray(columns * rows * DETAIL_CELL * DETAIL_CELL * 4).fill(255) };
    for (const [index, { crop }] of parts.entries()) {
      const box = widened(crop, whole.width, whole.height), scale = DETAIL_CELL / Math.max(box.width, box.height), width = Math.max(1, Math.round(box.width * scale)), height = Math.max(1, Math.round(box.height * scale)), piece = this.pixels.resize(whole, width, height, box);
      const left = (index % columns) * DETAIL_CELL + ((DETAIL_CELL - width) >> 1), top = Math.floor(index / columns) * DETAIL_CELL + ((DETAIL_CELL - height) >> 1);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const from = (y * width + x) * 4, to = ((top + y) * sheet.width + left + x) * 4, share = piece.data[from + 3] / 255; for (let k = 0; k < 3; k++) sheet.data[to + k] = piece.data[from + k] * share + 255 * (1 - share); }
    }
    return this.pixels.write(sheet);
  }

  /** The texture regions, cut from the pixels that were sent and kept no larger than needed. */
  private async cut(source: string, generation: Generation): Promise<Record<string, string>> {
    if (!generation.textures.length) return {};
    const whole = await this.pixels.read(source), cut: Record<string, string> = {};
    for (const { id, box } of textureCrops(generation, whole.width, whole.height)) {
      let piece: Pixels = cropPicture(whole, box);
      const scale = Math.min(1, TEXTURE_SIDE / Math.max(piece.width, piece.height));
      if (scale < 1) piece = this.pixels.resize(piece, Math.max(1, Math.round(piece.width * scale)), Math.max(1, Math.round(piece.height * scale)));
      cut[id] = this.pixels.write(piece);
    }
    return cut;
  }

  /**
   * Builds the parts of the answer with the solid kernel. A feature it cannot build stays in the
   * list of the part, switched off; a part with nothing left stays as an empty piece.
   */
  private async build(generation: Generation): Promise<{ built: Record<string, BuiltPart>; failed: number; empty: number }> {
    const built: Record<string, BuiltPart> = {};
    let failed = 0, empty = 0;
    for (const { id, features } of generatedParts(generation)) {
      let part: BuiltPart | null = null;
      try { part = await this.modeling.partMesh(features); } catch { part = null; }
      if (part) { built[id] = part; failed += part.failed.length; } else empty++;
    }
    return { built, failed, empty };
  }

  /** Everything an answer needs besides itself: crops, parts, sculpted bodies and their pictures. */
  private async make(answer: Generation, sheets: Record<string, string>): Promise<Built> {
    const { generation, shaped } = await this.shape(answer, sheets), sides = shaped?.sides ?? [];
    const textures = await this.cut(sheets["selection"], generation), solid = await this.build(generation), parts = solid.built;
    const projected = new Map(generation.materials.filter((material) => material.projected && !material.ready).map((material) => [material.id, material.relief ?? 0]));
    // The places of the pieces come from the scene they will make, before they have their skins.
    const { scene, pieces } = mergeGeneration(emptyScene(), generation, { name: generation.name, makeId: () => crypto.randomUUID(), parts }), sizes: Record<string, number> = {};
    const { nodeGeometry } = await import("../../../../packages/renderer-3d/src/geometry"), jobs: SkinBody[] = [], bodies: Record<string, Omit<Mesh3D, "id">> = {}, skins: Record<string, GeneratedSkin> = {};
    const place = placesOf(generation);
    for (const piece of generation.pieces) if (piece.shape) {
      const node = scene.nodes.find((item) => item.id === pieces.get(piece.id))!, [x, y, z] = node.pivot, move = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1];
      const dye = generation.materials.find(({ id, ready }) => id === piece.material && !ready)?.color, body = { id: piece.id, covers: piece.shape.type !== "sculpt", ...(dye ? { dye: rgbOf(dye) } : {}), snug: piece.shape.type === "eye", matrix: multiply4(worldMatrix(scene, node.id), move), projected: piece.material !== undefined && projected.has(piece.material), relief: projected.get(piece.material ?? "") ?? 0, ...grained(generation.materials.find(({ id, ready }) => id === piece.material && !ready)) };
      if (piece.shape.type === "eye") {
        const mesh = eyeMesh(piece.shape), picture = { width: EYE_SIDE, height: EYE_SIDE, data: litPixels(eyePicture({ ...piece.shape, ...(piece.shape.depth > 0 ? { lights: [] } : {}), ...(generation.lights.length ? { shade: 0 } : {}) }, EYE_SIDE)) };
        bodies[piece.id] = { positions: packNumbers(mesh.positions), normals: packNumbers(mesh.normals), indices: packNumbers(mesh.indices, "index"), uvs: packNumbers(mesh.uvs) };
        skins[piece.id] = { color: this.pixels.photo(picture), ...(piece.shape.depth > 0 && piece.shape.lights.length ? { glints: this.pixels.photo({ width: EYE_SIDE, height: EYE_SIDE, data: glintPicture(piece.shape, EYE_SIDE) }) } : {}) };
        // It also hides the skin behind it from the pictures.
        const [cx, cy, cz] = body.matrix.slice(12);
        jobs.push({ ...body, projected: false, covers: false, mesh, ...(piece.shape.depth > 0 ? { socket: { at: [cx, cy, cz] as [number, number, number], radius: piece.shape.radius, tone: rgbOf(piece.shape.iris.ring) } } : {}) });
        continue;
      }
      if (piece.shape.type === "band") {
        const mesh = bandMesh(piece.shape, shaped ? facesUnder(piece.shape.path, body.matrix, shaped, place) : undefined);
        bodies[piece.id] = { positions: packNumbers(mesh.positions), normals: packNumbers(mesh.normals), indices: packNumbers(mesh.indices, "index"), uvs: packNumbers(mesh.uvs) };
        if (piece.material !== undefined) sizes[piece.material] = Math.max(sizes[piece.material] ?? 0, spanOf(mesh.positions));
        jobs.push({ ...body, mesh, ...(body.grain ? { across: mesh.uvs.map((value) => value * (piece.shape as { width: number }).width) } : {}) });
        continue;
      }
      if (piece.shape.type === "sculpt") { const made = shaped?.bodies.find(({ id }) => id === piece.id); jobs.push({ ...body, sculpt: piece.shape, mesh: made, ...(made?.mirrors ? { mirrors: made.mirrors } : {}) }); continue; }
      if (!node.shape) continue;
      const geometry = nodeGeometry({ ...node, pivot: [0, 0, 0] }, scene.meshes), position = geometry.getAttribute("position"), normal = geometry.getAttribute("normal"), index = geometry.index;
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!, long = Math.max(max.x - min.x, max.y - min.y, max.z - min.z);
      if (piece.material !== undefined) sizes[piece.material] = Math.max(sizes[piece.material] ?? 0, long);
      if (normal && position.count) jobs.push({ ...body, mesh: { positions: Float32Array.from(position.array), normals: Float32Array.from(normal.array), indices: index ? Uint32Array.from(index.array) : Uint32Array.from({ length: position.count }, (_, i) => i) } });
      geometry.dispose();
    }
    if (jobs.some((job) => job.sculpt || job.projected || job.grain)) for (const skin of await this.skins(jobs, sides, SKIN_SIDE)) {
      bodies[skin.id] = { positions: packNumbers(skin.positions), normals: packNumbers(skin.normals), indices: packNumbers(skin.indices, "index"), ...(skin.uvs ? { uvs: packNumbers(skin.uvs) } : {}) };
      if (skin.color && generation.version >= 4) litPixels(skin.color);
      const picture = (data?: Uint8ClampedArray) => (data ? this.pixels.photo({ width: skin.size!, height: skin.size!, data }) : undefined);
      skins[skin.id] = { color: picture(skin.color), bumps: picture(skin.bumps) };
      const material = generation.pieces.find((piece) => piece.id === skin.id)?.material;
      if (material !== undefined) sizes[material] = Math.max(sizes[material] ?? 0, spanOf(skin.positions));
      if (generation.materials.find((item) => item.id === material)?.ready) delete skins[skin.id];
    }
    const view = sides.find(({ side }) => side === "view");
    return { generation, ...(shaped?.lights ? { lights: shaped.lights } : {}), ...(view ? { camera: { from: axesOf(view).from, ...(view.station ? { station: view.station } : {}) } } : {}), likeness: shaped?.after.length ? shaped.after.reduce((sum, value) => sum + value, 0) / shaped.after.length : 0, regions: { ...(shaped?.part ? { main: [shaped.part] } : {}), ...regionsOf(jobs, generation) }, textures, parts, bodies, skins, sizes, failed: solid.failed, empty: solid.empty };
  }
  /** Sculpts the bodies, gives them the outline of the drawings, and puts what lies on them where it is seen. */
  private async shape(generation: Generation, sheets: Record<string, string>): Promise<{ generation: Generation; shaped: Shaped | null }> {
    const read = new Map<string, Pixels>(), boxes = new Map<string, Box>(), job: ShapeJob = { bodies: [], sources: [], loose: [], seen: [] }, sculpts = new Set(generation.pieces.filter((piece) => piece.shape?.type === "sculpt").map((piece) => piece.id));
    if (sculpts.size || generation.materials.some((material) => material.projected && !material.ready)) for (const { side, turn, lens, picture, crop, mirrored } of generation.sides) {
      if (!sheets[picture]) continue;
      const whole = read.get(picture) ?? (await this.pixels.read(sheets[picture])), box = widened(crop, whole.width, whole.height);
      read.set(picture, whole);
      if (!boxes.has(`${side} ${picture}`)) boxes.set(`${side} ${picture}`, box);
      job.sources.push({ side, ...(turn ? { turn } : {}), ...(lens ? { lens } : {}), mirrored, close: picture === "close", pixels: cropPicture(whole, box) });
    }
    job.strokes = generation.strokes.flatMap(({ side, picture, path, width, depth }) => {
      const box = boxes.get(`${side} ${picture}`), whole = read.get(picture);
      return box && whole ? [{ side, close: picture === "close", width, depth, path: Array.from({ length: path.length / 2 }, (_, i): [number, number] => [(path[i * 2] / 1000) * whole.width - box.x, (path[i * 2 + 1] / 1000) * whole.height - box.y]) }] : [];
    });
    // The normals were drawn over the whole picture, whatever the size they came in.
    const view = generation.sides.find(({ side, picture }) => side === "view" && picture === "selection");
    if (view && sheets["normals"] && sculpts.size && generation.relief) Object.assign(job, { normals: await this.pixels.read(sheets["normals"]), relief: generation.relief });
    job.lights = generation.lights.map(({ from: [round, rise], color, strength }) => ({ from: axesOf({ side: "view", turn: [round, rise] }).from, color: lit(color), strength }));
    job.marks = generation.marks.flatMap(({ at, seen }) => {
      const spots = seen.flatMap(({ side, picture, at: [x, y] }) => { const box = boxes.get(`${side} ${picture}`), whole = read.get(picture); return box && whole ? [{ side, close: picture === "close", at: [(x / 1000) * whole.width - box.x, (y / 1000) * whole.height - box.y] as [number, number] }] : []; });
      return spots.length ? [{ at, seen: spots }] : [];
    });
    if (!sculpts.size && !job.sources.length) return { generation, shaped: null };
    const place = placesOf(generation), parents = new Map(generation.pieces.map((piece) => [piece.id, piece]));
    /** Whether a piece lies on a sculpted body, or hangs from one or from another that does. */
    const along = (id: string | null): boolean => { const piece = id === null ? undefined : parents.get(id); return !!piece && (sculpts.has(piece.id) || !!piece.seat || along(piece.parent)); };
    const { nodeGeometry } = await import("../../../../packages/renderer-3d/src/geometry"), { scene, pieces } = mergeGeneration(emptyScene(), generation, { name: generation.name, makeId: () => crypto.randomUUID() });
    for (const piece of generation.pieces) {
      const matrix = place(piece.id), goes = along(piece.id);
      if (piece.shape?.type === "sculpt") {
        job.bodies.push({ id: piece.id, matrix, along: true, sculpt: piece.shape });
        if (piece.seat) job.loose.push({ id: piece.id, along: true, points: Float32Array.from(through(matrix, piece.pivot)) });
      } else job.loose.push({ id: piece.id, along: goes, ...(piece.seat ? { sink: piece.seat.sink } : {}), points: Float32Array.from(through(matrix, piece.pivot)) });
      if (piece.seat && (piece.shape?.type === "sweep" || piece.shape?.type === "band")) { const { path } = piece.shape; job.loose.push({ id: `${piece.id} path`, along: true, points: Float32Array.from(Array.from({ length: path.length / 3 }, (_, i) => through(matrix, path.slice(i * 3, i * 3 + 3))).flat()) }); }
      const { seen } = piece, box = seen && boxes.get(`${seen.side} ${seen.picture}`), whole = seen && read.get(seen.picture);
      if (seen && box && whole && piece.shape?.type === "band") {
        if (piece.seat) (job.lines ??= []).push({ id: piece.id, side: seen.side, close: seen.picture === "close", sink: piece.seat.sink, closed: piece.shape.closed, path: Array.from({ length: seen.at.length / 2 }, (_, i): [number, number] => [(seen.at[i * 2] / 1000) * whole.width - box.x, (seen.at[i * 2 + 1] / 1000) * whole.height - box.y]) });
      } else if (seen && box && whole) job.seen.push({ id: piece.id, side: seen.side, close: seen.picture === "close", at: [(seen.at[0] / 1000) * whole.width - box.x, (seen.at[1] / 1000) * whole.height - box.y], sink: piece.seat?.sink ?? 0, ...(piece.shape?.type === "eye" ? { around: piece.shape.radius, ...(seen.pupil ? { pupil: [(seen.pupil[0] / 1000) * whole.width - box.x, (seen.pupil[1] / 1000) * whole.height - box.y] as [number, number] } : {}), ...(seen.opening ? { opening: Array.from({ length: seen.opening.length / 2 }, (_, i): [number, number] => [(seen.opening![i * 2] / 1000) * whole.width - box.x, (seen.opening![i * 2 + 1] / 1000) * whole.height - box.y]) } : {}) } : {}) });
      if (piece.shape?.type === "sculpt") continue;
      const node = scene.nodes.find((item) => item.id === pieces.get(piece.id))!;
      if (piece.shape?.type === "eye") { const { positions, indices } = eyeMesh(piece.shape); job.bodies.push({ id: piece.id, matrix, along: goes, mesh: { positions, indices } }); continue; }
      if (piece.shape?.type === "band") { const { positions, indices } = bandMesh(piece.shape); job.bodies.push({ id: piece.id, matrix, along: goes, mesh: { positions, indices } }); continue; }
      if (!node.shape) continue;
      const geometry = nodeGeometry({ ...node, pivot: [0, 0, 0] }, scene.meshes), position = geometry.getAttribute("position"), index = geometry.index;
      if (position.count) job.bodies.push({ id: piece.id, matrix, along: goes, mesh: { positions: Float32Array.from(position.array), indices: index ? Uint32Array.from(index.array) : Uint32Array.from({ length: position.count }, (_, i) => i) } });
      geometry.dispose();
    }
    /** Whether it is a part of another piece that lies on the body, such as the letters of a tag. */
    const hangs = (id: string) => { const piece = parents.get(id)!; return !piece.seat && !piece.seen && piece.parent !== null && !sculpts.has(piece.parent); };
    const shaped = await this.shaped(job), targets = new Map<string, [number, number, number]>(), paths = new Map<string, Float32Array>();
    for (const { id, points } of shaped.loose) if (id.endsWith(" path")) paths.set(id.slice(0, -5), points); else if (!hangs(id)) targets.set(id, [points[0], points[1], points[2]]);
    const placed = placePieces(generation, placesOf, targets, paths, hangs), looking = new Map(shaped.looks.map(({ id, way }) => [id, way]));
    return { shaped, generation: { ...placed,
      // An eye turns until its pupil is where it is seen, and later corrections look from the angle that was found.
      pieces: placed.pieces.map((piece) => { const way = looking.get(piece.id); return way && piece.shape?.type === "eye" ? { ...piece, shape: { ...piece.shape, gaze: gazeOf(place(piece.id), way) } } : piece; }),
      sides: placed.sides.map((side) => { const found = shaped.sides.find((item) => item.side === side.side), turn = found?.turn; return turn && side.turn ? { ...side, turn: [turn[0], turn[1]] as [number, number], ...(found.lens ? { lens: found.lens } : {}) } : side; }) } };
  }
  /** The two jobs of the worker, each in one of its own, so that the page goes on answering; replaced in tests. */
  shaped(shape: ShapeJob): Promise<Shaped> { return this.work<Shaped>({ shape }); }
  skins(bodies: SkinBody[], sides: SidePicture[], size: number): Promise<Skin[]> { return this.work<Skin[]>({ bodies, sides, size }); }
  private work<T>(job: unknown): Promise<T> {
    const signal = this.controller?.signal, worker = new Worker(new URL("./skin.worker", import.meta.url), { type: "module" });
    return new Promise<T>((resolve, reject) => {
      const stop = () => { worker.terminate(); reject(new Error("The request was cancelled.")); };
      const end = () => { worker.terminate(); signal?.removeEventListener("abort", stop); };
      signal?.addEventListener("abort", stop);
      worker.onmessage = ({ data }: MessageEvent<{ done?: T }>) => { end(); if (data.done) resolve(data.done); else reject(new GenerationError("The bodies cannot be sculpted")); };
      worker.onerror = () => { end(); reject(new GenerationError("The bodies cannot be sculpted")); };
      worker.postMessage(job);
    });
  }

  /** One step of History: the object grows, or a new one appears; then its picture is drawn. */
  private place(generation: Generation, name: string, parts: Built, into: string | null): string | null {
    const target = into ? this.editor.document().layers.find((layer) => layer.id === into && layer.scene3d) : undefined;
    if (target && this.editor.isEffectivelyLocked(target)) throw new Error("Unlock the 3D object on the page to change it.");
    const merged = mergeGeneration(target?.scene3d ?? emptyScene(), generation, { name, makeId: () => crypto.randomUUID(), ...parts }), scene = target ? merged.scene : filmed(merged.scene, merged.root, parts);
    const id = target ? this.editor.changeScene(target.id, scene) : this.editor.addScene(scene, freeName(this.editor.document().layers, `3D: ${name}`));
    if (!id) throw new Error(this.editor.status() || "This change does not fit in the 3D object.");
    void this.modeling.render(id);
    this.message.set({ ok: true, text: parts.empty ? "The 3D object was added; some parts could not be built and stay as empty pieces."
      : parts.failed ? "The 3D object was added; steps of its parts that could not be built are switched off in their lists." : "The 3D object was added." });
    return id;
  }
}
