import { Injectable, computed, signal } from "@angular/core";
import { EditorService } from "./editor.service";
import { SessionService } from "./session.service";
import { AgentProvidersService } from "./agent-providers.service";
import { AgentPixelsService } from "./agent-pixels";
import { ModelingService } from "./modeling.service";
import { DEFAULT_RASTER_OPTIONS, PAGE_PPI } from "../../../../packages/domain/src/rasterize";
import { cropPicture, visualBounds, type Pixels } from "../../../../packages/domain/src/agent-surfaces";
import { emptyScene, freeName, type Mesh3D, worldMatrix } from "../../../../packages/domain/src/scene3d";
import { multiply4, packNumbers } from "../../../../packages/domain/src/space3d";
import { seatPieces } from "../../../../packages/domain/src/seat3d";
import { type SideSource, type Skin, type SkinBody, spanOf } from "../../../../packages/domain/src/skin3d";
import type { Box } from "../../../../packages/domain/src/rasterize";
import type { AgentEvent, AgentQuality } from "../../../../packages/domain/src/agent-prompts";
import { storedQuality } from "./agent-tools.service";
import { BuiltPart, type GeneratedSkin, type Generation, type Generation3dResult, type Generation3dViews, generatedParts, Generation3dRequest, GenerationError, mergeGeneration, parseGeneration, plainText, textureCrops } from "../../../../packages/domain/src/scene3d-generation";
import type { Layer } from "../../../../packages/domain/src/document";

/** The longest side, in pixels, of the picture of the selection the model receives. */
export const GENERATE_3D_SIDE = 1536;
/** The longest side of a texture cut from that picture. */
const TEXTURE_SIDE = 1024;

/** The longest side of the picture laid on the largest body. */
const SKIN_SIDE = 2048;
/** How many times the model corrects what it built, by the quality chosen in AI Tools: each is one more request. */
const REVIEWS: Readonly<Record<AgentQuality, number>> = { fast: 0, balanced: 1, best: 2 };
interface Built { textures: Record<string, string>; parts: Record<string, BuiltPart>; bodies: Record<string, Omit<Mesh3D, "id">>; skins: Record<string, GeneratedSkin>; sizes: Record<string, number>; failed: number; empty: number }
/** A box given in thousandths, with some room around it, since a model measures only nearly. */
function widened([x, y, width, height]: readonly number[], wide: number, tall: number): Box {
  const left = Math.max(0, Math.floor(((x - width * 0.04) * wide) / 1000)), top = Math.max(0, Math.floor(((y - height * 0.04) * tall) / 1000));
  return { x: left, y: top, width: Math.min(wide, Math.ceil(((x + width * 1.04) * wide) / 1000)) - left, height: Math.min(tall, Math.ceil(((y + height * 1.04) * tall) / 1000)) - top };
}

/** Eyes, collars and the like, moved onto the skin of the body they lie on. */
const seated = (generation: Generation) => seatPieces(generation, (current) => {
  const { scene, pieces } = mergeGeneration(emptyScene(), current, { name: current.name, makeId: () => crypto.randomUUID() });
  return (id) => { const node = scene.nodes.find((item) => item.id === pieces.get(id))!, [x, y, z] = node.pivot; return multiply4(worldMatrix(scene, node.id), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1]); };
});

export type Generate3dPhase = "idle" | "capturing" | "views" | "sending" | "building" | "reviewing";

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
      let views: string | undefined, short = "";
      if (quality !== "fast" && !this.providers.current()?.noBitmap) {
        this.phase.set("views");
        try { views = ((await this.session.generate3d({ ...common, stage: "views" }, controller.signal, heard)) as Generation3dViews).image; }
        catch (error) { stopped(error); short = "The 3D object was added, but its sides could not be drawn, so it was built from the picture alone."; }
      }
      this.phase.set("sending");
      this.tried.set([]);
      const sheets = { selection: picture.source, ...(views ? { views } : {}) }, given = views ? { viewsPng: views } : {};
      // The service checked the answer; it is checked again, since it came from a model.
      const answered = async (request: Generation3dRequest) => {
        const { generation } = (await this.session.generate3d(request, controller.signal, heard)) as Generation3dResult, read = seated(parseGeneration(generation));
        this.phase.set("building");
        return { generation: read, raw: JSON.stringify(generation), built: await this.make(read, sheets) };
      };
      let best = await answered({ ...common, ...given, stage: "build" });
      // The model sees what came of its answer and corrects it; a correction that fails leaves the one before.
      for (let round = 0; round < REVIEWS[quality]; round++) {
        try {
          const render = await this.modeling.sheet(mergeGeneration(emptyScene(), best.generation, { name, makeId: () => crypto.randomUUID(), ...best.built }).scene);
          this.phase.set("reviewing");
          best = await answered({ ...common, ...given, stage: "review", renderPng: render, previous: best.raw });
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
      this.phase.set("idle");
    }
  }

  /** Why the command cannot run now, or "" when it can. */
  problem(): string {
    if (!this.available()) return "Connect an AI provider in AI Tools first.";
    if (!this.providers.active()) return "Choose the AI provider that receives the request.";
    return this.subjects().length ? "" : "Select the illustration to build in 3D.";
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
  private async make(generation: Generation, sheets: Record<string, string>): Promise<Built> {
    const textures = await this.cut(sheets["selection"], generation), solid = await this.build(generation), parts = solid.built;
    const projected = new Map(generation.materials.filter((material) => material.projected && !material.ready).map((material) => [material.id, material.relief ?? 0]));
    const read = new Map<string, Pixels>(), sides: SideSource[] = [];
    if (projected.size) for (const { side, picture, crop, mirrored } of generation.sides) {
      if (!sheets[picture]) continue;
      const whole = read.get(picture) ?? (await this.pixels.read(sheets[picture]));
      read.set(picture, whole);
      sides.push({ side, mirrored, pixels: cropPicture(whole, widened(crop, whole.width, whole.height)) });
    }
    // The places of the pieces come from the scene they will make, before they have their skins.
    const { scene, pieces } = mergeGeneration(emptyScene(), generation, { name: generation.name, makeId: () => crypto.randomUUID(), parts }), sizes: Record<string, number> = {};
    const { nodeGeometry } = await import("../../../../packages/renderer-3d/src/geometry"), jobs: SkinBody[] = [];
    for (const piece of generation.pieces) if (piece.shape) {
      const node = scene.nodes.find((item) => item.id === pieces.get(piece.id))!, [x, y, z] = node.pivot, move = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1];
      const body = { id: piece.id, matrix: multiply4(worldMatrix(scene, node.id), move), projected: piece.material !== undefined && projected.has(piece.material), relief: projected.get(piece.material ?? "") ?? 0 };
      if (piece.shape.type === "sculpt") { jobs.push({ ...body, sculpt: piece.shape }); continue; }
      if (!node.shape) continue;
      const geometry = nodeGeometry({ ...node, pivot: [0, 0, 0] }, scene.meshes), position = geometry.getAttribute("position"), normal = geometry.getAttribute("normal"), index = geometry.index;
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!, long = Math.max(max.x - min.x, max.y - min.y, max.z - min.z);
      if (piece.material !== undefined) sizes[piece.material] = Math.max(sizes[piece.material] ?? 0, long);
      if (normal && position.count) jobs.push({ ...body, mesh: { positions: Float32Array.from(position.array), normals: Float32Array.from(normal.array), indices: index ? Uint32Array.from(index.array) : Uint32Array.from({ length: position.count }, (_, i) => i) } });
      geometry.dispose();
    }
    const bodies: Record<string, Omit<Mesh3D, "id">> = {}, skins: Record<string, GeneratedSkin> = {};
    if (jobs.some((job) => job.sculpt || job.projected)) for (const skin of await this.skins(jobs, sides, SKIN_SIDE)) {
      bodies[skin.id] = { positions: packNumbers(skin.positions), normals: packNumbers(skin.normals), indices: packNumbers(skin.indices, "index"), ...(skin.uvs ? { uvs: packNumbers(skin.uvs) } : {}) };
      const picture = (data?: Uint8ClampedArray) => (data ? this.pixels.photo({ width: skin.size!, height: skin.size!, data }) : undefined);
      skins[skin.id] = { color: picture(skin.color), bumps: picture(skin.bumps) };
      const material = generation.pieces.find((piece) => piece.id === skin.id)?.material;
      if (material !== undefined) sizes[material] = Math.max(sizes[material] ?? 0, spanOf(skin.positions));
      if (generation.materials.find((item) => item.id === material)?.ready) delete skins[skin.id];
    }
    return { textures, parts, bodies, skins, sizes, failed: solid.failed, empty: solid.empty };
  }
  /** Sculpts and paints in a worker, so that the page goes on answering; replaced in tests. */
  skins(bodies: SkinBody[], sides: SideSource[], size: number): Promise<Skin[]> {
    const signal = this.controller?.signal, worker = new Worker(new URL("./skin.worker", import.meta.url), { type: "module" });
    return new Promise<Skin[]>((resolve, reject) => {
      const stop = () => { worker.terminate(); reject(new Error("The request was cancelled.")); };
      const end = () => { worker.terminate(); signal?.removeEventListener("abort", stop); };
      signal?.addEventListener("abort", stop);
      worker.onmessage = ({ data }: MessageEvent<{ skins?: Skin[] }>) => { end(); if (data.skins) resolve(data.skins); else reject(new GenerationError("The bodies cannot be sculpted")); };
      worker.onerror = () => { end(); reject(new GenerationError("The bodies cannot be sculpted")); };
      worker.postMessage({ bodies, sides, size });
    });
  }

  /** One step of History: the object grows, or a new one appears; then its picture is drawn. */
  private place(generation: Generation, name: string, parts: Built, into: string | null): string | null {
    const target = into ? this.editor.document().layers.find((layer) => layer.id === into && layer.scene3d) : undefined;
    if (target && this.editor.isEffectivelyLocked(target)) throw new Error("Unlock the 3D object on the page to change it.");
    const { scene } = mergeGeneration(target?.scene3d ?? emptyScene(), generation, { name, makeId: () => crypto.randomUUID(), ...parts });
    const id = target ? this.editor.changeScene(target.id, scene) : this.editor.addScene(scene, freeName(this.editor.document().layers, `3D: ${name}`));
    if (!id) throw new Error(this.editor.status() || "This change does not fit in the 3D object.");
    void this.modeling.render(id);
    this.message.set({ ok: true, text: parts.empty ? "The 3D object was added; some parts could not be built and stay as empty pieces."
      : parts.failed ? "The 3D object was added; steps of its parts that could not be built are switched off in their lists." : "The 3D object was added." });
    return id;
  }
}
